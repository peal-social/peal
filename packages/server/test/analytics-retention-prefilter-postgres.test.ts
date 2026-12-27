import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  PealApi,
  PostMetricKey,
  PostMetricSnapshot,
  RecordOrganicPostMetrics,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  ANALYTICS_RETENTION_DAYS,
  SHORT_ANALYTICS_RETENTION_DAYS,
} from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { listPostgresAgedPostMetricKeys } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { pruneDomainOrganicMetricsOnce } from "../src/workers/DomainAnalyticsRetention.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { readUntil } from "./support/domain-rows.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const systemHeaders = Effect.flatMap(AuthService, (auth) =>
  auth.internalSystemHeaders("analytics-prefilter-test"),
);

const connectAccount = (input: {
  readonly accountId: SocialAccountId;
  readonly headers: Headers.Headers;
  readonly platform: SocialPlatform;
  readonly workspaceId: WorkspaceId;
  readonly xAnalyticsOptIn?: boolean;
}) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: `Synthetic ${input.platform}`,
        externalAccountId: `ext_${input.accountId}`,
        handle: `@${input.accountId}`,
        loginKind: null,
        platform: input.platform,
        socialAccountId: input.accountId,
        tokenExpiresAt: null,
        vaultRef: `vault/${input.workspaceId}/${input.accountId}`,
        workspaceId: input.workspaceId,
      }),
      { consistency: "strong", headers: input.headers },
    );
    if (input.xAnalyticsOptIn === true) {
      yield* peal.SetXAnalyticsOptIn(
        new SetXAnalyticsOptIn({
          enabled: true,
          socialAccountId: input.accountId,
          workspaceId: input.workspaceId,
        }),
        { consistency: "strong", headers: input.headers },
      );
    }
    yield* vault.storeSocialCredential({
      accountRefId: input.accountId,
      credentials: {
        accessToken: Redacted.make("synthetic_token"),
        externalAccountId: `ext_${input.accountId}`,
        handle: `@${input.accountId}`,
      },
      expiresAtMs: null,
      platform: input.platform,
      refreshToken: null,
      scopes: "read",
      workspaceId: input.workspaceId,
      xAnalyticsOptIn: input.xAnalyticsOptIn ?? false,
    });
  });

const recordMetric = (input: {
  readonly accountId: SocialAccountId;
  readonly externalPostId: string;
  readonly headers: Headers.Headers;
  readonly platform: SocialPlatform;
  readonly syncedAtMs: number;
  readonly views: number;
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.flatMap(PealApi.Client, (peal) =>
    peal.RecordOrganicPostMetrics(
      new RecordOrganicPostMetrics({
        clicks: 0,
        comments: 0,
        externalPostId: input.externalPostId,
        impressions: input.views * 2,
        likes: input.views,
        metricKey: PostMetricKey.make(`${input.accountId}:${input.externalPostId}`),
        platform: input.platform,
        postId: null,
        publishedAt: DateTime.makeUnsafe(input.syncedAtMs),
        saves: 0,
        shares: 0,
        socialAccountId: input.accountId,
        source: "native",
        syncedAt: DateTime.makeUnsafe(input.syncedAtMs),
        views: input.views,
        workspaceId: input.workspaceId,
      }),
      { consistency: "strong", headers: input.headers },
    ),
  );

const waitForListedKeys = (
  workspaceId: WorkspaceId,
  headers: Headers.Headers,
  expectedCount: number,
) =>
  Effect.flatMap(PealApi.Client, (peal) =>
    readUntil(
      Effect.map(peal.WorkspaceAnalytics.get(workspaceId, { headers }), (view) =>
        Object.keys(view?.organicPosts ?? {}).toSorted(),
      ),
      (keys) => keys.length === expectedCount,
    ),
  );

const listRewriteObjects = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ key: Schema.String, object: Schema.String }),
    execute: () => sql`
      SELECT object, key
      FROM alchemy_domain_objects
      WHERE starts_with(key, 'rw:')
      ORDER BY object, key
    `,
  })(undefined);

  return rows;
});

const countEventRows = (metricKey: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const found = yield* SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ count: Schema.Int }),
      execute: () => sql`
        SELECT count(*)::int AS count
        FROM alchemy_domain_objects
        WHERE object = ${`Peal.PostMetricSnapshotAggregate/${metricKey}`}
          AND key >= 'event:' AND key < 'event;'
      `,
    })(undefined);

    return found.count;
  });

const makeSpySnapshotsLayer = (
  rewrittenTargets: string[],
  failRewriteKeys: ReadonlySet<string> = new Set(),
) =>
  Layer.effect(
    PostMetricSnapshot,
    Effect.map(PostMetricSnapshot, (inner) => ({
      ...inner,
      rewrite: (target, rewrite, options) => {
        if (rewrite._tag === "PruneExpiredOrganicPostMetrics") {
          const id = Schema.is(Schema.String)(target) ? target : target.id;
          rewrittenTargets.push(id);
          if (failRewriteKeys.has(id)) {
            return Effect.die("simulated prune rewrite failure");
          }
        }

        return inner.rewrite(target, rewrite, options);
      },
    })),
  );

const makeUnitTestHarness = (
  fakeSql: SqlClient.SqlClient,
  failRewriteKeys: ReadonlySet<string> = new Set(),
) => {
  const runtime = makePealRuntimeInMemory({ manual: true });
  const baseInfra = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
    }),
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    AuthServiceMemory,
  );
  const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
  const infra = Layer.mergeAll(baseInfra, vaultLayer);
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));
  const runtimeLayer = runtime.layer.pipe(Layer.provide(externals));
  const rewrittenTargets: string[] = [];
  const spySnapshots = makeSpySnapshotsLayer(rewrittenTargets, failRewriteKeys).pipe(
    Layer.provide(runtimeLayer),
  );
  const layer = Layer.mergeAll(
    infra,
    externals,
    runtimeLayer,
    spySnapshots,
    Layer.succeed(SqlClient.SqlClient, fakeSql),
  );

  return { drain: runtime.control.drain, layer, rewrittenTargets };
};

describe("DomainAnalyticsRetention SQL pre-filter unit guarantees", () => {
  it.effect(
    "returns empty set for empty candidates without querying SQL, and falls back to per-post trim if the Postgres pre-filter query fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let sqlCalls = 0;
          const failSqlError = () =>
            new SqlError.SqlError({
              reason: new SqlError.ConnectionError({
                cause: new Error("simulated prefilter outage"),
                message: "simulated prefilter outage",
              }),
            });

          const failingConnection: Connection = {
            execute: () => {
              sqlCalls += 1;

              return Effect.fail(failSqlError());
            },
            executeRaw: () => {
              sqlCalls += 1;

              return Effect.fail(failSqlError());
            },
            executeStream: () => Stream.empty,
            executeUnprepared: () => {
              sqlCalls += 1;

              return Effect.fail(failSqlError());
            },
            executeValues: () => Effect.fail(failSqlError()),
            executeValuesUnprepared: () => Effect.fail(failSqlError()),
          };

          const fakeSql = yield* SqlClient.make({
            acquirer: Effect.succeed(failingConnection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));

          // Empty candidate list performs zero SQL queries
          const empty = yield* listPostgresAgedPostMetricKeys(fakeSql, []);
          expect(empty.size).toBe(0);
          expect(sqlCalls).toBe(0);

          // In-memory runtime + failing SqlClient -> logs warning and STILL trims aged events
          const harness = makeUnitTestHarness(fakeSql);

          const warnings: string[] = [];
          const logLayer = Logger.layer([
            Logger.make(({ fiber, logLevel }) => {
              if (logLevel === "Warn") {
                const op = fiber.getRef(References.CurrentLogAnnotations)["operation"];
                if (Schema.is(Schema.String)(op)) {
                  warnings.push(op);
                }
              }
            }),
          ]);

          const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
          const wsId = WorkspaceId.make("ws_prefilter_fallback");
          const ytAccount = SocialAccountId.make("sa_yt_fallback");

          const result = yield* Effect.gen(function* () {
            const headers = yield* systemHeaders;
            yield* connectAccount({
              accountId: ytAccount,
              headers,
              platform: "youtube",
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: ytAccount,
              externalPostId: "yt_aged_fallback",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - 35 * DAY_MS,
              views: 10,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: ytAccount,
              externalPostId: "yt_aged_fallback",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - DAY_MS,
              views: 50,
              workspaceId: wsId,
            });
            yield* harness.drain;

            const summary = yield* pruneDomainOrganicMetricsOnce(nowMs, [wsId]);
            yield* harness.drain;

            return summary;
          }).pipe(Effect.provide([harness.layer, logLayer]));

          expect(sqlCalls).toBeGreaterThan(0);
          expect(warnings).toContain("list_postgres_aged_post_metric_keys");
          expect(result).toEqual({ eventsTrimmed: 1, forgotten: 0, ok: true });
        }),
      ),
  );

  it.effect(
    "rewrites only the aged metric keys returned by the SQL pre-filter and skips fresh active posts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
          const wsId = WorkspaceId.make("ws_prefilter_unit_select");
          const ytAccount = SocialAccountId.make("sa_yt_unit_select");
          const agedKey = `${ytAccount}:yt_aged_unit`;
          const prefilterQueries: string[] = [];

          const execute = (sqlText: string) => {
            if (sqlText.includes("jsonb_to_recordset")) {
              prefilterQueries.push(sqlText);

              return Effect.succeed([{ metric_key: agedKey }]);
            }
            if (sqlText.includes("AS view_kind")) {
              return Effect.succeed([{ view_kind: "analytics", workspace_id: wsId }]);
            }

            return Effect.succeed([]);
          };

          const connection: Connection = {
            execute,
            executeRaw: execute,
            executeStream: () => Stream.empty,
            executeUnprepared: execute,
            executeValues: () => Effect.succeed([]),
            executeValuesUnprepared: () => Effect.succeed([]),
          };

          const fakeSql = yield* SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));

          const harness = makeUnitTestHarness(fakeSql);

          const result = yield* Effect.gen(function* () {
            const headers = yield* systemHeaders;
            yield* connectAccount({
              accountId: ytAccount,
              headers,
              platform: "youtube",
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: ytAccount,
              externalPostId: "yt_fresh_unit",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - DAY_MS,
              views: 25,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: ytAccount,
              externalPostId: "yt_aged_unit",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - 35 * DAY_MS,
              views: 10,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: ytAccount,
              externalPostId: "yt_aged_unit",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - DAY_MS,
              views: 50,
              workspaceId: wsId,
            });
            yield* harness.drain;

            const summary = yield* pruneDomainOrganicMetricsOnce(nowMs);
            yield* harness.drain;

            return summary;
          }).pipe(Effect.provide(harness.layer));

          expect(prefilterQueries).toHaveLength(1);
          expect(harness.rewrittenTargets).toEqual([agedKey]);
          expect(result).toEqual({ eventsTrimmed: 1, forgotten: 0, ok: true });
        }),
      ),
  );

  it.effect(
    "propagates ok: false when an aged per-post trim fails even if a subsequent aged post trims cleanly",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
          const wsId = WorkspaceId.make("ws_prefilter_partial_fail");
          const ytAccount = SocialAccountId.make("sa_yt_partial_fail");
          const failingKey = `${ytAccount}:yt_aged_fail_1`;
          const succeedingKey = `${ytAccount}:yt_aged_ok_2`;

          const execute = (sqlText: string) => {
            if (sqlText.includes("jsonb_to_recordset")) {
              return Effect.succeed([{ metric_key: failingKey }, { metric_key: succeedingKey }]);
            }
            if (sqlText.includes("AS view_kind")) {
              return Effect.succeed([{ view_kind: "analytics", workspace_id: wsId }]);
            }

            return Effect.succeed([]);
          };

          const connection: Connection = {
            execute,
            executeRaw: execute,
            executeStream: () => Stream.empty,
            executeUnprepared: execute,
            executeValues: () => Effect.succeed([]),
            executeValuesUnprepared: () => Effect.succeed([]),
          };

          const fakeSql = yield* SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));

          const harness = makeUnitTestHarness(fakeSql, new Set([failingKey]));

          const result = yield* Effect.gen(function* () {
            const headers = yield* systemHeaders;
            yield* connectAccount({
              accountId: ytAccount,
              headers,
              platform: "youtube",
              workspaceId: wsId,
            });
            for (const externalPostId of ["yt_aged_fail_1", "yt_aged_ok_2"]) {
              yield* recordMetric({
                accountId: ytAccount,
                externalPostId,
                headers,
                platform: "youtube",
                syncedAtMs: nowMs - 35 * DAY_MS,
                views: 10,
                workspaceId: wsId,
              });
              yield* recordMetric({
                accountId: ytAccount,
                externalPostId,
                headers,
                platform: "youtube",
                syncedAtMs: nowMs - DAY_MS,
                views: 50,
                workspaceId: wsId,
              });
            }
            yield* harness.drain;

            const summary = yield* pruneDomainOrganicMetricsOnce(nowMs);
            yield* harness.drain;

            return summary;
          }).pipe(Effect.provide(harness.layer));

          expect(harness.rewrittenTargets).toEqual([failingKey, succeedingKey]);
          expect(result).toEqual({ eventsTrimmed: 1, forgotten: 0, ok: false });
        }),
      ),
  );
});

describe.skipIf(postgresUrl.length === 0)(
  "DomainAnalyticsRetention SQL pre-filter on PostgreSQL",
  () => {
    it.live(
      "skips rewrites and writes zero rw: rows for fresh posts while trimming aged short-retention, standard, backdated, null-at, and escaped-id events",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const baseRuntime = buildPostgresRuntime(databaseUrl);
          const rewrittenTargets: string[] = [];
          const runtime = Layer.mergeAll(
            baseRuntime,
            makeSpySnapshotsLayer(rewrittenTargets).pipe(Layer.provide(baseRuntime)),
          );

          const nowMs = yield* Clock.currentTimeMillis;
          const wsA = WorkspaceId.make("ws_prefilter_a");
          const wsB = WorkspaceId.make("ws_prefilter_b");
          const ytAcc = SocialAccountId.make("sa_pf_yt");
          const xAcc = SocialAccountId.make("sa_pf_x");
          const liAcc = SocialAccountId.make("sa_pf_li");
          const bsAccB = SocialAccountId.make("sa_pf_bs_b");

          // Crafted externalPostId with JSON escapes and spoofed future syncedAt substring
          const craftedPostId = 'post_escaped_"syncedAt":"2099-01-01T00:00:00.000Z"_\\slash';

          const keys = {
            li35d: `${liAcc}:li_35d_inside_90d`,
            liAgedBackdated: `${liAcc}:li_aged_backdated`,
            liAgedCrafted: `${liAcc}:${craftedPostId}`,
            liAgedNullAt: `${liAcc}:li_aged_null_at`,
            liFresh: `${liAcc}:li_fresh`,
            wsBFresh: `${bsAccB}:bs_fresh_b`,
            xAged: `${xAcc}:x_aged_30d`,
            xFresh: `${xAcc}:x_fresh`,
            ytAged: `${ytAcc}:yt_aged_30d`,
            ytFresh: `${ytAcc}:yt_fresh`,
          };

          yield* Effect.gen(function* () {
            const headers = yield* systemHeaders;
            const sql = yield* SqlClient.SqlClient;

            yield* connectAccount({
              accountId: ytAcc,
              headers,
              platform: "youtube",
              workspaceId: wsA,
            });
            yield* connectAccount({
              accountId: xAcc,
              headers,
              platform: "x",
              workspaceId: wsA,
              xAnalyticsOptIn: true,
            });
            yield* connectAccount({
              accountId: liAcc,
              headers,
              platform: "linkedin",
              workspaceId: wsA,
            });
            yield* connectAccount({
              accountId: bsAccB,
              headers,
              platform: "bluesky",
              workspaceId: wsB,
            });

            // 1. Fresh posts across all platforms -> MUST trigger 0 rewrites and 0 rw: rows
            yield* recordMetric({
              accountId: ytAcc,
              externalPostId: "yt_fresh",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - 2 * DAY_MS,
              views: 100,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: xAcc,
              externalPostId: "x_fresh",
              headers,
              platform: "x",
              syncedAtMs: nowMs - 2 * DAY_MS,
              views: 200,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_fresh",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - 2 * DAY_MS,
              views: 300,
              workspaceId: wsA,
            });
            // Standard-platform post aged 35 days (past 29d short cutoff, inside 90d standard cutoff)
            // -> MUST NOT trigger a rewrite!
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_35d_inside_90d",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - 35 * DAY_MS,
              views: 10,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_35d_inside_90d",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - DAY_MS,
              views: 20,
              workspaceId: wsA,
            });

            // 2. Aged short-retention posts (YouTube & X: 30d old event + fresh event) -> MUST trim
            yield* recordMetric({
              accountId: ytAcc,
              externalPostId: "yt_aged_30d",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - 30 * DAY_MS,
              views: 11,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: ytAcc,
              externalPostId: "yt_aged_30d",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs - DAY_MS,
              views: 22,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: xAcc,
              externalPostId: "x_aged_30d",
              headers,
              platform: "x",
              syncedAtMs: nowMs - 30 * DAY_MS,
              views: 33,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: xAcc,
              externalPostId: "x_aged_30d",
              headers,
              platform: "x",
              syncedAtMs: nowMs - DAY_MS,
              views: 44,
              workspaceId: wsA,
            });

            // 3. Aged standard-platform post recorded with wall-clock `at = nowMs` (backdated syncedAt) -> MUST trim
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_aged_backdated",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - 95 * DAY_MS,
              views: 55,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_aged_backdated",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - DAY_MS,
              views: 66,
              workspaceId: wsA,
            });

            // 4. Aged event with legacy `at IS NULL` -> MUST trim
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_aged_null_at",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - 95 * DAY_MS,
              views: 77,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_aged_null_at",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - DAY_MS,
              views: 88,
              workspaceId: wsA,
            });
            yield* sql`
              UPDATE alchemy_domain_objects
              SET at = NULL
              WHERE object = ${`Peal.PostMetricSnapshotAggregate/${keys.liAgedNullAt}`}
            `;

            // 5. Aged event with JSON escapes + spoofed syncedAt substring inside externalPostId -> MUST trim
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: craftedPostId,
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - 95 * DAY_MS,
              views: 99,
              workspaceId: wsA,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: craftedPostId,
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs - DAY_MS,
              views: 111,
              workspaceId: wsA,
            });

            // 6. Workspace B has ONLY fresh posts -> MUST stay completely untouched
            yield* recordMetric({
              accountId: bsAccB,
              externalPostId: "bs_fresh_b",
              headers,
              platform: "bluesky",
              syncedAtMs: nowMs - DAY_MS,
              views: 500,
              workspaceId: wsB,
            });

            yield* waitForListedKeys(wsA, headers, 9);
            yield* waitForListedKeys(wsB, headers, 1);

            const summary = yield* pruneDomainOrganicMetricsOnce(nowMs);
            expect(summary).toEqual({ eventsTrimmed: 5, forgotten: 0, ok: true });

            const expectedRewritten = [
              keys.ytAged,
              keys.xAged,
              keys.liAgedBackdated,
              keys.liAgedNullAt,
              keys.liAgedCrafted,
            ].toSorted();
            expect(rewrittenTargets.toSorted()).toEqual(expectedRewritten);

            // Verify ONLY the 5 aged posts received `rw:` rows; fresh + 35d LinkedIn + Workspace B got ZERO
            const rwRows = yield* listRewriteObjects;
            expect(rwRows.map((row) => row.object).toSorted()).toEqual(
              expectedRewritten
                .map((rewrittenId) => `Peal.PostMetricSnapshotAggregate/${rewrittenId}`)
                .toSorted(),
            );

            // Verify event counts: trimmed posts kept their fresh event (1); untouched 35d LinkedIn kept both (2)
            const ytAgedEvents = yield* countEventRows(keys.ytAged);
            const xAgedEvents = yield* countEventRows(keys.xAged);
            const liAgedBackdatedEvents = yield* countEventRows(keys.liAgedBackdated);
            const liAgedNullAtEvents = yield* countEventRows(keys.liAgedNullAt);
            const liAgedCraftedEvents = yield* countEventRows(keys.liAgedCrafted);
            const li35dEvents = yield* countEventRows(keys.li35d);
            const wsBFreshEvents = yield* countEventRows(keys.wsBFresh);
            expect(ytAgedEvents).toBe(1);
            expect(xAgedEvents).toBe(1);
            expect(liAgedBackdatedEvents).toBe(1);
            expect(liAgedNullAtEvents).toBe(1);
            expect(liAgedCraftedEvents).toBe(1);
            expect(li35dEvents).toBe(2);
            expect(wsBFreshEvents).toBe(1);

            // Verify current counts remain intact on trimmed snapshots
            const snapshots = yield* PostMetricSnapshot;
            const ytState = yield* snapshots.get(PostMetricKey.make(keys.ytAged));
            expect(ytState._tag === "Recorded" ? ytState.views : -1).toBe(22);
            const liState = yield* snapshots.get(PostMetricKey.make(keys.liAgedCrafted));
            expect(liState._tag === "Recorded" ? liState.views : -1).toBe(111);
          }).pipe(Effect.provide(runtime), Effect.scoped);

          // Simulate restart + next hourly sweep 2 hours later -> ZERO rewrites, ZERO new rw: rows!
          const nextRewritten: string[] = [];
          const nextBase = buildPostgresRuntime(databaseUrl);
          const nextRuntime = Layer.mergeAll(
            nextBase,
            makeSpySnapshotsLayer(nextRewritten).pipe(Layer.provide(nextBase)),
          );
          yield* Effect.gen(function* () {
            const rwBeforeRows = yield* listRewriteObjects;
            const summary2 = yield* pruneDomainOrganicMetricsOnce(nowMs + 2 * HOUR_MS);
            const rwAfterRows = yield* listRewriteObjects;
            expect(summary2).toEqual({ eventsTrimmed: 0, forgotten: 0, ok: true });
            expect(nextRewritten).toEqual([]);
            expect(rwAfterRows.length).toBe(rwBeforeRows.length);
          }).pipe(Effect.provide(nextRuntime), Effect.scoped);
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "enforces exact millisecond boundary at both 29-day and 90-day cutoffs (syncedAt === cutoff kept with 0 rewrites; syncedAt === cutoff - 1 trimmed)",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const baseRuntime = buildPostgresRuntime(databaseUrl);
          const rewrittenTargets: string[] = [];
          const runtime = Layer.mergeAll(
            baseRuntime,
            makeSpySnapshotsLayer(rewrittenTargets).pipe(Layer.provide(baseRuntime)),
          );

          const nowMs = yield* Clock.currentTimeMillis;
          const shortCutoffMs = nowMs - SHORT_ANALYTICS_RETENTION_DAYS * DAY_MS;
          const defaultCutoffMs = nowMs - ANALYTICS_RETENTION_DAYS * DAY_MS;
          const wsId = WorkspaceId.make("ws_boundary");
          const ytAcc = SocialAccountId.make("sa_bnd_yt");
          const liAcc = SocialAccountId.make("sa_bnd_li");

          yield* Effect.gen(function* () {
            const headers = yield* systemHeaders;
            yield* connectAccount({
              accountId: ytAcc,
              headers,
              platform: "youtube",
              workspaceId: wsId,
            });
            yield* connectAccount({
              accountId: liAcc,
              headers,
              platform: "linkedin",
              workspaceId: wsId,
            });

            // Exactly AT cutoff (inside retention: syncedAt < cutoff is FALSE) -> MUST NOT rewrite
            yield* recordMetric({
              accountId: ytAcc,
              externalPostId: "yt_exact_cutoff",
              headers,
              platform: "youtube",
              syncedAtMs: shortCutoffMs,
              views: 1,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: ytAcc,
              externalPostId: "yt_exact_cutoff",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs,
              views: 2,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_exact_cutoff",
              headers,
              platform: "linkedin",
              syncedAtMs: defaultCutoffMs,
              views: 1,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_exact_cutoff",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs,
              views: 2,
              workspaceId: wsId,
            });

            // 1ms BEFORE cutoff (outside retention: syncedAt < cutoff is TRUE) -> MUST trim
            yield* recordMetric({
              accountId: ytAcc,
              externalPostId: "yt_before_cutoff",
              headers,
              platform: "youtube",
              syncedAtMs: shortCutoffMs - 1,
              views: 1,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: ytAcc,
              externalPostId: "yt_before_cutoff",
              headers,
              platform: "youtube",
              syncedAtMs: nowMs,
              views: 2,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_before_cutoff",
              headers,
              platform: "linkedin",
              syncedAtMs: defaultCutoffMs - 1,
              views: 1,
              workspaceId: wsId,
            });
            yield* recordMetric({
              accountId: liAcc,
              externalPostId: "li_before_cutoff",
              headers,
              platform: "linkedin",
              syncedAtMs: nowMs,
              views: 2,
              workspaceId: wsId,
            });

            yield* waitForListedKeys(wsId, headers, 4);

            const summary = yield* pruneDomainOrganicMetricsOnce(nowMs);
            expect(summary).toEqual({ eventsTrimmed: 2, forgotten: 0, ok: true });
            expect(rewrittenTargets.toSorted()).toEqual(
              [`${liAcc}:li_before_cutoff`, `${ytAcc}:yt_before_cutoff`].toSorted(),
            );

            const ytExactEvents = yield* countEventRows(`${ytAcc}:yt_exact_cutoff`);
            const liExactEvents = yield* countEventRows(`${liAcc}:li_exact_cutoff`);
            const ytBeforeEvents = yield* countEventRows(`${ytAcc}:yt_before_cutoff`);
            const liBeforeEvents = yield* countEventRows(`${liAcc}:li_before_cutoff`);
            expect(ytExactEvents).toBe(2);
            expect(liExactEvents).toBe(2);
            expect(ytBeforeEvents).toBe(1);
            expect(liBeforeEvents).toBe(1);

            const rwRows = yield* listRewriteObjects;
            expect(rwRows.map((row) => row.object).toSorted()).toEqual(
              [
                `Peal.PostMetricSnapshotAggregate/${liAcc}:li_before_cutoff`,
                `Peal.PostMetricSnapshotAggregate/${ytAcc}:yt_before_cutoff`,
              ].toSorted(),
            );
          }).pipe(Effect.provide(runtime), Effect.scoped);
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "handles non-UTC ISO offsets, \\u0000 JSON escapes, and missing/unparseable syncedAt conservatively",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const runtime = buildPostgresRuntime(databaseUrl);
          const cutoffIso = "2026-11-26T12:00:00.000Z";
          const nowMs = yield* Clock.currentTimeMillis;

          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const cases: ReadonlyArray<{ readonly key: string; readonly value: string }> = [
              {
                // 13:59:59+02:00 === 11:59:59Z < 12:00:00Z -> aged (MUST match)
                key: "sa_edge:offset_aged",
                value:
                  '{"event":{"_tag":"OrganicPostMetricsRecorded","syncedAt":"2026-11-26T13:59:59+02:00"}}',
              },
              {
                // 14:00:00+02:00 === 12:00:00Z >= 12:00:00Z -> fresh (MUST NOT match)
                key: "sa_edge:offset_fresh",
                value:
                  '{"event":{"_tag":"OrganicPostMetricsRecorded","syncedAt":"2026-11-26T14:00:00+02:00"}}',
              },
              {
                // \\u0000 JSON escape inside externalPostId -> invalid raw jsonb, sanitized -> MUST match
                key: "sa_edge:nul_escape_aged",
                value:
                  '{"event":{"_tag":"OrganicPostMetricsRecorded","externalPostId":"bad\\u0000id","syncedAt":"2026-10-01T00:00:00.000Z"}}',
              },
              {
                // Unparseable syncedAt -> ELSE TRUE fail-safe -> MUST match
                key: "sa_edge:unparseable_synced_at",
                value: '{"event":{"_tag":"OrganicPostMetricsRecorded","syncedAt":"not-a-date"}}',
              },
              {
                // Missing syncedAt -> ELSE TRUE fail-safe -> MUST match
                key: "sa_edge:missing_synced_at",
                value: '{"event":{"_tag":"OrganicPostMetricsRecorded"}}',
              },
            ];

            for (const row of cases) {
              yield* sql`
                INSERT INTO alchemy_domain_objects (object, key, value, at)
                VALUES (${`Peal.PostMetricSnapshotAggregate/${row.key}`}, 'event:000000000001', ${row.value}, ${nowMs})
              `;
            }

            const matched = yield* listPostgresAgedPostMetricKeys(
              sql,
              cases.map((row) => ({ cutoffIso, metricKey: row.key })),
            );

            expect([...matched].toSorted()).toEqual(
              [
                "sa_edge:missing_synced_at",
                "sa_edge:nul_escape_aged",
                "sa_edge:offset_aged",
                "sa_edge:unparseable_synced_at",
              ].toSorted(),
            );
          }).pipe(Effect.provide(runtime), Effect.scoped);
        }).pipe(Effect.scoped),
      60_000,
    );
  },
);
