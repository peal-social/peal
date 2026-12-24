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
import * as Equal from "effect/Equal";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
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

/** What earlier versions logged in a view: one row for each event it took in, here of one object. */
const logAsBefore = (input: {
  readonly atMs: number;
  readonly id: string;
  readonly origin: "AdAccount" | "PostMetricSnapshot";
  readonly tag: string;
  readonly view: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const { atMs, id, origin, tag, view } = input;
    yield* sql`
      INSERT INTO alchemy_domain_objects (object, key, value, at)
      SELECT ${view}, 'in:' || lpad(n::text, 12, '0'), json_build_object(
        'delivery', json_build_object(
          'target', json_build_object(
            'kind', 'view', 'name', split_part(split_part(${view}, '.', 2), 'View', 1),
            'generation', ${view.includes("ViewV1/") ? 1 : 0}::int
          ),
          'key', ${workspaceId}::text,
          'source', ${origin}::text || '/' || ${id}::text,
          'seq', n,
          'origin', ${origin}::text,
          'tag', ${tag}::text,
          'event', e.value::json -> 'event',
          'envelope', e.value::json -> 'envelope',
          'state', NULL
        ),
        'seqs', json_build_array()
      )::text, ${atMs}
      FROM generate_series(1, ${LOGGED}::int) AS n, alchemy_domain_objects AS e
      WHERE e.object = ${`Peal.${origin}Aggregate/${id}`}
        AND e.key = 'event:000000000001'
      ON CONFLICT (object, key) DO UPDATE SET value = excluded.value
    `;
    yield* sql`
      UPDATE alchemy_domain_objects SET value = ${String(LOGGED)}
      WHERE object = ${view} AND key = 'in-seq'
    `;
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
          yield* Effect.forEach(
            VIEWS,
            (view) =>
              logAsBefore({
                atMs: nowMs,
                id: `${connected}:kept`,
                origin: "PostMetricSnapshot",
                tag: "OrganicPostMetricsRecorded",
                view,
              }),
            { concurrency: 1, discard: true },
          );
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
    "cleans up disconnected ad accounts without reading what the list of ads was told before",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const runtime = buildRuntime(databaseUrl);
        const nowMs = yield* Clock.currentTimeMillis;
        const view = `Peal.WorkspaceAdsView/${workspaceId}`;
        const busy = AdAccountId.make("ad_busy");
        const named = AdAccountId.make("ad_named");
        const gone = ["ad_gone_1", "ad_gone_2", "ad_gone_3"].map((id) => AdAccountId.make(id));
        // PostgreSQL parses neither of these as JSON.
        const unparsed = ["\u0000", "cut \uD83D"];
        const connectAd = (headers: Headers.Headers, adAccountId: AdAccountId, name: string) =>
          Effect.flatMap(PealApi.Client, (peal) =>
            peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId,
                defaultAttributionWindow: "7d_click",
                displayName: name,
                externalAccountId: `act_${adAccountId}`,
                network: "meta",
                vaultRef: `vault/${adAccountId}`,
                workspaceId,
              }),
              { headers },
            ),
          );
        const syncSpend = (headers: Headers.Headers, adAccountId: AdAccountId, cents: number) =>
          Effect.flatMap(PealApi.Client, (peal) =>
            peal.SyncAdAccountMonthSpend(
              new SyncAdAccountMonthSpend({
                adAccountId,
                currency: "USD",
                currentMonthSpendCents: cents,
                workspaceId,
              }),
              { headers },
            ),
          );
        /** The list, once every account in it has this name, spend and status. */
        const adsOnce = (headers: Headers.Headers, expected: Readonly<Record<string, string>>) =>
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const read = Effect.map(peal.WorkspaceAds.get(workspaceId, { headers }), (ads) => ({
              accounts: Record.map(
                ads?.accounts ?? {},
                (account) =>
                  `${account.displayName}|${String(account.currentMonthSpendCents)}|${account.status}`,
              ),
              rationales: Object.values(ads?.proposals ?? {}).map(({ rationale }) => rationale),
            }));
            let ads = yield* read;
            for (
              let attempt = 0;
              attempt < 200 && !Equal.equals(ads.accounts, expected);
              attempt += 1
            ) {
              yield* Effect.sleep("50 millis");
              ads = yield* read;
            }
            expect(ads.accounts).toEqual(expected);
            expect(ads.rationales.toSorted()).toEqual(unparsed.toSorted());
          });
        const connectedAds = {
          [busy]: `${unparsed.join("")}|500|connectedReadOnly`,
          [named]: "Busy Ads|0|connectedReadOnly",
        };
        const before = {
          ...connectedAds,
          ...Object.fromEntries(
            gone.map((id, index) => [id, `${unparsed[index] ?? "Synthetic Ads"}|100|disconnected`]),
          ),
        };
        const cleanedUp = "Disconnected ad account|0|disconnected";

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const headers = yield* systemHeaders;
          yield* connectAd(headers, busy, unparsed.join(""));
          yield* syncSpend(headers, busy, 500);
          yield* connectAd(headers, named, "Busy Ads");
          for (const [index, rationale] of unparsed.entries()) {
            yield* peal.ProposeAdChange(
              new ProposeAdChange({
                adAccountId: busy,
                campaignId: null,
                currentValue: "",
                estimatedDailySpendDeltaCents: 0,
                field: "status",
                kind: "pauseCampaign",
                linkedPostId: null,
                network: "meta",
                proposalId: AdChangeProposalId.make(`prop_${String(index)}`),
                proposedDailyBudgetCents: 0,
                proposedValue: "paused",
                rationale,
                targetRef: "cmp_1",
                workspaceId,
              }),
              { headers },
            );
          }
          for (const [index, adAccountId] of gone.entries()) {
            yield* connectAd(headers, adAccountId, unparsed[index] ?? "Synthetic Ads");
            yield* syncSpend(headers, adAccountId, 100);
            yield* peal.DisconnectAdAccount(new DisconnectAdAccount({ adAccountId, workspaceId }), {
              headers,
            });
          }
          yield* adsOnce(headers, before);
          yield* logAsBefore({
            atMs: nowMs,
            id: named,
            origin: "AdAccount",
            tag: "AdAccountConnected",
            view,
          });
        }).pipe(Effect.provide(runtime), Effect.scoped);

        yield* Effect.gen(function* () {
          const headers = yield* systemHeaders;
          yield* adsOnce(headers, before);
          const touchedBefore = yield* rowsTouched;
          expect((yield* pruneDomainPaidDataOnce(nowMs)).disconnectedAdAccountsScrubbed).toBe(3);
          // The others stay as they are: the list is changed, not made again from what is left.
          const after = {
            ...connectedAds,
            ...Object.fromEntries(gone.map((id) => [id, cleanedUp])),
          };
          yield* adsOnce(headers, after);
          expect((yield* rowsTouched) - touchedBefore).toBeLessThan(LOGGED / 10);

          // Nothing is left to clean up, and the next sweeps change nothing.
          expect((yield* pruneDomainPaidDataOnce(nowMs)).disconnectedAdAccountsScrubbed).toBe(0);
          yield* adsOnce(headers, after);

          // The log of earlier versions goes, with the names in it, and none is written again.
          yield* Effect.flatMap(SqlClient, (sql) => prunePostgresDomainRetentionOnce(sql));
          yield* expectNoRows(`object LIKE '%AdsView%' AND (key LIKE 'in:%' OR key LIKE 'rev:%')`);
          yield* expectNoRows(`value LIKE '%act_ad_gone%' OR value LIKE '%Synthetic Ads%'`);
          const [first = busy] = gone;
          yield* connectAd(headers, first, "Again");
          yield* adsOnce(headers, { ...after, [first]: "Again|0|connectedReadOnly" });
          yield* expectNoRows(`object LIKE '%AdsView%' AND (key LIKE 'in:%' OR key LIKE 'rev:%')`);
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
