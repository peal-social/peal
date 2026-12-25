import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase } from "./support/postgres-database.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

describe.skipIf(!postgresUrl)(
  "PostgreSQL 18 live integration: account billing and plan limits",
  () => {
    test("counts social accounts per live Scale subscription and leaves everything else out", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
      const workspace = (name: string) => `ws_${name}_${suffix}`;

      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const subscribe = (name: string, tier: "agency" | "scale", subscribed = true) =>
            store.upsertWorkspaceBilling({
              billingEnabled: true,
              byoXAppConfigured: false,
              stripeCustomerId: `cus_${suffix}`,
              stripeSubscriptionId: subscribed ? `sub_${name}_${suffix}` : null,
              tier,
              workspaceId: workspace(name),
            });
          const connect = (name: string, accountKind: "ad" | "social", index: number) =>
            store.saveEncryptedToken({
              accessTokenCiphertext: "synthetic",
              accountKind,
              accountRefId: `${accountKind}_${name}_${String(index)}_${suffix}`,
              expiresAtMs: null,
              externalAccountId: `ext_${String(index)}`,
              handle: "@northstar",
              loginCustomerId: null,
              platform: accountKind === "ad" ? "meta" : "bluesky",
              refreshTokenCiphertext: null,
              scopes: "",
              serviceUrl: null,
              workspaceId: workspace(name),
              xAnalyticsOptIn: false,
            });

          yield* subscribe("full", "scale");
          yield* subscribe("empty", "scale");
          yield* subscribe("unsubscribed", "scale", false);
          yield* subscribe("agency", "agency");
          yield* connect("full", "social", 1);
          yield* connect("full", "social", 2);
          yield* connect("full", "ad", 1);
          yield* connect("agency", "social", 1);

          const rows = yield* store.listScaleSubscriptions;
          const counts = rows
            .filter((row) => row.workspaceId.endsWith(suffix))
            .map((row) => [row.workspaceId, row.connectedAccounts] as const);

          expect(Object.fromEntries(counts)).toEqual({
            [workspace("empty")]: 0,
            [workspace("full")]: 2,
          });

          // Pausing takes an account out of every count, and a new sign-in doesn't undo it.
          yield* store.setTokenPaused(workspace("full"), `social_full_1_${suffix}`, true);
          yield* connect("full", "social", 1);
          const active = yield* store.countWorkspaceTokens(workspace("full"), "social");
          expect(active).toBe(1);
          const allowances = yield* store.listAccountAllowances;
          expect(allowances.find((row) => row.workspaceId === workspace("full"))).toEqual({
            activeAccounts: 1,
            freeAllowanceTaken: false,
            pausedAccounts: 1,
            tier: "scale",
            workspaceId: workspace("full"),
          });

          yield* store.setKeptAccounts(workspace("full"), [`social_full_2_${suffix}`]);
          const chosen = yield* store.listWorkspaceTokens(workspace("full"), "social");
          expect(
            chosen
              .filter((token) => token.keepOnDowngrade === true)
              .map((token) => token.accountRefId),
          ).toEqual([`social_full_2_${suffix}`]);
          yield* store.setKeptAccounts(workspace("full"), []);
          const cleared = yield* store.listWorkspaceTokens(workspace("full"), "social");
          expect(cleared.some((token) => token.keepOnDowngrade === true)).toBe(false);
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 2)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });

    test("counts accounts resumed and connected at the same time one after the other", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
      const workspaceId = `ws_resume_${suffix}`;
      const id = (index: number) => `social_${String(index)}_${suffix}`;
      const token = (index: number) => ({
        accessTokenCiphertext: "synthetic",
        accountKind: "social" as const,
        accountRefId: id(index),
        expiresAtMs: null,
        externalAccountId: `ext_${String(index)}`,
        handle: "@northstar",
        loginCustomerId: null,
        platform: "bluesky",
        refreshTokenCiphertext: null,
        scopes: "",
        serviceUrl: null,
        workspaceId,
        xAnalyticsOptIn: false,
      });

      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          for (const index of [0, 1, 2, 3, 4]) {
            yield* store.saveEncryptedToken(token(index));
            yield* store.setTokenPaused(workspaceId, id(index), index > 0);
          }

          const outcomes = yield* Effect.all(
            [
              ...[1, 2, 3, 4].map((index) => store.resumeToken(workspaceId, id(index), 3)),
              ...[5, 6].map((index) =>
                store
                  .connectEncryptedToken(token(index), 3)
                  .pipe(Effect.map((outcome) => outcome._tag === "Connected")),
              ),
            ],
            { concurrency: "unbounded" },
          );
          expect(outcomes.filter(Boolean)).toHaveLength(2);
          const active = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(active).toBe(3);

          // An active account needs no place, and another workspace can't resume this one.
          const alreadyActive = yield* store.resumeToken(workspaceId, id(0), 0);
          expect(alreadyActive).toBe(true);
          yield* store.setTokenPaused(workspaceId, id(0), true);
          yield* store.resumeToken(`ws_other_${suffix}`, id(0), null);
          const kept = yield* store.getEncryptedToken(id(0));
          expect(kept?.paused).toBe(true);
          const unlimited = yield* store.resumeToken(workspaceId, id(0), null);
          expect(unlimited).toBe(true);
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 4)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });

    test("remembers a business purchase until it is told otherwise", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      const workspaceId = `ws_business_${String(Date.now())}`;

      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const seen: (boolean | undefined)[] = [];
          for (const boughtAsBusiness of [undefined, true, undefined, false, undefined, true]) {
            // Stripe events and a withdrawal update the row, and only the first event creates it.
            const save =
              seen.length === 0 ? store.upsertWorkspaceBilling : store.updateWorkspaceBilling;
            yield* save({
              billingEnabled: true,
              ...(boughtAsBusiness !== undefined ? { boughtAsBusiness } : {}),
              byoXAppConfigured: false,
              stripeCustomerId: null,
              stripeSubscriptionId: null,
              tier: "pro",
              workspaceId,
            });
            const saved = yield* store.getWorkspaceBilling(workspaceId);
            seen.push(saved?.boughtAsBusiness);
          }

          expect(seen).toEqual([false, true, true, false, false, true]);
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 2)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });

    test("gives the Free allowance to an owner's oldest Free workspace only", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
      const id = (name: string) => `ws_${name}_${suffix}`;

      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const join = (workspaceId: string, user: string) =>
            store.upsertMembership({
              email: `${user}@example.com`,
              mfaEnabled: false,
              name: user,
              role: "owner",
              userId: `${user}_${suffix}`,
              workspaceId,
            });
          const setTier = (workspaceId: string, tier: "free" | "pro") =>
            store.upsertWorkspaceBilling({
              billingEnabled: true,
              byoXAppConfigured: false,
              stripeCustomerId: null,
              stripeSubscriptionId: null,
              tier,
              workspaceId,
            });
          const taken = Effect.gen(function* () {
            const result: Record<string, boolean | undefined> = {};
            for (const name of ["first", "second", "friend"]) {
              const billing = yield* store.getWorkspaceBilling(id(name));
              result[name] = billing?.freeAllowanceTaken;
            }

            return result;
          });

          yield* join(id("first"), "a");
          yield* join(id("friend"), "b");
          yield* join(id("second"), "a");
          yield* join(id("friend"), "a");
          for (const name of ["first", "second", "friend"]) {
            yield* setTier(id(name), "free");
          }
          const allFree = yield* taken;
          expect(allFree).toEqual({ first: false, friend: false, second: true });

          const member = yield* store.resolveMemberAuthContext(`a_${suffix}`, id("second"));
          expect(member?.billing?.freeAllowanceTaken).toBe(true);

          yield* setTier(id("first"), "pro");
          const upgraded = yield* taken;
          expect(upgraded).toEqual({ first: false, friend: false, second: false });
        }).pipe(
          Effect.provide(
            OperationalStorePostgres.pipe(
              Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 2)),
            ),
          ),
          Effect.scoped,
        ),
      );
    });

    test("skips the free-allowance membership subquery on paid, self-hosted, and unbilled hot lookups while keeping getWorkspaceBilling accurate for paid downgrades", async () => {
      if (postgresUrl === undefined || postgresUrl.length === 0) {
        return;
      }

      await Effect.runPromise(
        Effect.gen(function* () {
          const dbUrl = yield* ownDatabase;
          const sqlLayer = makePostgresSqlLayer(Redacted.make(dbUrl), 1);
          const storeLayer = OperationalStorePostgres.pipe(Layer.provide(sqlLayer));

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const sql = yield* SqlClient;
            const ownerId = "usr_gate_owner";

            const join = (workspaceId: string) =>
              store.upsertMembership({
                email: "owner@example.com",
                mfaEnabled: false,
                name: "Owner",
                role: "owner",
                userId: ownerId,
                workspaceId,
              });
            const setBilling = (
              workspaceId: string,
              tier: "free" | "pro",
              billingEnabled: boolean,
            ) =>
              store.upsertWorkspaceBilling({
                billingEnabled,
                byoXAppConfigured: false,
                stripeCustomerId: null,
                stripeSubscriptionId: null,
                tier,
                workspaceId,
              });
            const addApiKey = (workspaceId: string, secretHash: string) =>
              store.saveApiKey({
                createdAtIso: "2026-12-25T00:00:00.000Z",
                id: `key_${workspaceId}`,
                lastUsedAtIso: null,
                name: "Test key",
                prefix: "peal_sk_syn",
                revoked: false,
                role: "owner",
                scopes: ["workspace:read"],
                secretHash,
                userId: ownerId,
                workspaceId,
              });
            const addSocialToken = (workspaceId: string, index: number) =>
              store.saveEncryptedToken({
                accessTokenCiphertext: "synthetic",
                accountKind: "social",
                accountRefId: `sa_${workspaceId}_${String(index)}`,
                expiresAtMs: null,
                externalAccountId: `ext_${workspaceId}_${String(index)}`,
                handle: "@northstar",
                loginCustomerId: null,
                platform: "bluesky",
                refreshTokenCiphertext: null,
                scopes: "",
                serviceUrl: null,
                workspaceId,
                xAnalyticsOptIn: false,
              });

            // Older Free workspace takes the founder's single Free allowance.
            yield* join("ws_first");
            yield* setBilling("ws_first", "free", true);

            // Newer Pro workspace: getWorkspaceBilling MUST still report freeAllowanceTaken=true
            // for downgrade-to-Free warnings, while hot enforcement queries skip the subquery.
            yield* join("ws_pro");
            yield* setBilling("ws_pro", "pro", true);
            yield* addApiKey("ws_pro", "hash_ws_pro");
            yield* addSocialToken("ws_pro", 1);

            // Self-hosted workspace: billing_enabled = false skips everywhere.
            yield* join("ws_selfhosted");
            yield* setBilling("ws_selfhosted", "free", false);
            yield* addApiKey("ws_selfhosted", "hash_ws_selfhosted");
            yield* addSocialToken("ws_selfhosted", 1);

            // Unbilled workspace (no peal_workspace_billing row).
            yield* join("ws_unbilled");
            yield* addApiKey("ws_unbilled", "hash_ws_unbilled");

            const readMembershipScansQuery = SqlSchema.findOneOption({
              Request: Schema.Void,
              Result: Schema.Struct({ scans: Schema.Finite }),
              execute: () => sql`
                SELECT (seq_scan + idx_scan)::int AS scans
                FROM pg_stat_user_tables
                WHERE relname = 'peal_workspace_memberships'
              `,
            });

            // Measure peal_workspace_memberships scans BEFORE adding a second Free social token
            // so listAccountAllowances only scans the paid ws_pro row here.
            const readMembershipScans = Effect.gen(function* () {
              yield* sql`SELECT pg_stat_force_next_flush()`;
              yield* sql`SELECT pg_stat_clear_snapshot()`;
              const row = yield* readMembershipScansQuery(undefined);

              return Option.isSome(row) ? row.value.scans : 0;
            });

            // Warm past PostgreSQL's 5-call custom-plan threshold so planner range probes on
            // peal_workspace_memberships indexes don't skew execution scan counts.
            const measureScans = <A, E>(effect: Effect.Effect<A, E>) =>
              Effect.gen(function* () {
                for (let warmup = 0; warmup < 6; warmup += 1) {
                  yield* effect;
                }
                const before = yield* readMembershipScans;
                const result = yield* effect;
                const after = yield* readMembershipScans;

                return { delta: after - before, result };
              });

            const proBilling = yield* measureScans(store.getWorkspaceBilling("ws_pro"));
            expect(proBilling.result?.freeAllowanceTaken).toBe(true);

            const selfHostedBilling = yield* measureScans(
              store.getWorkspaceBilling("ws_selfhosted"),
            );
            expect(selfHostedBilling.result?.freeAllowanceTaken).toBe(false);
            expect(selfHostedBilling.delta).toBe(0);

            const proMember = yield* measureScans(
              store.resolveMemberAuthContext(ownerId, "ws_pro"),
            );
            expect(proMember.result?.billing?.freeAllowanceTaken).toBe(false);
            expect(proMember.delta).toBe(1);

            const selfHostedMember = yield* measureScans(
              store.resolveMemberAuthContext(ownerId, "ws_selfhosted"),
            );
            expect(selfHostedMember.result?.billing?.freeAllowanceTaken).toBe(false);
            expect(selfHostedMember.delta).toBe(1);

            const unbilledMember = yield* measureScans(
              store.resolveMemberAuthContext(ownerId, "ws_unbilled"),
            );
            expect(unbilledMember.result?.billing).toBeNull();
            expect(unbilledMember.delta).toBe(1);

            const proApiKey = yield* measureScans(store.resolveApiKeyAuthContext("hash_ws_pro"));
            expect(proApiKey.result?.billing?.freeAllowanceTaken).toBe(false);
            expect(proApiKey.delta).toBe(1);

            const selfHostedApiKey = yield* measureScans(
              store.resolveApiKeyAuthContext("hash_ws_selfhosted"),
            );
            expect(selfHostedApiKey.result?.billing?.freeAllowanceTaken).toBe(false);
            expect(selfHostedApiKey.delta).toBe(1);

            const unbilledApiKey = yield* measureScans(
              store.resolveApiKeyAuthContext("hash_ws_unbilled"),
            );
            expect(unbilledApiKey.result?.billing).toBeNull();
            expect(unbilledApiKey.delta).toBe(1);

            const proAllowances = yield* measureScans(store.listAccountAllowances);
            expect(
              proAllowances.result.find((row) => row.workspaceId === "ws_pro")?.freeAllowanceTaken,
            ).toBe(false);
            expect(proAllowances.delta).toBe(0);

            // Second billed Free workspace must still compute freeAllowanceTaken = true everywhere.
            yield* join("ws_third_free");
            yield* setBilling("ws_third_free", "free", true);
            yield* addApiKey("ws_third_free", "hash_ws_third_free");
            yield* addSocialToken("ws_third_free", 1);

            expect((yield* store.getWorkspaceBilling("ws_third_free"))?.freeAllowanceTaken).toBe(
              true,
            );
            expect(
              (yield* store.resolveMemberAuthContext(ownerId, "ws_third_free"))?.billing
                ?.freeAllowanceTaken,
            ).toBe(true);
            expect(
              (yield* store.resolveApiKeyAuthContext("hash_ws_third_free"))?.billing
                ?.freeAllowanceTaken,
            ).toBe(true);
            const allAllowances = yield* store.listAccountAllowances;
            expect(
              allAllowances.find((row) => row.workspaceId === "ws_third_free")?.freeAllowanceTaken,
            ).toBe(true);
            expect(
              allAllowances.find((row) => row.workspaceId === "ws_pro")?.freeAllowanceTaken,
            ).toBe(false);
          }).pipe(Effect.provide(Layer.merge(sqlLayer, storeLayer)));
        }).pipe(Effect.scoped),
      );
    });
  },
);
