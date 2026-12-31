import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import {
  OPERATIONAL_WORKSPACE_PURGED_TABLE_COUNT,
  WORKSPACE_DATA_TABLES,
} from "../src/db/OperationalStoreDdl.ts";
import {
  PlatformStore,
  PlatformStoreError,
  PlatformStoreMemory,
  makePostgresPlatformStore,
} from "../src/db/PlatformStore.ts";
import { PgSafeInt, PLATFORM_STORE_TABLE_COUNT } from "../src/db/PlatformStoreDdl.ts";
import { pealSchema } from "../src/db/schema.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { eraseWorkspaceCascade, runErasureOnce } from "../src/workers/ErasureWorker.ts";

const makeSqlConnectionError = (message: string) =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({
      cause: new Error(message),
      message,
    }),
  });

const PLATFORM_TABLES = [
  "peal_profiles",
  "peal_connect_sessions",
  "peal_webhook_dlq",
  "peal_idempotency_keys",
  "peal_ad_change_sheets",
  "peal_ad_account_safety",
  "peal_upload_sessions",
  "peal_analytics_snapshots",
  "peal_backfill_jobs",
] as const;

const SqlScalarSchema = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null]);
type SqlScalar = typeof SqlScalarSchema.Type;

const decodeSqlString = (value: SqlScalar | undefined): string =>
  Schema.is(Schema.String)(value) ? value : "";

const decodeSqlNullableString = (value: SqlScalar | undefined): string | null =>
  Schema.is(Schema.String)(value) ? value : null;

const decodeSqlNumber = (value: SqlScalar | undefined): number =>
  Schema.is(Schema.Finite)(value) ? value : 0;

const decodeSqlNullableNumber = (value: SqlScalar | undefined): number | null =>
  Schema.is(Schema.Finite)(value) ? value : null;

const decodeSqlBoolean = (value: SqlScalar | undefined): boolean =>
  Schema.is(Schema.Boolean)(value) ? value : false;

const decodeSqlBigIntString = (value: SqlScalar | undefined): string => {
  if (Schema.is(Schema.Finite)(value)) {
    return String(value);
  }
  if (Schema.is(Schema.String)(value)) {
    return value;
  }
  return "0";
};

const decodeSqlNullableBigIntString = (value: SqlScalar | undefined): string | null => {
  if (value === null || value === undefined) {
    return null;
  }
  return decodeSqlBigIntString(value);
};

const decodeParams = (params: readonly unknown[]): readonly (SqlScalar | undefined)[] =>
  params.map((item) => {
    const maybeScalar = Schema.decodeUnknownOption(SqlScalarSchema)(item);
    return Option.isSome(maybeScalar) ? maybeScalar.value : undefined;
  });

interface FakeSafetyRow {
  readonly ad_account_id: string;
  readonly currency: string;
  readonly daily_budget_cap_minor_units: bigint | string;
  readonly enable_writes: boolean;
  readonly learning_phase_warn_delta_pct: number;
  readonly max_24h_budget_delta_pct: number;
  readonly max_campaigns_created_per_24h: number;
  readonly monthly_spend_ceiling_minor_units: bigint | string;
  readonly status: string;
  readonly workspace_id: string;
}

interface FakeSheetRow {
  readonly ad_account_id: string;
  readonly approved_by: string | null;
  readonly budget_delta_pct: number | null;
  readonly created_at: string;
  readonly currency: string;
  readonly current_value: string;
  readonly field: string;
  readonly id: string;
  readonly kind: string;
  readonly learning_phase_warning: boolean;
  readonly network: string;
  readonly proposed_by: string;
  readonly proposed_by_kind: string;
  readonly proposed_daily_budget_minor_units: bigint | string | null;
  readonly proposed_value: string;
  readonly rationale: string;
  readonly status: string;
  readonly target_ref: string;
  readonly workspace_id: string;
}

interface FakeAdTables {
  safetyRow: FakeSafetyRow | null;
  sheetRow: FakeSheetRow | null;
}

interface FakeSnapshotRow {
  readonly ad_account_id: string | null;
  readonly connection_id: string | null;
  readonly delta_seq: number;
  readonly entity_key: string;
  readonly payload_json: string;
  readonly platform_or_network: string;
  readonly profile_id: string | null;
  readonly scope: string;
  readonly snapshot_date: string;
  readonly synced_at: string;
  readonly workspace_id: string;
}

const seedAllPlatformTables = (
  platform: PlatformStore["Service"],
  { tag, workspaceId }: { readonly tag: string; readonly workspaceId: string },
) =>
  Effect.gen(function* () {
    const profileRes = yield* platform.upsertProfile({
      displayName: `Brand ${tag}`,
      externalId: `ext_${tag}`,
      workspaceId,
    });
    const session = yield* platform.createConnectSession({
      connectUrl: `https://app.peal.example/connect/cs_${tag}`,
      credentialsMode: "managed_oauth",
      headless: false,
      id: `cs_${tag}`,
      platform: "linkedin",
      profileId: profileRes.profile.id,
      redirectUrl: "https://customer.example/cb",
      scopes: ["r_liteprofile"],
      ttlSeconds: 900,
      workspaceId,
    });
    yield* platform.quarantineWebhookDelivery({
      attempts: 3,
      deliveryId: `whd_${tag}`,
      endpointId: `ep_${tag}`,
      endpointUrl: "https://hooks.example.com/peal",
      eventId: `evt_${tag}`,
      eventType: "post.published",
      lastError: "HTTP 500",
      lastStatusCode: 500,
      payloadJson: "{}",
      workspaceId,
    });
    yield* platform.storeIdempotencyResponse({
      key: `idem_${tag}`,
      method: "POST",
      path: "/v1/profiles",
      requestHash: `hash_${tag}`,
      responseJson: '{"ok":true}',
      statusCode: 200,
      workspaceId,
    });
    yield* platform.upsertAdAccountSafety(workspaceId, {
      adAccountId: `ad_${tag}`,
      currency: "COP",
      dailyBudgetCapMinorUnits: 5_000_000_000,
      enableWrites: true,
      learningPhaseWarnDeltaPct: 20,
      max24hBudgetDeltaPct: 50,
      maxCampaignsCreatedPer24h: 10,
      monthlySpendCeilingMinorUnits: 150_000_000_000,
      status: "writesApproved",
    });
    yield* platform.createAdChangeSheet({
      proposedDailyBudgetMinorUnits: 4_500_000_000,
      sheet: {
        adAccountId: `ad_${tag}`,
        approvedBy: null,
        budgetDeltaPct: 10,
        createdAt: "2026-12-20T00:00:00.000Z",
        currency: "COP",
        currentDailyBudgetMinorUnits: null,
        currentValue: "4000000000",
        field: "daily_budget",
        id: `acs_${tag}`,
        kind: "updateBudget",
        learningPhaseWarning: false,
        network: "meta",
        proposedBy: "usr_agent",
        proposedByCredentialId: null,
        proposedByKind: "agent",
        proposedDailyBudgetMinorUnits: null,
        proposedValue: "4500000000",
        rationale: "Synthetic COP budget test",
        status: "pendingApproval",
        targetRef: "cmp_1",
      },
      workspaceId,
    });
    yield* platform.createUploadSession({
      mediaId: `med_${tag}`,
      objectKey: `workspaces/${workspaceId}/med_${tag}.mp4`,
      publicUrl: `https://cdn.peal.example/med_${tag}.mp4`,
      uploadId: `up_${tag}`,
      workspaceId,
    });
    yield* platform.recordAnalyticsSnapshot({
      adAccountId: null,
      connectionId: `conn_${tag}`,
      entityKey: `post_${tag}`,
      payloadJson: '{"likes":10}',
      platformOrNetwork: "linkedin",
      profileId: profileRes.profile.id,
      scope: "organic_post",
      syncedAt: "2026-12-20T00:00:00.000Z",
      workspaceId,
    });
    yield* platform.upsertBackfillJob({
      accountRefId: `conn_${tag}`,
      estimatedReadyInSeconds: 30,
      scope: "organic_post",
      status: "ready",
      workspaceId,
    });

    return { profileId: profileRes.profile.id, sessionId: session.id };
  });

const extractParamIndex = (sqlText: string, clausePattern: RegExp): number | null => {
  const match = clausePattern.exec(sqlText);
  if (match === null || match[1] === undefined) {
    return null;
  }

  return Number(match[1]) - 1;
};

const ALL_WORKSPACE_TABLES = OPERATIONAL_WORKSPACE_PURGED_TABLE_COUNT + PLATFORM_STORE_TABLE_COUNT;

describe("the tables an erasure empties", () => {
  it("are all those that name a workspace", () => {
    const naming = pipe(
      Object.values(pealSchema),
      Array.filter((table) => "workspaceId" in getTableColumns(table)),
      Array.map((table) => getTableName(table)),
    );
    const emptied = new Set<string>([...WORKSPACE_DATA_TABLES, ...PLATFORM_TABLES]);

    expect(naming.length).toBeGreaterThan(20);
    expect(naming.filter((name) => !emptied.has(name))).toEqual([]);
  });
});

describe("DB regressions: complete workspace erasure, BIGINT ad money columns, and analytics SQL filters", () => {
  it.effect(
    "eraseWorkspaceCascade purges every PlatformStoreMemory and OperationalStoreMemory table without touching sibling workspaces",
    () =>
      Effect.gen(function* () {
        const opStore = yield* OperationalStore;
        const platform = yield* PlatformStore;

        const targetWs = "ws_erase_target";
        // Prefix- and delimiter-colliding sibling workspace ID proves no string-prefix bugs
        const siblingWs = "ws_erase_target:keep";

        yield* opStore.upsertMembership({
          email: "target@peal.example",
          mfaEnabled: false,
          name: "Target Owner",
          role: "owner",
          userId: "usr_target",
          workspaceId: targetWs,
        });
        yield* opStore.upsertMembership({
          email: "sibling@peal.example",
          mfaEnabled: false,
          name: "Sibling Owner",
          role: "owner",
          userId: "usr_sibling",
          workspaceId: siblingWs,
        });

        const targetSeed = yield* seedAllPlatformTables(platform, {
          tag: "target",
          workspaceId: targetWs,
        });
        const siblingSeed = yield* seedAllPlatformTables(platform, {
          tag: "sibling",
          workspaceId: siblingWs,
        });

        const summary = yield* eraseWorkspaceCascade({
          actorUserId: "usr_target",
          workspaceId: targetWs,
        });

        expect(summary.purgedTables).toBe(ALL_WORKSPACE_TABLES);

        // OperationalStore rows erased for targetWs, retained for siblingWs
        const targetMembers = yield* opStore.listWorkspaceMembers(targetWs);
        const siblingMembers = yield* opStore.listWorkspaceMembers(siblingWs);
        expect(targetMembers).toEqual([]);
        expect(siblingMembers).toHaveLength(1);

        // All 9 PlatformStore tables MUST be empty for targetWs
        const targetProfile = yield* platform.getProfile(targetWs, targetSeed.profileId);
        const targetSession = yield* platform.getConnectSession(targetWs, targetSeed.sessionId);
        const targetDlq = yield* platform.listWebhookDlq(targetWs);
        const targetIdemp = yield* platform.checkIdempotencyKey({
          key: "idem_target",
          method: "POST",
          path: "/v1/profiles",
          requestHash: "hash_target",
          workspaceId: targetWs,
        });
        const targetSheet = yield* platform.getAdChangeSheet(targetWs, "acs_target");
        const targetSafety = yield* platform.getAdAccountSafety(targetWs, "ad_target");
        const targetUpload = yield* platform.getUploadSession(targetWs, "med_target");
        const targetSnapshots = yield* platform.listAnalyticsSnapshots({
          limit: 50,
          scope: "organic_post",
          workspaceId: targetWs,
        });
        const targetBackfill = yield* platform.getBackfillJob({
          accountRefId: "conn_target",
          scope: "organic_post",
          workspaceId: targetWs,
        });

        expect(Option.isNone(targetProfile)).toBe(true);
        expect(Option.isNone(targetSession)).toBe(true);
        expect(targetDlq).toEqual([]);
        expect(targetIdemp).toEqual({ kind: "fresh" });
        expect(Option.isNone(targetSheet)).toBe(true);
        expect(Option.isNone(targetSafety)).toBe(true);
        expect(Option.isNone(targetUpload)).toBe(true);
        expect(targetSnapshots.items).toEqual([]);
        expect(Option.isNone(targetBackfill)).toBe(true);

        // All 9 PlatformStore tables MUST remain intact for siblingWs
        const siblingProfile = yield* platform.getProfile(siblingWs, siblingSeed.profileId);
        const siblingSession = yield* platform.getConnectSession(siblingWs, siblingSeed.sessionId);
        const siblingDlq = yield* platform.listWebhookDlq(siblingWs);
        const siblingIdemp = yield* platform.checkIdempotencyKey({
          key: "idem_sibling",
          method: "POST",
          path: "/v1/profiles",
          requestHash: "hash_sibling",
          workspaceId: siblingWs,
        });
        const siblingSheet = yield* platform.getAdChangeSheet(siblingWs, "acs_sibling");
        const siblingSafety = yield* platform.getAdAccountSafety(siblingWs, "ad_sibling");
        const siblingUpload = yield* platform.getUploadSession(siblingWs, "med_sibling");
        const siblingSnapshots = yield* platform.listAnalyticsSnapshots({
          limit: 50,
          scope: "organic_post",
          workspaceId: siblingWs,
        });
        const siblingBackfill = yield* platform.getBackfillJob({
          accountRefId: "conn_sibling",
          scope: "organic_post",
          workspaceId: siblingWs,
        });

        expect(Option.isSome(siblingProfile)).toBe(true);
        expect(Option.isSome(siblingSession)).toBe(true);
        expect(siblingDlq).toHaveLength(1);
        expect(siblingIdemp.kind).toBe("replay");
        expect(Option.isSome(siblingSheet)).toBe(true);
        expect(Option.isSome(siblingSafety)).toBe(true);
        expect(Option.isSome(siblingUpload)).toBe(true);
        expect(siblingSnapshots.items).toHaveLength(1);
        expect(Option.isSome(siblingBackfill)).toBe(true);
      }).pipe(Effect.provide([OperationalStoreMemory, PlatformStoreMemory, PostHogServiceMemory])),
  );

  it.effect(
    "OperationalStorePostgres deletes every operational and PlatformStore table in one Postgres transaction and ensures BIGINT ad money DDL",
    () =>
      Effect.gen(function* () {
        const executed: {
          readonly params: readonly (SqlScalar | undefined)[];
          readonly sql: string;
        }[] = [];
        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const record = (query: string, params: readonly unknown[] = []) => {
          executed.push({ params: decodeParams(params), sql: query.replace(/\s+/gu, " ").trim() });
          return Effect.succeed([]);
        };
        const connection: Connection = {
          execute: (query, params) => record(query, params),
          executeRaw: (query, params) => record(query, params),
          executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
          executeUnprepared: (query, params) => record(query, params),
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };
        const sqlLayer = Layer.effect(
          SqlClient.SqlClient,
          SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer)),
        );

        const storeLayer = OperationalStorePostgres.pipe(Layer.provide(sqlLayer));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;

          // Verify DDL created BIGINT ad money columns and idempotent ALTER TABLE migrations
          const createSafety = executed.find((query) =>
            query.sql.includes("CREATE TABLE IF NOT EXISTS peal_ad_account_safety"),
          );
          expect(createSafety?.sql).toContain("daily_budget_cap_minor_units BIGINT NOT NULL");
          expect(createSafety?.sql).toContain("monthly_spend_ceiling_minor_units BIGINT NOT NULL");

          const alterSafety = executed.find(
            (query) =>
              query.sql.includes("ALTER TABLE peal_ad_account_safety") &&
              query.sql.includes("TYPE BIGINT"),
          );
          expect(alterSafety?.sql).toContain(
            "ALTER COLUMN daily_budget_cap_minor_units TYPE BIGINT",
          );
          expect(alterSafety?.sql).toContain(
            "ALTER COLUMN monthly_spend_ceiling_minor_units TYPE BIGINT",
          );

          const createSheets = executed.find((query) =>
            query.sql.includes("CREATE TABLE IF NOT EXISTS peal_ad_change_sheets"),
          );
          expect(createSheets?.sql).toContain("proposed_daily_budget_minor_units BIGINT");

          const alterSheets = executed.find(
            (query) =>
              query.sql.includes("ALTER TABLE peal_ad_change_sheets") &&
              query.sql.includes("TYPE BIGINT"),
          );
          expect(alterSheets?.sql).toContain(
            "ALTER COLUMN proposed_daily_budget_minor_units TYPE BIGINT",
          );

          // Now run deleteWorkspaceData and verify all its DELETEs run inside a single BEGIN..COMMIT
          const startIdx = executed.length;
          const result = yield* store.deleteWorkspaceData("ws_pg_erasure_1");
          expect(result.purgedTables).toBe(ALL_WORKSPACE_TABLES);

          const txSlice = executed.slice(startIdx);
          const beginIdx = txSlice.findIndex((query) => query.sql.toUpperCase() === "BEGIN");
          const commitIdx = txSlice.findIndex((query) => query.sql.toUpperCase() === "COMMIT");
          expect(beginIdx).toBeGreaterThanOrEqual(0);
          expect(commitIdx).toBeGreaterThan(beginIdx);

          const inTxDeletes = txSlice
            .slice(beginIdx + 1, commitIdx)
            .filter((query) => query.sql.startsWith("DELETE FROM "));
          expect(inTxDeletes).toHaveLength(result.purgedTables);
          const emptied = inTxDeletes.map((query) => query.sql.split(" ")[2] ?? "");
          expect(emptied.toSorted()).toEqual(
            [...WORKSPACE_DATA_TABLES, ...PLATFORM_TABLES].toSorted(),
          );
          expect(
            inTxDeletes.some((query) =>
              query.sql.startsWith("DELETE FROM peal_analytics_opt_outs WHERE subject_id ="),
            ),
          ).toBe(true);

          for (const table of PLATFORM_TABLES) {
            const match = inTxDeletes.find((query) =>
              query.sql.startsWith(`DELETE FROM ${table} WHERE workspace_id =`),
            );
            expect(match).toBeDefined();
            expect(match?.params).toEqual(["ws_pg_erasure_1"]);
          }
        }).pipe(Effect.provide(storeLayer));
      }),
  );

  it.effect(
    "makePostgresPlatformStore decodes pg BIGINT strings > 2^31-1 for ad safety and change sheets and rejects unsafe integers",
    () =>
      Effect.gen(function* () {
        const fakeDb: FakeAdTables = {
          safetyRow: null,
          sheetRow: null,
        };

        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const execute = (
          query: string,
          rawParams: readonly unknown[] = [],
        ): Effect.Effect<readonly (FakeSafetyRow | FakeSheetRow)[], SqlError.SqlError> => {
          const normalized = query.replace(/\s+/gu, " ").trim();
          const params = decodeParams(rawParams);

          if (normalized.startsWith("INSERT INTO peal_ad_account_safety")) {
            // Simulate pg returning BIGINT columns as decimal strings!
            fakeDb.safetyRow = {
              ad_account_id: decodeSqlString(params[1]),
              currency: decodeSqlString(params[2]),
              daily_budget_cap_minor_units: decodeSqlBigIntString(params[5]),
              enable_writes: decodeSqlBoolean(params[3]),
              learning_phase_warn_delta_pct: decodeSqlNumber(params[7]),
              max_24h_budget_delta_pct: decodeSqlNumber(params[8]),
              max_campaigns_created_per_24h: decodeSqlNumber(params[9]),
              monthly_spend_ceiling_minor_units: decodeSqlBigIntString(params[6]),
              status: decodeSqlString(params[4]),
              workspace_id: decodeSqlString(params[0]),
            };
            return Effect.succeed([]);
          }

          if (normalized.includes("FROM peal_ad_account_safety")) {
            return Effect.succeed(fakeDb.safetyRow !== null ? [fakeDb.safetyRow] : []);
          }

          if (normalized.startsWith("INSERT INTO peal_ad_change_sheets")) {
            fakeDb.sheetRow = {
              ad_account_id: decodeSqlString(params[2]),
              approved_by: decodeSqlNullableString(params[16]),
              budget_delta_pct: decodeSqlNullableNumber(params[11]),
              created_at: decodeSqlString(params[18]),
              currency: decodeSqlString(params[9]),
              current_value: decodeSqlString(params[7]),
              field: decodeSqlString(params[6]),
              id: decodeSqlString(params[0]),
              kind: decodeSqlString(params[4]),
              learning_phase_warning: decodeSqlBoolean(params[12]),
              network: decodeSqlString(params[3]),
              proposed_by: decodeSqlString(params[14]),
              proposed_by_kind: decodeSqlString(params[15]),
              proposed_daily_budget_minor_units: decodeSqlNullableBigIntString(params[10]),
              proposed_value: decodeSqlString(params[8]),
              rationale: decodeSqlString(params[13]),
              status: decodeSqlString(params[17]),
              target_ref: decodeSqlString(params[5]),
              workspace_id: decodeSqlString(params[1]),
            };
            return Effect.succeed([]);
          }

          if (normalized.startsWith("UPDATE peal_ad_change_sheets SET status = 'approved'")) {
            if (fakeDb.sheetRow !== null) {
              fakeDb.sheetRow = {
                ...fakeDb.sheetRow,
                approved_by: decodeSqlNullableString(params[0]),
                status: "approved",
              };
              return Effect.succeed([fakeDb.sheetRow]);
            }
            return Effect.succeed([]);
          }

          if (normalized.includes("FROM peal_ad_change_sheets")) {
            return Effect.succeed(fakeDb.sheetRow !== null ? [fakeDb.sheetRow] : []);
          }

          return Effect.succeed([]);
        };

        const connection: Connection = {
          execute,
          executeRaw: execute,
          executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
          executeUnprepared: execute,
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };

        const sqlClient = yield* SqlClient.make({
          acquirer: Effect.succeed(connection),
          compiler: PgClient.makeCompiler(),
          driver: "pg",
          spanAttributes: [],
        }).pipe(Effect.provide(Reactivity.layer));

        const store = yield* makePostgresPlatformStore(sqlClient);

        // Low-value currency (COP/IDR) budgets exceeding 32-bit INT4 max (2,147,483,647)
        const dailyCap = 5_000_000_000;
        const monthlyCeiling = 150_000_000_000;
        const proposedDaily = 4_500_000_000;

        yield* store.upsertAdAccountSafety("ws_idr", {
          adAccountId: "ad_idr_1",
          currency: "IDR",
          dailyBudgetCapMinorUnits: dailyCap,
          enableWrites: true,
          learningPhaseWarnDeltaPct: 20,
          max24hBudgetDeltaPct: 50,
          maxCampaignsCreatedPer24h: 10,
          monthlySpendCeilingMinorUnits: monthlyCeiling,
          status: "writesApproved",
        });

        const fetchedSafety = yield* store.getAdAccountSafety("ws_idr", "ad_idr_1");
        expect(Option.isSome(fetchedSafety)).toBe(true);
        if (Option.isSome(fetchedSafety)) {
          expect(fetchedSafety.value.dailyBudgetCapMinorUnits).toBe(dailyCap);
          expect(fetchedSafety.value.monthlySpendCeilingMinorUnits).toBe(monthlyCeiling);
        }

        yield* store.createAdChangeSheet({
          proposedDailyBudgetMinorUnits: proposedDaily,
          sheet: {
            adAccountId: "ad_idr_1",
            approvedBy: null,
            budgetDeltaPct: 12.5,
            createdAt: "2026-12-20T00:00:00.000Z",
            currency: "IDR",
            currentDailyBudgetMinorUnits: null,
            currentValue: "4000000000",
            field: "daily_budget",
            id: "acs_idr_1",
            kind: "updateBudget",
            learningPhaseWarning: false,
            network: "meta",
            proposedBy: "usr_agent",
            proposedByCredentialId: null,
            proposedByKind: "agent",
            proposedDailyBudgetMinorUnits: null,
            proposedValue: "4500000000",
            rationale: "IDR scale test",
            status: "pendingApproval",
            targetRef: "cmp_idr",
          },
          workspaceId: "ws_idr",
        });

        const fetchedSheet = yield* store.getAdChangeSheet("ws_idr", "acs_idr_1");
        expect(Option.isSome(fetchedSheet)).toBe(true);

        // Spend ceiling check uses decoded 64-bit numbers cleanly
        const exceeded = yield* store.approveAdChangeSheet({
          approvedBy: "usr_owner",
          changeSheetId: "acs_idr_1",
          currentMonthSpendMinorUnits: monthlyCeiling - 1,
          workspaceId: "ws_idr",
        });
        expect(exceeded.kind).toBe("spend_ceiling_exceeded");

        const approved = yield* store.approveAdChangeSheet({
          approvedBy: "usr_owner",
          changeSheetId: "acs_idr_1",
          currentMonthSpendMinorUnits: 0,
          workspaceId: "ws_idr",
        });
        expect(approved.kind).toBe("approved");

        // Unsafe integer (> Number.MAX_SAFE_INTEGER) returned by Postgres fails decoding cleanly
        if (fakeDb.safetyRow !== null) {
          fakeDb.safetyRow = {
            ...fakeDb.safetyRow,
            monthly_spend_ceiling_minor_units: "9007199254740992",
          };
        }
        const unsafeExit = yield* Effect.exit(store.getAdAccountSafety("ws_idr", "ad_idr_1"));
        expect(Exit.isFailure(unsafeExit)).toBe(true);

        // Simulate @effect/sql-pg returning JS bigint values for BIGINT (int8) columns
        if (fakeDb.safetyRow !== null && fakeDb.sheetRow !== null) {
          fakeDb.safetyRow = {
            ...fakeDb.safetyRow,
            daily_budget_cap_minor_units: 5_000_000_000n,
            monthly_spend_ceiling_minor_units: 150_000_000_000n,
          };
          fakeDb.sheetRow = {
            ...fakeDb.sheetRow,
            approved_by: null,
            proposed_daily_budget_minor_units: 4_500_000_000n,
            status: "pendingApproval",
          };
        }

        const bigintSafety = yield* store.getAdAccountSafety("ws_idr", "ad_idr_1");
        expect(Option.isSome(bigintSafety)).toBe(true);
        if (Option.isSome(bigintSafety)) {
          expect(bigintSafety.value.dailyBudgetCapMinorUnits).toBe(5_000_000_000);
          expect(bigintSafety.value.monthlySpendCeilingMinorUnits).toBe(150_000_000_000);
        }

        const bigintApproved = yield* store.approveAdChangeSheet({
          approvedBy: "usr_owner",
          changeSheetId: "acs_idr_1",
          currentMonthSpendMinorUnits: 0,
          workspaceId: "ws_idr",
        });
        expect(bigintApproved.kind).toBe("approved");

        // Unsafe JS bigint (> Number.MAX_SAFE_INTEGER or < Number.MIN_SAFE_INTEGER) fails decoding cleanly
        if (fakeDb.safetyRow !== null) {
          fakeDb.safetyRow = {
            ...fakeDb.safetyRow,
            monthly_spend_ceiling_minor_units: BigInt(Number.MAX_SAFE_INTEGER) + 1n,
          };
        }
        const unsafeBigIntExit = yield* Effect.exit(store.getAdAccountSafety("ws_idr", "ad_idr_1"));
        expect(Exit.isFailure(unsafeBigIntExit)).toBe(true);
      }),
  );

  it.effect(
    "PgSafeInt decodes JS bigint safe integers and rejects values outside JS safe integer bounds",
    () =>
      Effect.gen(function* () {
        const decode = Schema.decodeUnknownEffect(PgSafeInt);

        const decodedPositive = yield* decode(5_000_000_000n);
        const decodedNegative = yield* decode(-5_000_000_000n);
        const decodedMax = yield* decode(BigInt(Number.MAX_SAFE_INTEGER));
        const decodedMin = yield* decode(BigInt(Number.MIN_SAFE_INTEGER));
        const decodedString = yield* decode("5000000000");
        const decodedNumber = yield* decode(10_000);

        expect(decodedPositive).toBe(5_000_000_000);
        expect(decodedNegative).toBe(-5_000_000_000);
        expect(decodedMax).toBe(Number.MAX_SAFE_INTEGER);
        expect(decodedMin).toBe(Number.MIN_SAFE_INTEGER);
        expect(decodedString).toBe(5_000_000_000);
        expect(decodedNumber).toBe(10_000);

        const aboveMax = yield* Effect.exit(decode(BigInt(Number.MAX_SAFE_INTEGER) + 1n));
        const belowMin = yield* Effect.exit(decode(BigInt(Number.MIN_SAFE_INTEGER) - 1n));

        expect(Exit.isFailure(aboveMax)).toBe(true);
        expect(Exit.isFailure(belowMin)).toBe(true);
      }),
  );

  it.effect(
    "makePostgresPlatformStore filters analytics snapshots & deltas in SQL BEFORE LIMIT so matches beyond limit*3 paginate identically to Memory",
    () =>
      Effect.gen(function* () {
        const tableRows: FakeSnapshotRow[] = [];
        let nextSeq = 0;
        const selectQueries: {
          readonly params: readonly (SqlScalar | undefined)[];
          readonly sql: string;
        }[] = [];

        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const execute = (
          query: string,
          rawParams: readonly unknown[] = [],
        ): Effect.Effect<readonly FakeSnapshotRow[], SqlError.SqlError> => {
          const normalized = query.replace(/\s+/gu, " ").trim();
          const params = decodeParams(rawParams);

          if (normalized.startsWith("INSERT INTO peal_analytics_snapshots")) {
            const workspaceId = decodeSqlString(params[0]);
            const rawBatch = Schema.decodeSync(
              Schema.fromJsonString(
                Schema.Array(
                  Schema.Struct({
                    ad_account_id: Schema.NullOr(Schema.String),
                    connection_id: Schema.NullOr(Schema.String),
                    entity_key: Schema.String,
                    payload_json: Schema.String,
                    platform_or_network: Schema.String,
                    profile_id: Schema.NullOr(Schema.String),
                    scope: Schema.String,
                    snapshot_date: Schema.String,
                    synced_at: Schema.String,
                  }),
                ),
              ),
            )(decodeSqlString(params[1]));
            const inserted: FakeSnapshotRow[] = [];
            for (const item of rawBatch) {
              nextSeq += 1;
              const row: FakeSnapshotRow = {
                ad_account_id: item.ad_account_id,
                connection_id: item.connection_id,
                delta_seq: nextSeq,
                entity_key: item.entity_key,
                payload_json: item.payload_json,
                platform_or_network: item.platform_or_network,
                profile_id: item.profile_id,
                scope: item.scope,
                snapshot_date: item.snapshot_date,
                synced_at: item.synced_at,
                workspace_id: workspaceId,
              };
              tableRows.push(row);
              inserted.push(row);
            }
            return Effect.succeed(inserted);
          }

          if (normalized.includes("FROM peal_analytics_snapshots")) {
            selectQueries.push({ params, sql: normalized });

            const wsIdx = extractParamIndex(normalized, /workspace_id = \$(\d+)/u);
            const scopeIdx = extractParamIndex(normalized, /scope = \$(\d+)/u);
            const seqIdx = extractParamIndex(normalized, /delta_seq > \$(\d+)/u);
            const profileIdx = extractParamIndex(normalized, /profile_id = \$(\d+)/u);
            const connIdx = extractParamIndex(normalized, /connection_id = \$(\d+)/u);
            const adAcctIdx = extractParamIndex(normalized, /ad_account_id = \$(\d+)/u);
            const platIdx = extractParamIndex(normalized, /platform_or_network = \$(\d+)/u);
            const limitIdx = extractParamIndex(normalized, /LIMIT \$(\d+)/u);
            const excludePaid = normalized.includes("scope <> 'paid_ad'");

            const filtered = tableRows
              .filter((row) => {
                if (wsIdx !== null && row.workspace_id !== params[wsIdx]) {
                  return false;
                }
                if (scopeIdx !== null && row.scope !== params[scopeIdx]) {
                  return false;
                }
                if (excludePaid && row.scope === "paid_ad") {
                  return false;
                }
                if (seqIdx !== null && !(row.delta_seq > Number(params[seqIdx]))) {
                  return false;
                }
                if (profileIdx !== null && row.profile_id !== params[profileIdx]) {
                  return false;
                }
                if (connIdx !== null && row.connection_id !== params[connIdx]) {
                  return false;
                }
                if (adAcctIdx !== null && row.ad_account_id !== params[adAcctIdx]) {
                  return false;
                }
                if (platIdx !== null && row.platform_or_network !== params[platIdx]) {
                  return false;
                }
                return true;
              })
              .toSorted((left, right) => left.delta_seq - right.delta_seq);

            const limit = limitIdx !== null ? Number(params[limitIdx]) : filtered.length;
            return Effect.succeed(filtered.slice(0, limit));
          }

          return Effect.succeed([]);
        };

        const connection: Connection = {
          execute,
          executeRaw: execute,
          executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
          executeUnprepared: execute,
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };

        const sqlClient = yield* SqlClient.make({
          acquirer: Effect.succeed(connection),
          compiler: PgClient.makeCompiler(),
          driver: "pg",
          spanAttributes: [],
        }).pipe(Effect.provide(Reactivity.layer));

        const pgStore = yield* makePostgresPlatformStore(sqlClient);
        const memStore = yield* PlatformStore;

        const workspace = "ws_analytics_sql_filter";
        const seedBoth = (
          input: Parameters<PlatformStore["Service"]["recordAnalyticsSnapshot"]>[0],
        ) =>
          Effect.all(
            [pgStore.recordAnalyticsSnapshot(input), memStore.recordAnalyticsSnapshot(input)],
            {
              concurrency: 1,
            },
          );

        // Insert 20 noise rows (well beyond limit*3 = 6 for limit=2!) before target matches
        for (let index = 1; index <= 20; index += 1) {
          yield* seedBoth({
            adAccountId: null,
            connectionId: "conn_noise",
            entityKey: `noise_post_${String(index)}`,
            payloadJson: "{}",
            platformOrNetwork: "x",
            profileId: "prf_noise",
            scope: "organic_post",
            syncedAt: "2026-12-20T00:00:00.000Z",
            workspaceId: workspace,
          });
        }

        // Insert 3 matching organic_post rows at seq 21, 22, 23
        for (let index = 1; index <= 3; index += 1) {
          yield* seedBoth({
            adAccountId: null,
            connectionId: "conn_target",
            entityKey: `target_post_${String(index)}`,
            payloadJson: "{}",
            platformOrNetwork: "instagram",
            profileId: "prf_target",
            scope: "organic_post",
            syncedAt: "2026-12-20T00:01:00.000Z",
            workspaceId: workspace,
          });
        }

        // Insert 10 noise paid_ad rows then 2 target paid_ad rows at seq 34, 35
        for (let index = 1; index <= 10; index += 1) {
          yield* seedBoth({
            adAccountId: "ad_noise",
            connectionId: null,
            entityKey: `noise_ad_${String(index)}`,
            payloadJson: "{}",
            platformOrNetwork: "google",
            profileId: "prf_noise",
            scope: "paid_ad",
            syncedAt: "2026-12-20T00:02:00.000Z",
            workspaceId: workspace,
          });
        }
        for (let index = 1; index <= 2; index += 1) {
          yield* seedBoth({
            adAccountId: "ad_target",
            connectionId: null,
            entityKey: `target_ad_${String(index)}`,
            payloadJson: "{}",
            platformOrNetwork: "meta",
            profileId: "prf_target",
            scope: "paid_ad",
            syncedAt: "2026-12-20T00:03:00.000Z",
            workspaceId: workspace,
          });
        }

        // 1. listAnalyticsSnapshots with limit=2 across rows well beyond limit*3
        const pgPage1 = yield* pgStore.listAnalyticsSnapshots({
          connectionId: "conn_target",
          limit: 2,
          platformOrNetwork: "instagram",
          profileId: "prf_target",
          scope: "organic_post",
          workspaceId: workspace,
        });
        const memPage1 = yield* memStore.listAnalyticsSnapshots({
          connectionId: "conn_target",
          limit: 2,
          platformOrNetwork: "instagram",
          profileId: "prf_target",
          scope: "organic_post",
          workspaceId: workspace,
        });
        expect(pgPage1).toEqual(memPage1);
        expect(pgPage1.items.map((row) => row.entityKey)).toEqual([
          "target_post_1",
          "target_post_2",
        ]);
        expect(pgPage1.nextCursor).toBe("22");

        // Verify SQL pushed filters before LIMIT (limit + 1 = 3)
        const listQuery1 = selectQueries.at(-1);
        expect(listQuery1?.sql).toContain("profile_id =");
        expect(listQuery1?.sql).toContain("connection_id =");
        expect(listQuery1?.sql).toContain("platform_or_network =");
        expect(listQuery1?.params.at(-1)).toBe(3);

        const pgPage2 = yield* pgStore.listAnalyticsSnapshots({
          connectionId: "conn_target",
          cursor: Number(pgPage1.nextCursor),
          limit: 2,
          platformOrNetwork: "instagram",
          profileId: "prf_target",
          scope: "organic_post",
          workspaceId: workspace,
        });
        const memPage2 = yield* memStore.listAnalyticsSnapshots({
          connectionId: "conn_target",
          cursor: Number(memPage1.nextCursor),
          limit: 2,
          platformOrNetwork: "instagram",
          profileId: "prf_target",
          scope: "organic_post",
          workspaceId: workspace,
        });
        expect(pgPage2).toEqual(memPage2);
        expect(pgPage2.items.map((row) => row.entityKey)).toEqual(["target_post_3"]);
        expect(pgPage2.nextCursor).toBeNull();

        // 2. readAnalyticsDelta with limit=2 and connectionId/profileId filter beyond limit*3
        const pgDelta1 = yield* pgStore.readAnalyticsDelta({
          connectionId: "conn_target",
          includePaidAds: false,
          limit: 2,
          profileId: "prf_target",
          sinceSeq: 0,
          workspaceId: workspace,
        });
        const memDelta1 = yield* memStore.readAnalyticsDelta({
          connectionId: "conn_target",
          includePaidAds: false,
          limit: 2,
          profileId: "prf_target",
          sinceSeq: 0,
          workspaceId: workspace,
        });
        expect(pgDelta1).toEqual(memDelta1);
        expect(pgDelta1.items.map((row) => row.entityKey)).toEqual([
          "target_post_1",
          "target_post_2",
        ]);
        expect(pgDelta1.hasMore).toBe(true);
        expect(pgDelta1.nextSeq).toBe(22);

        const pgDelta2 = yield* pgStore.readAnalyticsDelta({
          connectionId: "conn_target",
          includePaidAds: false,
          limit: 2,
          profileId: "prf_target",
          sinceSeq: pgDelta1.nextSeq,
          workspaceId: workspace,
        });
        const memDelta2 = yield* memStore.readAnalyticsDelta({
          connectionId: "conn_target",
          includePaidAds: false,
          limit: 2,
          profileId: "prf_target",
          sinceSeq: memDelta1.nextSeq,
          workspaceId: workspace,
        });
        expect(pgDelta2).toEqual(memDelta2);
        expect(pgDelta2.items.map((row) => row.entityKey)).toEqual(["target_post_3"]);
        expect(pgDelta2.hasMore).toBe(false);
        expect(pgDelta2.nextSeq).toBe(23);

        // 3. readAnalyticsDelta filtering by adAccountId across 33 preceding rows
        const pgPaidDelta = yield* pgStore.readAnalyticsDelta({
          adAccountId: "ad_target",
          includePaidAds: true,
          limit: 1,
          sinceSeq: 0,
          workspaceId: workspace,
        });
        const memPaidDelta = yield* memStore.readAnalyticsDelta({
          adAccountId: "ad_target",
          includePaidAds: true,
          limit: 1,
          sinceSeq: 0,
          workspaceId: workspace,
        });
        expect(pgPaidDelta).toEqual(memPaidDelta);
        expect(pgPaidDelta.items.map((row) => row.entityKey)).toEqual(["target_ad_1"]);
        expect(pgPaidDelta.hasMore).toBe(true);
        expect(pgPaidDelta.nextSeq).toBe(34);
      }).pipe(Effect.provide(PlatformStoreMemory)),
  );

  it.effect(
    "ErasureWorker skips redundant PlatformStore delete when OperationalStore already purged every table, and retries cleanly on PlatformStore failure",
    () =>
      Effect.gen(function* () {
        // 1. When OperationalStore.deleteWorkspaceData already counts the tables of both (Postgres),
        //    PlatformStore.deleteWorkspaceData must NOT be called again.
        let platformDeleteCalls = 0;
        const baseOp = yield* OperationalStore;
        const basePlatform = yield* PlatformStore;
        const opAllLayer = Layer.succeed(OperationalStore, {
          ...baseOp,
          deleteWorkspaceData: () => Effect.succeed({ purgedTables: ALL_WORKSPACE_TABLES }),
        });
        const spyPlatformLayer = Layer.succeed(PlatformStore, {
          ...basePlatform,
          deleteWorkspaceData: (wsId) => {
            platformDeleteCalls += 1;
            return basePlatform.deleteWorkspaceData(wsId);
          },
        });
        const skippedResult = yield* eraseWorkspaceCascade({
          actorUserId: "usr_1",
          workspaceId: "ws_pg_already_all",
        }).pipe(Effect.provide([opAllLayer, spyPlatformLayer, PostHogServiceMemory]));
        expect(skippedResult.purgedTables).toBe(ALL_WORKSPACE_TABLES);
        expect(platformDeleteCalls).toBe(0);

        // 2. When PlatformStore.deleteWorkspaceData fails in direct eraseWorkspaceCascade (no leaseFence),
        //    the failure propagates and NO continuation job is enqueued.
        const failingPlatformLayer = Layer.succeed(PlatformStore, {
          ...basePlatform,
          deleteWorkspaceData: () =>
            Effect.fail(new PlatformStoreError({ reason: "Simulated platform store failure" })),
        });
        const directFailExit = yield* Effect.exit(
          eraseWorkspaceCascade({
            actorUserId: "usr_direct",
            workspaceId: "ws_fail_direct",
          }).pipe(
            Effect.provide([
              Layer.succeed(OperationalStore, baseOp),
              failingPlatformLayer,
              PostHogServiceMemory,
            ]),
          ),
        );
        expect(Exit.isFailure(directFailExit)).toBe(true);
        const strayJob = yield* baseOp.getJob("erase:ws_fail_direct");
        expect(strayJob).toBeNull();

        // 3. When PlatformStore.deleteWorkspaceData fails under leased runErasureOnce,
        //    the durable continuation job stays, with actorUserId preserved.
        const retryCheck = yield* Effect.gen(function* () {
          const op = yield* OperationalStore;
          yield* op.enqueueJob({
            fingerprint: null,
            id: "job_erase_platform_fail",
            kind: "erasure",
            maxAttempts: 3,
            payloadJson: JSON.stringify({
              actorUserId: "usr_leased_actor",
              workspaceId: "ws_fail_leased",
            }),
            runAtMs: 0,
            targetRef: "ws_fail_leased",
            workspaceId: "ws_fail_leased",
          });

          const summary = yield* runErasureOnce(5);
          const retryJob = yield* op.getJob("job_erase_platform_fail:c1");

          return { retryJob, summary };
        }).pipe(
          Effect.provide([OperationalStoreMemory, failingPlatformLayer, PostHogServiceMemory]),
        );

        expect(retryCheck.summary.failedErasures).toBe(1);
        expect(retryCheck.retryJob?.status).toBe("pending");
        expect(retryCheck.retryJob?.payloadJson).toContain('"actorUserId":"usr_leased_actor"');
      }).pipe(Effect.provide([OperationalStoreMemory, PlatformStoreMemory])),
  );
});
