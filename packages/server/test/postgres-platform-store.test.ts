import { describe, expect, test } from "bun:test";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Tracer from "effect/Tracer";
import { withAdvisoryLock } from "../src/auth/AdvisoryLock.ts";
import {
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  OperationalStore,
  OperationalStorePostgres,
  ensureOperationalTables,
} from "../src/db/OperationalStore.ts";
import type { ScheduledJobKind } from "../src/db/OperationalStore.ts";
import { OPERATIONAL_WORKSPACE_PURGED_TABLE_COUNT } from "../src/db/OperationalStoreDdl.ts";
import { PlatformStore, PlatformStoreLive } from "../src/db/PlatformStore.ts";
import { PLATFORM_STORE_TABLE_COUNT } from "../src/db/PlatformStoreDdl.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase } from "./support/postgres-database.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

describe.skipIf(!postgresUrl)(
  "PostgreSQL 18 live integration: PlatformStore, OperationalStore fencing & AdvisoryLock",
  () => {
    test("verifies atomic PlatformStore SQL, OperationalStore fencing/zombie reaper, and pinned AdvisoryLock with zero leaked pg_locks", async () => {
      const dbUrl = postgresUrl;
      if (dbUrl === undefined || dbUrl.length === 0) {
        return;
      }

      const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
      const workspace = `ws_pg_${suffix}`;
      const sqlLayer = makePostgresSqlLayer(Redacted.make(dbUrl), 4);
      const storesLayer = Layer.mergeAll(
        sqlLayer,
        PlatformStoreLive.pipe(Layer.provide(sqlLayer)),
        OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
      );

      await Effect.runPromise(
        Effect.gen(function* () {
          const platform = yield* PlatformStore;
          const opStore = yield* OperationalStore;
          const sql = yield* SqlClient;

          // 1. Concurrent upsertProfile ON CONFLICT uniqueness
          const [u1, u2] = yield* Effect.all(
            [
              platform.upsertProfile({
                displayName: "Acme A",
                externalId: `ext_${suffix}`,
                workspaceId: workspace,
              }),
              platform.upsertProfile({
                displayName: "Acme B",
                externalId: `ext_${suffix}`,
                workspaceId: workspace,
              }),
            ],
            { concurrency: 2 },
          );
          expect(u1.profile.id).toBe(u2.profile.id);
          expect([u1.created, u2.created].filter(Boolean).length).toBe(1);

          // 1b. Counting reads no metadata, and what was stored before its limit is not read back
          yield* platform.upsertProfile({
            displayName: "Labelled",
            externalId: `ext_labelled_${suffix}`,
            metadata: { tier: "gold" },
            workspaceId: workspace,
          });
          yield* sql`
            UPDATE peal_profiles
            SET metadata_json = ${`{"k":"`} || repeat('v', ${70 * 1024 * 1024}::int) || ${`"}`}
            WHERE workspace_id = ${workspace} AND external_id = ${`ext_${suffix}`}
          `;
          const listed = yield* platform.listProfiles({ limit: 100, workspaceId: workspace });
          const metadataOf = (externalId: string) =>
            listed.items.find((profile) => profile.externalId === externalId)?.metadata;
          expect(metadataOf(`ext_${suffix}`)).toEqual({});
          expect(metadataOf(`ext_labelled_${suffix}`)).toEqual({ tier: "gold" });
          for (const [deliveryId, workspaceId] of [
            [`dlq_open_${suffix}`, workspace],
            [`dlq_replayed_${suffix}`, workspace],
            [`dlq_elsewhere_${suffix}`, `${workspace}_other`],
          ] as const) {
            yield* platform.quarantineWebhookDelivery({
              attempts: 3,
              deliveryId,
              endpointId: "ep_count",
              endpointUrl: "https://hooks.example.com/peal",
              eventId: `evt_${deliveryId}`,
              eventType: "post.published",
              lastError: "500",
              lastStatusCode: 500,
              payloadJson: "{}",
              workspaceId,
            });
          }
          yield* platform.markWebhookDlqReplayed(workspace, `dlq_replayed_${suffix}`);
          const counts = yield* platform.countWebhookDlqAndProfiles(workspace);
          expect(counts).toEqual({
            openWebhookDlq: 1,
            profiles: 2,
          });

          // 2. Connect session expiry + single-finalize
          yield* platform.createConnectSession({
            connectUrl: `https://app.peal.example/connect/cs_exp_${suffix}`,
            credentialsMode: "managed_oauth",
            headless: false,
            id: `cs_exp_${suffix}`,
            platform: "instagram",
            profileId: u1.profile.id,
            redirectUrl: "https://customer.example/cb",
            scopes: ["instagram_basic"],
            ttlSeconds: -10,
            workspaceId: workspace,
          });
          const expFin = yield* platform.finalizeConnectSession({
            selectedAccountIds: ["ig_1"],
            sessionId: `cs_exp_${suffix}`,
            workspaceId: workspace,
          });
          expect(expFin.kind).toBe("expired");

          yield* platform.createConnectSession({
            connectUrl: `https://app.peal.example/connect/cs_ok_${suffix}`,
            credentialsMode: "managed_oauth",
            headless: false,
            id: `cs_ok_${suffix}`,
            platform: "threads",
            profileId: u1.profile.id,
            redirectUrl: "https://customer.example/cb",
            scopes: ["threads_basic"],
            ttlSeconds: 900,
            workspaceId: workspace,
          });
          const [f1, f2] = yield* Effect.all(
            [
              platform.finalizeConnectSession({
                selectedAccountIds: ["th_1"],
                sessionId: `cs_ok_${suffix}`,
                workspaceId: workspace,
              }),
              platform.finalizeConnectSession({
                selectedAccountIds: ["th_2"],
                sessionId: `cs_ok_${suffix}`,
                workspaceId: workspace,
              }),
            ],
            { concurrency: 2 },
          );
          expect([f1.kind, f2.kind].toSorted()).toEqual(["already_finalized", "completed"]);

          // 3. Concurrent reserveIdempotencyKey + replay + conflict
          const idempKey = `ik_${suffix}`;
          const [r1, r2] = yield* Effect.all(
            [
              platform.reserveIdempotencyKey({
                key: idempKey,
                method: "POST",
                path: "/v1/profiles",
                requestHash: "hash_1",
                workspaceId: workspace,
              }),
              platform.reserveIdempotencyKey({
                key: idempKey,
                method: "POST",
                path: "/v1/profiles",
                requestHash: "hash_1",
                workspaceId: workspace,
              }),
            ],
            { concurrency: 2 },
          );
          expect([r1.kind, r2.kind].toSorted()).toEqual(["in_flight", "reserved"]);

          const conflict = yield* platform.reserveIdempotencyKey({
            key: idempKey,
            method: "POST",
            path: "/v1/profiles",
            requestHash: "hash_other",
            workspaceId: workspace,
          });
          expect(conflict.kind).toBe("conflict");

          yield* platform.storeIdempotencyResponse({
            key: idempKey,
            method: "POST",
            path: "/v1/profiles",
            requestHash: "hash_1",
            responseJson: '{"ok":true}',
            statusCode: 200,
            workspaceId: workspace,
          });
          const replayed = yield* platform.reserveIdempotencyKey({
            key: idempKey,
            method: "POST",
            path: "/v1/profiles",
            requestHash: "hash_1",
            workspaceId: workspace,
          });
          expect(replayed.kind).toBe("replay");

          // 4. Concurrent multipart upload complete vs abort claim
          const mediaId = `med_${suffix}`;
          yield* platform.createUploadSession({
            mediaId,
            objectKey: `${workspace}/${mediaId}.mp4`,
            publicUrl: `https://cdn.peal.example/${mediaId}.mp4`,
            uploadId: `up_${suffix}`,
            workspaceId: workspace,
          });
          const [uc1, uc2] = yield* Effect.all(
            [
              platform.claimUploadSessionTransition({
                mediaId,
                targetStatus: "completing",
                workspaceId: workspace,
              }),
              platform.claimUploadSessionTransition({
                mediaId,
                targetStatus: "aborting",
                workspaceId: workspace,
              }),
            ],
            { concurrency: 2 },
          );
          expect([uc1.kind, uc2.kind].toSorted()).toEqual(["claimed", "conflict"]);

          // 5. Concurrent webhook DLQ single replay
          const dlqId = `whd_${suffix}`;
          yield* platform.quarantineWebhookDelivery({
            attempts: 3,
            deliveryId: dlqId,
            endpointId: "ep_pg",
            endpointUrl: "https://hook.example.com",
            eventId: `evt_${suffix}`,
            eventType: "post.published",
            lastError: "500",
            lastStatusCode: 500,
            payloadJson: "{}",
            workspaceId: workspace,
          });
          const [d1, d2] = yield* Effect.all(
            [
              platform.claimWebhookDlqForReplay({
                workspaceId: workspace,
                endpointId: "ep_pg",
                deliveryId: dlqId,
              }),
              platform.claimWebhookDlqForReplay({
                workspaceId: workspace,
                endpointId: "ep_pg",
                deliveryId: dlqId,
              }),
            ],
            { concurrency: 2 },
          );
          expect([d1.kind, d2.kind].toSorted()).toEqual(["already_replayed", "claimed"]);

          // 6. Durable Ad Safety & Change Sheet SQL transaction
          const sheetId = `acs_${suffix}`;
          yield* platform.createAdChangeSheet({
            proposedDailyBudgetMinorUnits: 10_000,
            sheet: {
              adAccountId: `ad_${suffix}`,
              approvedBy: null,
              budgetDeltaPct: 10,
              createdAt: new Date().toISOString(),
              currency: "USD",
              currentDailyBudgetMinorUnits: null,
              currentValue: "9000",
              field: "daily_budget",
              id: sheetId,
              kind: "updateBudget",
              learningPhaseWarning: false,
              network: "meta",
              proposedBy: "usr_agent",
              proposedByCredentialId: null,
              proposedByKind: "agent",
              proposedDailyBudgetMinorUnits: null,
              proposedValue: "10000",
              rationale: "Live Postgres test",
              status: "pendingApproval",
              targetRef: "cmp_1",
            },
            workspaceId: workspace,
          });

          const readOnlyRes = yield* platform.approveAdChangeSheet({
            approvedBy: "usr_owner",
            changeSheetId: sheetId,
            workspaceId: workspace,
          });
          expect(readOnlyRes.kind).toBe("read_only");

          yield* platform.upsertAdAccountSafety(workspace, {
            adAccountId: `ad_${suffix}`,
            currency: "USD",
            dailyBudgetCapMinorUnits: 20_000,
            enableWrites: true,
            learningPhaseWarnDeltaPct: 20,
            max24hBudgetDeltaPct: 50,
            maxCampaignsCreatedPer24h: 10,
            monthlySpendCeilingMinorUnits: 500_000,
            status: "writesApproved",
          });

          // High MTD spend must trigger spend_ceiling_exceeded
          const overMtd = yield* platform.approveAdChangeSheet({
            approvedBy: "usr_owner",
            changeSheetId: sheetId,
            currentMonthSpendMinorUnits: 495_000,
            workspaceId: workspace,
          });
          expect(overMtd.kind).toBe("spend_ceiling_exceeded");

          const approvedRes = yield* platform.approveAdChangeSheet({
            approvedBy: "usr_owner",
            changeSheetId: sheetId,
            currentMonthSpendMinorUnits: 0,
            workspaceId: workspace,
          });
          expect(approvedRes.kind).toBe("approved");

          const rolledBack = yield* platform.rollbackAdChangeSheet({
            changeSheetId: sheetId,
            workspaceId: workspace,
          });
          expect(rolledBack.kind).toBe("updated");

          const reapproveAfterRollback = yield* platform.approveAdChangeSheet({
            approvedBy: "usr_owner",
            changeSheetId: sheetId,
            workspaceId: workspace,
          });
          expect(reapproveAfterRollback.kind).toBe("invalid_status");

          // 6b. BIGINT ad money columns (> 2^31 - 1, e.g. COP/IDR budgets) round-trip cleanly
          const bigAdAccountId = `ad_cop_${suffix}`;
          const bigSheetId = `acs_cop_${suffix}`;
          yield* platform.upsertAdAccountSafety(workspace, {
            adAccountId: bigAdAccountId,
            currency: "COP",
            dailyBudgetCapMinorUnits: 5_000_000_000,
            enableWrites: true,
            learningPhaseWarnDeltaPct: 20,
            max24hBudgetDeltaPct: 50,
            maxCampaignsCreatedPer24h: 10,
            monthlySpendCeilingMinorUnits: 150_000_000_000,
            status: "writesApproved",
          });
          const bigSafety = yield* platform.getAdAccountSafety(workspace, bigAdAccountId);
          expect(Option.isSome(bigSafety)).toBe(true);
          if (Option.isSome(bigSafety)) {
            expect(bigSafety.value.dailyBudgetCapMinorUnits).toBe(5_000_000_000);
            expect(bigSafety.value.monthlySpendCeilingMinorUnits).toBe(150_000_000_000);
          }
          yield* platform.createAdChangeSheet({
            proposedDailyBudgetMinorUnits: 4_500_000_000,
            sheet: {
              adAccountId: bigAdAccountId,
              approvedBy: null,
              budgetDeltaPct: 10,
              createdAt: new Date().toISOString(),
              currency: "COP",
              currentDailyBudgetMinorUnits: null,
              currentValue: "4000000000",
              field: "daily_budget",
              id: bigSheetId,
              kind: "updateBudget",
              learningPhaseWarning: false,
              network: "meta",
              proposedBy: "usr_agent",
              proposedByCredentialId: null,
              proposedByKind: "agent",
              proposedDailyBudgetMinorUnits: null,
              proposedValue: "4500000000",
              rationale: "Live Postgres BIGINT COP test",
              status: "pendingApproval",
              targetRef: "cmp_cop",
            },
            workspaceId: workspace,
          });
          const bigApproved = yield* platform.approveAdChangeSheet({
            approvedBy: "usr_owner",
            changeSheetId: bigSheetId,
            currentMonthSpendMinorUnits: 0,
            workspaceId: workspace,
          });
          expect(bigApproved.kind).toBe("approved");

          // 6c. Analytics SQL filtering BEFORE LIMIT (matches beyond limit*3)
          for (let index = 1; index <= 12; index += 1) {
            yield* platform.recordAnalyticsSnapshot({
              connectionId: `conn_noise_${suffix}`,
              entityKey: `noise_${String(index)}`,
              payloadJson: "{}",
              platformOrNetwork: "x",
              profileId: `prf_noise_${suffix}`,
              scope: "organic_post",
              syncedAt: new Date().toISOString(),
              workspaceId: workspace,
            });
          }
          for (let index = 1; index <= 3; index += 1) {
            yield* platform.recordAnalyticsSnapshot({
              connectionId: `conn_match_${suffix}`,
              entityKey: `match_${String(index)}`,
              payloadJson: "{}",
              platformOrNetwork: "instagram",
              profileId: `prf_match_${suffix}`,
              scope: "organic_post",
              syncedAt: new Date().toISOString(),
              workspaceId: workspace,
            });
          }
          const filteredPage1 = yield* platform.listAnalyticsSnapshots({
            connectionId: `conn_match_${suffix}`,
            limit: 2,
            platformOrNetwork: "instagram",
            profileId: `prf_match_${suffix}`,
            scope: "organic_post",
            workspaceId: workspace,
          });
          expect(filteredPage1.items.map((row) => row.entityKey)).toEqual(["match_1", "match_2"]);
          expect(filteredPage1.nextCursor).not.toBeNull();
          const filteredPage2 = yield* platform.listAnalyticsSnapshots({
            connectionId: `conn_match_${suffix}`,
            cursor: Number(filteredPage1.nextCursor),
            limit: 2,
            platformOrNetwork: "instagram",
            profileId: `prf_match_${suffix}`,
            scope: "organic_post",
            workspaceId: workspace,
          });
          expect(filteredPage2.items.map((row) => row.entityKey)).toEqual(["match_3"]);
          expect(filteredPage2.nextCursor).toBeNull();

          const filteredDelta1 = yield* platform.readAnalyticsDelta({
            connectionId: `conn_match_${suffix}`,
            includePaidAds: false,
            limit: 2,
            profileId: `prf_match_${suffix}`,
            sinceSeq: 0,
            workspaceId: workspace,
          });
          expect(filteredDelta1.items.map((row) => row.entityKey)).toEqual(["match_1", "match_2"]);
          expect(filteredDelta1.hasMore).toBe(true);
          const filteredDelta2 = yield* platform.readAnalyticsDelta({
            connectionId: `conn_match_${suffix}`,
            includePaidAds: false,
            limit: 2,
            profileId: `prf_match_${suffix}`,
            sinceSeq: filteredDelta1.nextSeq,
            workspaceId: workspace,
          });
          expect(filteredDelta2.items.map((row) => row.entityKey)).toEqual(["match_3"]);
          expect(filteredDelta2.hasMore).toBe(false);

          // 6d. Transactional workspace erasure deletes all 9 PlatformStore tables without touching siblings
          const wsKeep = `ws_pg_keep_${suffix}`;
          yield* platform.upsertBackfillJob({
            accountRefId: `conn_match_${suffix}`,
            scope: "organic_post",
            status: "ready",
            workspaceId: workspace,
          });
          const keepProfile = yield* platform.upsertProfile({
            displayName: "Keep Workspace",
            externalId: `ext_keep_${suffix}`,
            workspaceId: wsKeep,
          });
          const purged = yield* opStore.deleteWorkspaceData(workspace);
          expect(purged.purgedTables).toBe(
            OPERATIONAL_WORKSPACE_PURGED_TABLE_COUNT + PLATFORM_STORE_TABLE_COUNT,
          );
          const erasedProfile = yield* platform.getProfile(workspace, u1.profile.id);
          const erasedSession = yield* platform.getConnectSession(workspace, `cs_ok_${suffix}`);
          const erasedDlq = yield* platform.listWebhookDlq(workspace);
          const erasedIdemp = yield* platform.checkIdempotencyKey({
            key: idempKey,
            method: "POST",
            path: "/v1/profiles",
            requestHash: "hash_1",
            workspaceId: workspace,
          });
          const erasedSheet = yield* platform.getAdChangeSheet(workspace, bigSheetId);
          const erasedSafety = yield* platform.getAdAccountSafety(workspace, bigAdAccountId);
          const erasedUpload = yield* platform.getUploadSession(workspace, mediaId);
          const erasedSnapshots = yield* platform.listAnalyticsSnapshots({
            limit: 10,
            scope: "organic_post",
            workspaceId: workspace,
          });
          const erasedBackfill = yield* platform.getBackfillJob({
            accountRefId: `conn_match_${suffix}`,
            scope: "organic_post",
            workspaceId: workspace,
          });
          const keptProfile = yield* platform.getProfile(wsKeep, keepProfile.profile.id);

          expect(Option.isNone(erasedProfile)).toBe(true);
          expect(Option.isNone(erasedSession)).toBe(true);
          expect(erasedDlq).toEqual([]);
          expect(erasedIdemp).toEqual({ kind: "fresh" });
          expect(Option.isNone(erasedSheet)).toBe(true);
          expect(Option.isNone(erasedSafety)).toBe(true);
          expect(Option.isNone(erasedUpload)).toBe(true);
          expect(erasedSnapshots.items).toEqual([]);
          expect(Option.isNone(erasedBackfill)).toBe(true);
          expect(Option.isSome(keptProfile)).toBe(true);
          yield* opStore.deleteWorkspaceData(wsKeep);

          // 7. OperationalStorePostgres fencing + zombie reaper
          const nowMs = yield* Clock.currentTimeMillis;
          const jobId = `job_pg_${suffix}`;
          yield* opStore.enqueueJob({
            fingerprint: null,
            id: jobId,
            kind: "erasure",
            maxAttempts: 2,
            payloadJson: "{}",
            runAtMs: nowMs - 5_000,
            targetRef: workspace,
            workspaceId: workspace,
          });
          const claimed1 = yield* opStore.claimDueJobs("erasure", { limit: 50, leaseMs: -1000 });
          const myJob1 = claimed1.find((job) => job.id === jobId);
          expect(myJob1?.attempts).toBe(1);

          const claimed2 = yield* opStore.claimDueJobs("erasure", { limit: 50, leaseMs: 60_000 });
          const myJob2 = claimed2.find((job) => job.id === jobId);
          expect(myJob2?.attempts).toBe(2);

          // Stale attempt=1 failJob must NOT touch attempt=2
          yield* opStore.failJob({
            workspaceId: workspace,
            jobId,
            reason: "stale",
            retryAtMs: nowMs - 5_000,
            expectedAttempts: 1,
          });
          yield* opStore.completeJob({ workspaceId: workspace, jobId, expectedAttempts: 2 });

          const zombieId = `job_pg_zombie_${suffix}`;
          yield* opStore.enqueueJob({
            fingerprint: null,
            id: zombieId,
            kind: "liveVerification",
            maxAttempts: 1,
            payloadJson: "{}",
            runAtMs: nowMs - 5_000,
            targetRef: workspace,
            workspaceId: workspace,
          });
          const z1 = yield* opStore.claimDueJobs("liveVerification", { limit: 50, leaseMs: -1000 });
          expect(z1.some((job) => job.id === zombieId)).toBe(true);
          const z2 = yield* opStore.claimDueJobs("liveVerification", {
            limit: 50,
            leaseMs: 60_000,
          });
          expect(z2.some((job) => job.id === zombieId)).toBe(false);

          const zombieStatusQuery = SqlSchema.findOneOption({
            Request: Schema.String,
            Result: Schema.Struct({ status: Schema.String }),
            execute: (id) => sql`SELECT status FROM peal_scheduled_jobs WHERE id = ${id}`,
          });
          const zombieRow = yield* zombieStatusQuery(zombieId);
          expect(Option.isSome(zombieRow) ? zombieRow.value.status : null).toBe("failed");

          // 8. AdvisoryLock mutual exclusion + zero leaked pg_locks on real Postgres pool
          const lockKey = `pg_lock_${suffix}`;
          const activeRef = yield* Ref.make(0);
          const maxActiveRef = yield* Ref.make(0);

          const criticalSection = withAdvisoryLock(
            lockKey,
            Effect.gen(function* () {
              const current = yield* Ref.updateAndGet(activeRef, (count) => count + 1);
              yield* Ref.update(maxActiveRef, (maximum) => Math.max(maximum, current));
              yield* Effect.sleep("25 millis");
              yield* Ref.update(activeRef, (count) => count - 1);
            }),
          );

          yield* Effect.all([criticalSection, criticalSection], { concurrency: 2 });
          const maxActive = yield* Ref.get(maxActiveRef);
          expect(maxActive).toBe(1);

          const leakedLocksQuery = SqlSchema.findAll({
            Request: Schema.String,
            Result: Schema.Struct({ objid: Schema.Unknown }),
            execute: (key) => sql`
              SELECT objid FROM pg_locks
              WHERE locktype = 'advisory'
                AND ((classid::bigint << 32) | objid::bigint) = hashtextextended(${key}, 0)
            `,
          });
          const leaked = yield* leakedLocksQuery(lockKey);
          expect(leaked.length).toBe(0);

          // 9. OperationalStorePostgres oauth_client_id migration, COALESCE preservation, and stampMissingXClientId
          // Use a dedicated 1-connection pool so `SET search_path` never races across pooled connections.
          const migrationSchema = `peal_mig_${suffix}`;
          const migrationSqlLayer = makePostgresSqlLayer(Redacted.make(dbUrl), 1);
          yield* Effect.gen(function* () {
            const migSql = yield* SqlClient;
            yield* migSql.unsafe(`CREATE SCHEMA ${migrationSchema}`);
            yield* Effect.gen(function* () {
              yield* migSql.unsafe(`SET search_path TO ${migrationSchema}`);
              // Boot full tables in isolated schema, then drop oauth_client_id to simulate a pre-PR-B database
              yield* ensureOperationalTables(migSql);
              yield* migSql.unsafe(`ALTER TABLE peal_oauth_tokens DROP COLUMN oauth_client_id`);

              const hasColQuery = SqlSchema.findOneOption({
                Request: Schema.Void,
                Result: Schema.Struct({ present: Schema.Boolean }),
                execute: () => migSql`
                  SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.columns
                    WHERE table_schema = current_schema()
                      AND table_name = 'peal_oauth_tokens'
                      AND column_name = 'oauth_client_id'
                  ) AS present
                `,
              });
              const beforeBoot = yield* hasColQuery(undefined);
              expect(Option.isSome(beforeBoot) && beforeBoot.value.present).toBe(false);

              // Re-running ensureOperationalTables must detect missing oauth_client_id and add it
              yield* ensureOperationalTables(migSql);
              const afterBoot = yield* hasColQuery(undefined);
              expect(Option.isSome(afterBoot) && afterBoot.value.present).toBe(true);
            }).pipe(
              Effect.ensuring(
                migSql
                  .unsafe(`SET search_path TO public`)
                  .pipe(
                    Effect.andThen(
                      migSql.unsafe(`DROP SCHEMA IF EXISTS ${migrationSchema} CASCADE`),
                    ),
                    Effect.ignore,
                  ),
              ),
            );
          }).pipe(Effect.provide(migrationSqlLayer));

          const stampedId = `soc_x_pg_keep_${suffix}`;
          const nullXId = `soc_x_pg_null_${suffix}`;
          const nullLiId = `soc_li_pg_null_${suffix}`;
          yield* opStore.saveEncryptedToken({
            accessTokenCiphertext: "v1:a.b",
            accountKind: "social",
            accountRefId: stampedId,
            expiresAtMs: nowMs + 3_600_000,
            externalAccountId: "ext_pg_keep",
            handle: "@pg_keep",
            loginCustomerId: null,
            oauthClientId: "byo_pg_client_1",
            platform: "x",
            providerUserId: null,
            refreshTokenCiphertext: "v1:c.d",
            scopes: "tweet.read tweet.write offline.access",
            serviceUrl: null,
            workspaceId: workspace,
            xAnalyticsOptIn: false,
          });
          // Re-saving without oauthClientId must preserve stored oauthClientId via COALESCE
          yield* opStore.saveEncryptedToken({
            accessTokenCiphertext: "v1:e.f",
            accountKind: "social",
            accountRefId: stampedId,
            expiresAtMs: nowMs + 7_200_000,
            externalAccountId: "ext_pg_keep",
            handle: "@pg_keep",
            loginCustomerId: null,
            oauthClientId: null,
            platform: "x",
            providerUserId: null,
            refreshTokenCiphertext: "v1:g.h",
            scopes: "tweet.read tweet.write offline.access",
            serviceUrl: null,
            workspaceId: workspace,
            xAnalyticsOptIn: false,
          });
          const keptRow = yield* opStore.getEncryptedToken(stampedId);
          expect(keptRow?.oauthClientId).toBe("byo_pg_client_1");

          yield* opStore.saveEncryptedToken({
            accessTokenCiphertext: "v1:i.j",
            accountKind: "social",
            accountRefId: nullXId,
            expiresAtMs: nowMs + 3_600_000,
            externalAccountId: "ext_pg_null_x",
            handle: "@pg_null_x",
            loginCustomerId: null,
            oauthClientId: null,
            platform: "x",
            providerUserId: null,
            refreshTokenCiphertext: "v1:k.l",
            scopes: "tweet.read tweet.write offline.access",
            serviceUrl: null,
            workspaceId: workspace,
            xAnalyticsOptIn: false,
          });
          yield* opStore.saveEncryptedToken({
            accessTokenCiphertext: "v1:m.n",
            accountKind: "social",
            accountRefId: nullLiId,
            expiresAtMs: nowMs + 3_600_000,
            externalAccountId: "ext_pg_null_li",
            handle: "@pg_null_li",
            loginCustomerId: null,
            oauthClientId: null,
            platform: "linkedin",
            providerUserId: null,
            refreshTokenCiphertext: "v1:o.p",
            scopes: "openid profile w_member_social",
            serviceUrl: null,
            workspaceId: workspace,
            xAnalyticsOptIn: false,
          });

          yield* opStore.stampMissingXClientId(workspace, "stamped_pg_client");
          expect((yield* opStore.getEncryptedToken(nullXId))?.oauthClientId).toBe(
            "stamped_pg_client",
          );
          expect((yield* opStore.getEncryptedToken(stampedId))?.oauthClientId).toBe(
            "byo_pg_client_1",
          );
          expect((yield* opStore.getEncryptedToken(nullLiId))?.oauthClientId).toBeNull();
          yield* opStore.deleteWorkspaceData(workspace);
        }).pipe(Effect.provide(storesLayer)),
      );
    });
  },
);

/** Runs `effect` and returns what it sent to the database, as telemetry records it. */
const withSqlSpans = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
  const spans: Tracer.NativeSpan[] = [];
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);

      return span;
    },
  });

  return effect.pipe(
    Effect.withTracer(tracer),
    Effect.map((result) => ({
      queries: spans.flatMap((span) => {
        const text = span.attributes.get("db.query.text");

        return Schema.is(Schema.String)(text) ? [text.trim()] : [];
      }),
      result,
      spans: spans.map(({ name }) => name),
    })),
  );
};

/** Runs a test against an empty queue that no other suite writes to. */
const withOwnQueue = <A, E>(effect: Effect.Effect<A, E, OperationalStore | SqlClient>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const databaseUrl = yield* ownDatabase;
      const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 4);
      const layer = OperationalStorePostgres.pipe(Layer.provideMerge(sqlLayer));

      return yield* effect.pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

const enqueueJob = (
  id: string,
  {
    kind = "webhookDelivery",
    maxAttempts = 3,
    runAtMs = 1000,
  }: { kind?: ScheduledJobKind; maxAttempts?: number; runAtMs?: number } = {},
) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* store.enqueueJob({
      fingerprint: null,
      id,
      kind,
      maxAttempts,
      payloadJson: "{}",
      runAtMs,
      targetRef: "endpoint",
      workspaceId: "ws_queue",
    });
  });

describe.skipIf(!postgresUrl)("claiming due jobs in PostgreSQL", () => {
  test("asks one question, outside a transaction, when no job is due", () =>
    withOwnQueue(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;
        yield* enqueueJob("running");
        yield* store.claimDueJobs("webhookDelivery");
        yield* enqueueJob("later", { runAtMs: nowMs + 3_600_000 });

        const { result, spans } = yield* withSqlSpans(store.claimDueJobs("webhookDelivery"));

        expect(result).toEqual([]);
        expect(spans).toHaveLength(1);
        expect(spans).not.toContain("sql.transaction");
      }),
    ));

  test("settles an expired final attempt when nothing else is due", () =>
    withOwnQueue(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* enqueueJob("last", { maxAttempts: 1 });
        yield* store.claimDueJobs("webhookDelivery", { limit: 1, leaseMs: 0 });

        const claimed = yield* store.claimDueJobs("webhookDelivery");

        expect(claimed).toEqual([]);
        const job = yield* store.getJob("last");
        expect(job).toMatchObject({ attempts: 1, status: "failed" });
      }),
    ));

  test("takes back a job whose lease expired with attempts left", () =>
    withOwnQueue(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* enqueueJob("retry");
        yield* store.claimDueJobs("webhookDelivery", { limit: 1, leaseMs: 0 });

        const claimed = yield* store.claimDueJobs("webhookDelivery");

        expect(claimed).toMatchObject([{ attempts: 2, id: "retry", status: "running" }]);
      }),
    ));

  test("gives each due job to one of two concurrent claimers", () =>
    withOwnQueue(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const ids = Array.from({ length: 20 }, (_, index) => `job_${String(index)}`);
        yield* Effect.forEach(ids, (id) => enqueueJob(id), { concurrency: 1 });

        const claim = store.claimDueJobs("webhookDelivery", { limit: 20 });
        const claims = yield* Effect.all([claim, claim], { concurrency: 2 });

        const claimed = claims.flat().map(({ id }) => id);
        expect(claimed.toSorted()).toEqual(ids.toSorted());
      }),
    ));
});

describe.skipIf(!postgresUrl)("reaping expired final-attempt jobs in PostgreSQL", () => {
  test("runs one read-only SELECT and zero UPDATEs when queue is empty or running leases are healthy", () =>
    withOwnQueue(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const sql = yield* SqlClient;

        const emptyCheck = yield* withSqlSpans(store.reapExpiredFinalAttemptJobs("publishPost"));
        expect(emptyCheck.result).toEqual([]);
        expect(emptyCheck.queries).toHaveLength(1);
        expect(emptyCheck.queries[0]).toMatch(/^SELECT\b/i);
        expect(emptyCheck.queries.filter((query) => /\bUPDATE\b/i.test(query))).toHaveLength(0);
        expect(emptyCheck.spans).not.toContain("sql.transaction");

        const readUpdatedAt = SqlSchema.findOneOption({
          Request: Schema.String,
          Result: Schema.Struct({ updated_at: Schema.String }),
          execute: (id) =>
            sql`SELECT updated_at::text AS updated_at FROM peal_scheduled_jobs WHERE id = ${id}`,
        });

        yield* enqueueJob("pub_healthy", { kind: "publishPost", maxAttempts: 1 });
        yield* store.claimDueJobs("publishPost", { limit: 1, leaseMs: 60_000 });
        const beforeUpdateRow = yield* readUpdatedAt("pub_healthy");

        const healthyCheck = yield* withSqlSpans(store.reapExpiredFinalAttemptJobs("publishPost"));
        expect(healthyCheck.result).toEqual([]);
        expect(healthyCheck.queries).toHaveLength(1);
        expect(healthyCheck.queries[0]).toMatch(/^SELECT\b/i);
        expect(healthyCheck.queries.filter((query) => /\bUPDATE\b/i.test(query))).toHaveLength(0);
        expect(healthyCheck.spans).not.toContain("sql.transaction");

        const afterUpdateRow = yield* readUpdatedAt("pub_healthy");
        expect(Option.isSome(beforeUpdateRow)).toBe(true);
        expect(afterUpdateRow).toEqual(beforeUpdateRow);
      }),
    ));

  test("reaps an expired final-attempt publishPost job while leaving healthy and retryable jobs alone", () =>
    withOwnQueue(
      Effect.gen(function* () {
        const store = yield* OperationalStore;

        yield* enqueueJob("pub_healthy", { kind: "publishPost", maxAttempts: 1 });
        yield* store.claimDueJobs("publishPost", { limit: 1, leaseMs: 60_000 });

        yield* enqueueJob("pub_retryable", { kind: "publishPost", maxAttempts: 2 });
        yield* enqueueJob("pub_expired_final", { kind: "publishPost", maxAttempts: 1 });
        const claimed = yield* store.claimDueJobs("publishPost", { limit: 2, leaseMs: 0 });
        expect(claimed.map(({ id }) => id).toSorted()).toEqual([
          "pub_expired_final",
          "pub_retryable",
        ]);

        const reaped = yield* store.reapExpiredFinalAttemptJobs("publishPost", {
          limit: 20,
          leaseMs: 60_000,
        });
        expect(reaped.map(({ id }) => id)).toEqual(["pub_expired_final"]);
        expect(reaped[0]).toMatchObject({
          attempts: 1,
          id: "pub_expired_final",
          lastError: FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
          status: "running",
        });

        const healthy = yield* store.getJob("pub_healthy");
        expect(healthy).toMatchObject({
          attempts: 1,
          id: "pub_healthy",
          lastError: null,
          status: "running",
        });

        const retryable = yield* store.getJob("pub_retryable");
        expect(retryable).toMatchObject({
          attempts: 1,
          id: "pub_retryable",
          lastError: null,
          status: "running",
        });
      }),
    ));
});

describe.skipIf(!postgresUrl)("counting overdue jobs in PostgreSQL", () => {
  const TEN_MINUTES_MS = 600_000;
  /** Makes a job as old as if it was stored and due `minutes` ago. */
  const makeDue = (id: string, minutes: number) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const minutesAgo = sql`now() - (${minutes}::int * interval '1 minute')`;
      yield* sql`
        UPDATE peal_scheduled_jobs
        SET run_at = ${minutesAgo}, created_at = ${minutesAgo}
        WHERE id = ${id}
      `;
    });

  test("counts waiting and running jobs by when they were due, in one query", () =>
    withOwnQueue(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;

        const idle = yield* store.countOverdueJobs("publishPost", TEN_MINUTES_MS);
        expect(idle).toEqual({ count: 0, oldestOverdueMs: 0 });

        yield* enqueueJob("running", { kind: "publishPost" });
        yield* enqueueJob("retried", { kind: "publishPost" });
        yield* store.claimDueJobs("publishPost", { limit: 2 });
        yield* makeDue("running", 20);
        yield* makeDue("retried", 20);
        yield* store.failJob({
          jobId: "retried",
          reason: "The network asked to wait",
          retryAtMs: nowMs + 3_600_000,
          workspaceId: "ws_queue",
        });
        yield* enqueueJob("done", { kind: "publishPost" });
        yield* store.completeJob({ jobId: "done", workspaceId: "ws_queue" });
        yield* makeDue("done", 20);
        yield* enqueueJob("due_11_minutes_ago", { kind: "publishPost" });
        yield* makeDue("due_11_minutes_ago", 11);
        yield* enqueueJob("due_9_minutes_ago", { kind: "publishPost" });
        yield* makeDue("due_9_minutes_ago", 9);
        yield* enqueueJob("backdated", { kind: "publishPost" });
        yield* enqueueJob("other_kind");
        yield* makeDue("other_kind", 20);

        const { queries, result } = yield* withSqlSpans(
          store.countOverdueJobs("publishPost", TEN_MINUTES_MS),
        );
        expect(queries).toHaveLength(1);
        expect(result.count).toBe(2);
        expect(result.oldestOverdueMs).toBeGreaterThanOrEqual(20 * 60_000);
        expect(result.oldestOverdueMs).toBeLessThan(21 * 60_000);
      }),
    ));
});
