import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  DisconnectAdAccount,
  PealApi,
  PostMetricKey,
  PostMetricSnapshot,
  ProposeAdChange,
  RecordOrganicPostMetrics,
  SyncAdAccountMonthSpend,
} from "@peal/domain";
import { AdAccountId, AdChangeProposalId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePublishDispatcherMemory,
  PealRuntimePostgres,
} from "../src/runtime/PealRuntime.ts";
import {
  makePostgresSqlLayer,
  prunePostgresDomainRetentionOnce,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { maxUnlistedSources } from "../src/runtime/ViewStorage.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { pruneDomainOrganicMetricsOnce } from "../src/workers/DomainAnalyticsRetention.ts";
import { pruneDomainPaidDataOnce } from "../src/workers/DomainPaidRetention.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const workspaceId = WorkspaceId.make("ws_removal");
const connected = SocialAccountId.make("sa_connected");
const disconnected = SocialAccountId.make("sa_disconnected");
const VIEWS = [
  `Peal.WorkspaceAnalyticsViewV1/${workspaceId}`,
  `Peal.WorkspaceOrganicAnalyticsView/${workspaceId}`,
];
const LOGGED = 10_000;
/** How many posts the workspace removed before. */
const REMOVED = 40_000;

const buildRuntime = (databaseUrl: string) => {
  const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 1);
  const base = Layer.mergeAll(
    sqlLayer,
    OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
  );
  const sessions = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(base), Layer.orDie),
    TokenVaultLive.pipe(Layer.provide(base)),
  );
  const infra = Layer.mergeAll(
    base,
    sessions,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, sessions))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    externals,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sqlLayer, externals))),
  );
};

const record = (
  headers: Headers.Headers,
  input: {
    readonly account: SocialAccountId;
    readonly post: string;
    readonly syncedAtMs: number;
    readonly views: number;
  },
) =>
  Effect.flatMap(PealApi.Client, (peal) =>
    peal.RecordOrganicPostMetrics(
      new RecordOrganicPostMetrics({
        clicks: 0,
        comments: 0,
        externalPostId: input.post,
        impressions: 0,
        likes: 0,
        metricKey: PostMetricKey.make(`${input.account}:${input.post}`),
        platform: "bluesky",
        postId: null,
        publishedAt: DateTime.makeUnsafe(input.syncedAtMs),
        saves: 0,
        shares: 0,
        socialAccountId: input.account,
        source: "native",
        syncedAt: DateTime.makeUnsafe(input.syncedAtMs),
        views: input.views,
        workspaceId,
      }),
      { headers },
    ),
  );

const systemHeaders = Effect.flatMap(AuthService, (auth) =>
  auth.internalSystemHeaders("analytics-removal-test"),
);

const connect = Effect.flatMap(TokenVault, (vault) =>
  vault.storeSocialCredential({
    accountRefId: connected,
    credentials: {
      accessToken: Redacted.make("synthetic"),
      externalAccountId: "did:plc:synthetic",
      handle: "@synthetic",
    },
    expiresAtMs: null,
    platform: "bluesky",
    refreshToken: null,
    scopes: "",
    workspaceId,
    xAnalyticsOptIn: false,
  }),
);

/** The posts both views list, once they agree with `isReady`. */
const listedOnce = (
  headers: Headers.Headers,
  isReady: (metricKeys: readonly string[]) => boolean,
) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const read = Effect.gen(function* () {
      const both = yield* peal.WorkspaceAnalytics.get(workspaceId, { headers });
      const organic = yield* peal.WorkspaceOrganicAnalytics.get(workspaceId, { headers });

      return [both, organic].map((view) => Object.keys(view?.organicPosts ?? {}).toSorted());
    });
    let lists = yield* read;
    for (let attempt = 0; !lists.every(isReady) && attempt < 400; attempt += 1) {
      yield* Effect.sleep("50 millis");
      lists = yield* read;
    }
    expect(lists[1]).toEqual(lists[0]);
    expect(lists.every(isReady)).toBe(true);

    return lists[0] ?? [];
  });

/** How many rows of the domain log were read and written so far. */
const rowsTouched = Effect.gen(function* () {
  const sql = yield* SqlClient;
  // There is one connection, so its own numbers are all there are.
  yield* sql`SELECT pg_stat_force_next_flush()`;
  const found = yield* SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ touched: Schema.Int }),
    execute: () => sql`
      SELECT (idx_tup_fetch + n_tup_ins + n_tup_upd + n_tup_del)::int AS touched
      FROM pg_stat_user_tables WHERE relname = 'alchemy_domain_objects'
    `,
  })(undefined);

  return found.touched;
});

const countRows = (condition: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const found = yield* SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ rows: Schema.Int }),
      execute: () =>
        sql`SELECT count(*)::int AS rows FROM alchemy_domain_objects WHERE ${sql.literal(condition)}`,
    })(undefined);

    return found.rows;
  });

const expectNoRows = (condition: string) =>
  Effect.map(countRows(condition), (rows) => {
    expect(rows).toBe(0);
  });

/** What earlier versions logged in both views: one row for each statistic they took in. */
const logAsBefore = (metricKey: string, syncedAtIso: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    for (const [index, object] of VIEWS.entries()) {
      yield* sql`
        INSERT INTO alchemy_domain_objects (object, key, value, at)
        SELECT ${object}, 'in:' || lpad(n::text, 12, '0'), json_build_object(
          'delivery', json_build_object(
            'target', json_build_object(
              'kind', 'view', 'name', split_part(split_part(${object}, '.', 2), 'View', 1),
              'generation', ${index === 0 ? 1 : 0}::int
            ),
            'key', ${workspaceId}::text,
            'source', 'PostMetricSnapshot/' || ${metricKey}::text,
            'seq', n,
            'origin', 'PostMetricSnapshot',
            'tag', 'OrganicPostMetricsRecorded',
            'event', e.value::json -> 'event',
            'envelope', e.value::json -> 'envelope',
            'state', NULL
          ),
          'seqs', json_build_array()
        )::text, ${Date.parse(syncedAtIso)}
        FROM generate_series(1, ${LOGGED}::int) AS n, alchemy_domain_objects AS e
        WHERE e.object = ${`Peal.PostMetricSnapshotAggregate/${metricKey}`}
          AND e.key = 'event:000000000001'
        ON CONFLICT (object, key) DO UPDATE SET value = excluded.value
      `;
      yield* sql`
        UPDATE alchemy_domain_objects SET value = ${String(LOGGED)}
        WHERE object = ${object} AND key = 'in-seq'
      `;
    }
  });

/** What earlier versions kept in both views: a count for each post the workspace ever removed. */
const removedAsBefore = Effect.gen(function* () {
  const sql = yield* SqlClient;
  for (const object of VIEWS) {
    yield* sql`
      INSERT INTO alchemy_domain_objects (object, key, value)
      SELECT ${object}, 'revs', json_build_object(
        'pending', 0, 'n', 0,
        'taken', json_object_agg('PostMetricSnapshot/sa_before:post_' || n, 3)
      )::text
      FROM generate_series(1, ${REMOVED}::int) AS n
      ON CONFLICT (object, key) DO UPDATE SET value = excluded.value
    `;
  }
});

/** What both views remember of the rewrites they took. */
const revisionsTaken = Effect.gen(function* () {
  const sql = yield* SqlClient;

  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({
      bytes: Schema.Int,
      removed: Schema.NullOr(Schema.String),
      sources: Schema.Int,
    }),
    execute: () => sql`
      SELECT octet_length(value) AS bytes,
        value::json -> 'taken' ->> ${`PostMetricSnapshot/${disconnected}:gone`} AS removed,
        (SELECT count(*)::int FROM json_object_keys(value::json -> 'taken')) AS sources
      FROM alchemy_domain_objects
      WHERE key = 'revs' AND object IN (${VIEWS[0]}, ${VIEWS[1]})
    `,
  })(undefined);
});

describe.skipIf(postgresUrl.length === 0)("removing statistics on PostgreSQL", () => {
  it.live(
    "reads and writes what it removes, however much the workspace collected before",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const runtime = buildRuntime(databaseUrl);
        const nowMs = yield* Clock.currentTimeMillis;
        yield* Effect.gen(function* () {
          const headers = yield* systemHeaders;
          yield* connect;
          for (const [account, post] of [
            [connected, "kept"],
            [disconnected, "gone"],
          ] as const) {
            yield* record(headers, { account, post, syncedAtMs: nowMs, views: 1 });
            yield* record(headers, { account, post, syncedAtMs: nowMs, views: 2 });
          }
          yield* listedOnce(headers, (keys) => keys.length === 2);
          yield* logAsBefore(`${connected}:kept`, DateTime.formatIso(DateTime.makeUnsafe(nowMs)));
          yield* removedAsBefore;
        }).pipe(Effect.provide(runtime), Effect.scoped);

        yield* Effect.gen(function* () {
          const headers = yield* systemHeaders;
          yield* listedOnce(headers, (keys) => keys.length === 2);
          const before = yield* rowsTouched;
          const swept = yield* pruneDomainOrganicMetricsOnce(nowMs);
          expect(swept.forgotten).toBe(1);
          const left = yield* listedOnce(headers, (keys) => keys.length === 1);
          expect(left).toEqual([`${connected}:kept`]);
          expect((yield* rowsTouched) - before).toBeLessThan(LOGGED / 10);
          // Each removal writes this row again, so it holds the last ones only.
          const revisions = yield* revisionsTaken;
          expect(revisions).toHaveLength(VIEWS.length);
          for (const { bytes, removed, sources } of revisions) {
            expect(removed).not.toBeNull();
            expect(sources).toBe(maxUnlistedSources);
            expect(bytes).toBeLessThan(100_000);
          }
          const snapshots = yield* PostMetricSnapshot;
          expect((yield* snapshots.get(PostMetricKey.make(`${disconnected}:gone`)))._tag).toBe(
            "Absent",
          );
          yield* expectNoRows(`object LIKE '%:gone' AND key LIKE 'event:%'`);
          yield* expectNoRows(`value LIKE '%"externalPostId":"gone"%'`);

          // The log of earlier versions goes, and the lists stay as they are without it.
          yield* Effect.flatMap(SqlClient, (sql) => prunePostgresDomainRetentionOnce(sql));
          yield* Effect.flatMap(SqlClient, (sql) => prunePostgresDomainRetentionOnce(sql));
          yield* expectNoRows(`object LIKE '%AnalyticsView%' AND key LIKE 'in:%'`);
          yield* record(headers, { account: connected, post: "kept", syncedAtMs: nowMs, views: 9 });
          yield* record(headers, { account: connected, post: "new", syncedAtMs: nowMs, views: 1 });
          yield* listedOnce(headers, (keys) => keys.length === 2);
          yield* expectNoRows(`object LIKE '%AnalyticsView%' AND key LIKE 'in:%'`);
        }).pipe(Effect.provide(runtime), Effect.scoped);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "goes once through the log of the ad changes when a disconnected ad account is cleaned up",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const runtime = buildRuntime(databaseUrl);
        const nowMs = yield* Clock.currentTimeMillis;
        const adAccountId = AdAccountId.make("ad_gone");
        const spendRows = 5000;
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const sql = yield* SqlClient;
          const headers = yield* systemHeaders;
          const adsOnce = (isReady: (name: string | undefined, changes: number) => boolean) =>
            Effect.gen(function* () {
              for (let attempt = 0; attempt < 400; attempt += 1) {
                const view = yield* peal.WorkspaceAds.get(workspaceId, { headers });
                const { displayName } = view?.accounts[adAccountId] ?? {};
                const proposals = Object.keys(view?.proposals ?? {});
                if (isReady(displayName, proposals.length)) {
                  return proposals;
                }
                yield* Effect.sleep("50 millis");
              }

              return yield* Effect.die("The list of ad changes did not follow");
            });
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId,
              defaultAttributionWindow: "7d_click",
              displayName: "Synthetic Ads",
              externalAccountId: "act_synthetic",
              network: "meta",
              vaultRef: "vault/ad_gone",
              workspaceId,
            }),
            { headers },
          );
          yield* peal.SyncAdAccountMonthSpend(
            new SyncAdAccountMonthSpend({
              adAccountId,
              currency: "USD",
              currentMonthSpendCents: 100,
              workspaceId,
            }),
            { headers },
          );
          yield* peal.ProposeAdChange(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: "",
              estimatedDailySpendDeltaCents: 0,
              field: "status",
              kind: "pauseCampaign",
              linkedPostId: null,
              network: "meta",
              proposalId: AdChangeProposalId.make("prop_listed"),
              proposedDailyBudgetCents: 0,
              proposedValue: "paused",
              rationale: "Synthetic",
              targetRef: "cmp_1",
              workspaceId,
            }),
            { headers },
          );
          yield* peal.DisconnectAdAccount(new DisconnectAdAccount({ adAccountId, workspaceId }), {
            headers,
          });
          yield* adsOnce((name, changes) => name !== undefined && changes === 1);

          // Months of ad spend, with an ad change and an ad account that left the list long ago.
          const ads = `Peal.WorkspaceAdsView/${workspaceId}`;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT object, 'in:' || lpad((n + 100)::text, 12, '0'),
              replace(
                CASE n WHEN 1 THEN replace(value, 'prop_listed', 'prop_unlisted')
                  WHEN 2 THEN replace(value, 'ad_gone', 'ad_unlisted') ELSE value END,
                '"seq":2,"origin":"AdAccount"', '"seq":' || (n + 100) || ',"origin":"AdAccount"'
              ), at
            FROM alchemy_domain_objects, generate_series(1, ${spendRows}::int) AS n
            WHERE object = ${ads} AND key LIKE 'in:%' AND value LIKE
              CASE WHEN n = 1 THEN '%AdChangeProposed%' ELSE '%AdAccountMonthSpendSynced%' END
          `;
          yield* sql`
            UPDATE alchemy_domain_objects SET value = ${String(spendRows + 100)}
            WHERE object = ${ads} AND key = 'in-seq'
          `;

          const before = yield* rowsTouched;
          expect((yield* pruneDomainPaidDataOnce(nowMs)).disconnectedAdAccountsScrubbed).toBe(1);
          const changes = yield* adsOnce((name) => name === "Disconnected ad account");
          expect(changes).toEqual(["prop_listed"]);
          expect((yield* rowsTouched) - before).toBeLessThan(spendRows * 10);
          yield* expectNoRows(`value LIKE '%prop_unlisted%' OR value LIKE '%ad_unlisted%'`);
        }).pipe(Effect.provide(runtime), Effect.scoped);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "keeps a hundred posts for each account, those that changed last",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const runtime = buildRuntime(databaseUrl);
        const nowMs = yield* Clock.currentTimeMillis;
        yield* Effect.gen(function* () {
          const headers = yield* systemHeaders;
          yield* connect;
          const posts = Array.from({ length: 103 }, (_, index) => `post_${String(index)}`);
          yield* Effect.forEach(
            posts,
            (post, index) =>
              record(headers, {
                account: connected,
                post,
                syncedAtMs: nowMs - (posts.length - index) * 1000,
                views: 1,
              }),
            { concurrency: 8, discard: true },
          );
          yield* listedOnce(headers, (keys) => keys.length === posts.length);

          expect((yield* pruneDomainOrganicMetricsOnce(nowMs)).forgotten).toBe(3);
          const left = yield* listedOnce(headers, (keys) => keys.length === 100);
          expect(left).not.toContain(`${connected}:post_2`);
          expect(left).toContain(`${connected}:post_3`);
          yield* expectNoRows(
            `object LIKE '%:post_1' AND key LIKE 'event:%' AND value LIKE '%"views"%'`,
          );
        }).pipe(Effect.provide(runtime), Effect.scoped);
      }).pipe(Effect.scoped),
    60_000,
  );
});
