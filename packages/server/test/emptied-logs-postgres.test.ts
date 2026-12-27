import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  DisconnectAdAccount,
  PealApi,
  PostMetricKey,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  SyncAdAccountMonthSpend,
} from "@peal/domain";
import { AdAccountId, AdCampaignId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { AuthService } from "../src/auth/AuthService.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { pruneDomainOrganicMetricsOnce } from "../src/workers/DomainAnalyticsRetention.ts";
import { pruneDomainPaidDataOnce } from "../src/workers/DomainPaidRetention.ts";
import {
  forgetViews,
  readUntil,
  selectTexts,
  storeRows,
  transactionsInTwoSeconds,
} from "./support/domain-rows.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const workspaceId = WorkspaceId.make("ws_emptied");
const connected = SocialAccountId.make("sa_connected");
const disconnected = SocialAccountId.make("sa_disconnected");
const adAccountId = AdAccountId.make("ad_gone");

const systemHeaders = Effect.flatMap(AuthService, (auth) =>
  auth.internalSystemHeaders("emptied-history-test"),
);

const record = (
  account: SocialAccountId,
  {
    post,
    syncedAtMs,
    views,
  }: { readonly post: string; readonly syncedAtMs: number; readonly views: number },
) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const headers = yield* systemHeaders;
    yield* peal.RecordOrganicPostMetrics(
      new RecordOrganicPostMetrics({
        clicks: 0,
        comments: 0,
        externalPostId: post,
        impressions: 0,
        likes: 0,
        metricKey: PostMetricKey.make(`${account}:${post}`),
        platform: "bluesky",
        postId: null,
        publishedAt: DateTime.makeUnsafe(syncedAtMs),
        saves: 0,
        shares: 0,
        socialAccountId: account,
        source: "native",
        syncedAt: DateTime.makeUnsafe(syncedAtMs),
        views,
        workspaceId,
      }),
      { headers },
    );
  });

const connectAccount = Effect.flatMap(TokenVault, (vault) =>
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

/** An ad account that was disconnected, with the results of one campaign. */
const recordAds = (nowMs: number) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const options = { headers: yield* systemHeaders };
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
      options,
    );
    yield* peal.RecordPaidCampaignSnapshot(
      new RecordPaidCampaignSnapshot({
        row: {
          adAccountId,
          attributionWindow: "7d_click",
          campaignId: AdCampaignId.make("cmp_gone"),
          clicks: 1,
          conversionAction: "purchase",
          conversions: 1,
          currency: "USD",
          impressions: 10,
          linkedPostId: null,
          network: "meta",
          spendCents: 100,
        },
        syncedAt: DateTime.makeUnsafe(nowMs),
        workspaceId,
      }),
      options,
    );
    yield* peal.SyncAdAccountMonthSpend(
      new SyncAdAccountMonthSpend({
        adAccountId,
        currency: "USD",
        currentMonthSpendCents: 100,
        workspaceId,
      }),
      options,
    );
    yield* peal.DisconnectAdAccount(new DisconnectAdAccount({ adAccountId, workspaceId }), options);
  });

/** The numbers of views both lists show, by post, and the campaigns listed next to them. */
const readLists = Effect.gen(function* () {
  const peal = yield* PealApi.Client;
  const options = { headers: yield* systemHeaders };
  const both = yield* peal.WorkspaceAnalytics.get(workspaceId, options);
  const organic = yield* peal.WorkspaceOrganicAnalytics.get(workspaceId, options);
  const [views, organicViews] = [both, organic].map((list) =>
    Record.map(list?.organicPosts ?? {}, (post) => post.views),
  );

  return { campaigns: Object.keys(both?.paidCampaigns ?? {}), organicViews, views };
});

const expectListed = (views: Readonly<Record<string, number>>) =>
  Effect.gen(function* () {
    const expected = { campaigns: [], organicViews: views, views };
    const lists = yield* readUntil(readLists, (found) => Equal.equals(found, expected));
    expect(lists).toEqual(expected);
  });

/** A database whose hourly sweeps emptied two logs, and removed old events from others. */
const sweptDatabase = Effect.gen(function* () {
  const databaseUrl = yield* ownDatabase;
  const nowMs = yield* Clock.currentTimeMillis;
  yield* Effect.gen(function* () {
    yield* connectAccount;
    yield* record(connected, { post: "kept", syncedAtMs: nowMs, views: 1 });
    yield* record(connected, { post: "kept", syncedAtMs: nowMs, views: 2 });
    yield* record(connected, { post: "trimmed", syncedAtMs: nowMs - 100 * DAY_MS, views: 1 });
    yield* record(connected, { post: "trimmed", syncedAtMs: nowMs, views: 5 });
    yield* record(disconnected, { post: "gone", syncedAtMs: nowMs, views: 71 });
    yield* record(disconnected, { post: "gone", syncedAtMs: nowMs, views: 72 });
    yield* recordAds(nowMs);
    yield* readUntil(
      readLists,
      ({ campaigns, views }) => campaigns.length === 1 && Object.keys(views ?? {}).length === 3,
    );
    const organic = yield* pruneDomainOrganicMetricsOnce(nowMs);
    expect(organic).toEqual({ eventsTrimmed: 1, forgotten: 1, ok: true });
    const paid = yield* pruneDomainPaidDataOnce(nowMs);
    expect(paid).toMatchObject({
      disconnectedAdAccountsScrubbed: 1,
      domainPaidCampaignsPurged: 1,
    });
    yield* expectListed({ [`${connected}:kept`]: 2, [`${connected}:trimmed`]: 5 });
  }).pipe(Effect.provide(buildPostgresRuntime(databaseUrl)));
  const emptied = yield* selectTexts(
    databaseUrl,
    `SELECT object AS text FROM alchemy_domain_objects AS stored
       WHERE key = 'meta' AND object LIKE '%SnapshotAggregate/%' AND NOT EXISTS (
         SELECT 1 FROM alchemy_domain_objects AS event
         WHERE event.object = stored.object AND event.key LIKE 'event:%'
       ) ORDER BY object`,
  );
  expect(emptied).toEqual([
    `Peal.AdCampaignSnapshotAggregate/${workspaceId}:${adAccountId}:cmp_gone`,
    `Peal.PostMetricSnapshotAggregate/${disconnected}:gone`,
  ]);

  return databaseUrl;
});

/** The views that have not read all the history there is. */
const unfinishedBuilds = (databaseUrl: string) =>
  selectTexts(
    databaseUrl,
    `SELECT object || ' ' || value AS text FROM alchemy_domain_objects
     WHERE object LIKE '%/~run' AND key LIKE 'run:%' AND value::json ->> 'phase' <> 'complete'`,
  );

/** What a server left that started with a version of the library that reads an emptied log forever. */
const leaveStuckScan = (databaseUrl: string) =>
  Effect.gen(function* () {
    const target = "view:WorkspaceOrganicAnalytics";
    const stored = encodeURIComponent(target);
    const due = yield* Clock.currentTimeMillis;
    const jobs = (id: string) => ({
      "bf:tick-progress": 44,
      [`bf:job:${id}:${target}`]: { due, token: `job-${id}` },
      "cb:domain%3Abackfill:tick": {
        attempts: 0,
        due,
        payload: {},
        progress: 44,
        scheduledAt: due,
        token: `tick-${id}`,
      },
    });
    const ref = { id: `${disconnected}:gone`, source: "PostMetricSnapshot" };
    yield* storeRows(databaseUrl, {
      object: "Peal.WorkspaceOrganicAnalyticsViewRun/~run",
      rows: {
        ...jobs("drive"),
        [`run:${stored}`]: {
          phase: "discover",
          plan: { singleSource: false, sources: ["PostMetricSnapshot"] },
        },
      },
    });
    yield* storeRows(databaseUrl, {
      object: `Peal.WorkspaceOrganicAnalyticsViewRun/~scan/${ref.source}/${ref.id}`,
      rows: {
        ...jobs("bf-scan"),
        [`bf:sc:${stored}`]: { live: false, ref, scanned: false, started: true, through: 0 },
      },
    });
  });

describe.skipIf(postgresUrl.length === 0)("a server that starts on emptied logs", () => {
  for (const { left, prepare, view } of [
    {
      left: "one view was not built yet",
      prepare: () => Effect.void,
      view: "WorkspaceOrganicAnalytics",
    },
    { left: "no view was built yet", prepare: () => Effect.void, view: undefined },
    {
      left: "a server before it never finished a view",
      prepare: leaveStuckScan,
      view: "WorkspaceOrganicAnalytics",
    },
  ]) {
    it.live(
      `builds its views and goes idle when ${left}`,
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* sweptDatabase;
          yield* forgetViews(databaseUrl, { model: "Peal", view });
          yield* prepare(databaseUrl);

          yield* Effect.gen(function* () {
            const listed = { [`${connected}:kept`]: 2, [`${connected}:trimmed`]: 5 };
            yield* expectListed(listed);
            const unfinished = yield* readUntil(
              unfinishedBuilds(databaseUrl),
              ({ length }) => length === 0,
            );
            expect(unfinished).toEqual([]);
            const transactions = yield* transactionsInTwoSeconds(databaseUrl);
            expect(transactions).toBeLessThan(100);
            // What the sweeps removed is nowhere, except for the ids of what it was about.
            const holdingRemoved = yield* selectTexts(
              databaseUrl,
              `SELECT object || ' ' || key AS text FROM alchemy_domain_objects
               WHERE value ~ '"externalPostId":"gone"|"views":7[12]|act_synthetic|Synthetic Ads'`,
            );
            expect(holdingRemoved).toEqual([]);

            const nowMs = yield* Clock.currentTimeMillis;
            yield* record(connected, { post: "kept", syncedAtMs: nowMs, views: 3 });
            yield* record(disconnected, { post: "gone", syncedAtMs: nowMs, views: 1 });
            yield* expectListed({
              ...listed,
              [`${connected}:kept`]: 3,
              [`${disconnected}:gone`]: 1,
            });
          }).pipe(Effect.provide(buildPostgresRuntime(databaseUrl)));
        }).pipe(Effect.scoped),
      60_000,
    );
  }
});
