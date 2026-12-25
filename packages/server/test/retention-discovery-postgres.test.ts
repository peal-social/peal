import { describe, expect, it } from "@effect/vitest";
import {
  AdAccount,
  ConnectAdAccount,
  CreateWorkspace,
  DisconnectAdAccount,
  PealApi,
  PostMetricKey,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  SyncAdAccountMonthSpend,
  workspacePaidCampaignKey,
} from "@peal/domain";
import { AdAccountId, AdCampaignId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService } from "../src/auth/AuthService.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import {
  invalidatePostgresObjectCacheForWorkspace,
  listPostgresViewSnapshotIdsStatement,
  WORKSPACE_ADS_VIEW_PREFIX,
  WORKSPACE_ANALYTICS_VIEW_PREFIX,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { pruneDomainOrganicMetricsOnce } from "../src/workers/DomainAnalyticsRetention.ts";
import { pruneDomainPaidDataOnce } from "../src/workers/DomainPaidRetention.ts";
import { removeHiddenLoginsOnce } from "../src/workers/HiddenLogins.ts";
import { readUntil } from "./support/domain-rows.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const IDLE_WORKSPACE_COUNT = 550;

const systemHeaders = Effect.flatMap(AuthService, (auth) =>
  auth.internalSystemHeaders("retention-discovery-postgres-test"),
);

const rowsTouched = Effect.gen(function* () {
  const sql = yield* SqlClient;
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

const explainDiscoveryStatement = (prefix: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const statement = listPostgresViewSnapshotIdsStatement(sql, prefix);
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ "QUERY PLAN": Schema.String }),
      execute: () => sql`EXPLAIN (ANALYZE, BUFFERS) ${statement}`,
    })(undefined);

    return rows.map((row) => row["QUERY PLAN"]).join("\n");
  });

describe.skipIf(postgresUrl.length === 0)("PostgreSQL retention workspace discovery", () => {
  it.live(
    "cleans up all four retention cases while skipping 550+ idle workspaces and preserving hot cached objects",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const runtime = buildPostgresRuntime(databaseUrl);
        const nowMs = yield* Clock.currentTimeMillis;

        const wsAdsOnly = WorkspaceId.make("ws_ret_ads_only");
        const wsOrphanCampaign = WorkspaceId.make("ws_ret_orphan_cmp");
        const wsLeftoverNoView = WorkspaceId.make("ws_ret_leftover_noview");
        const wsExpiredOrganic = WorkspaceId.make("ws_ret_expired_org");
        const wsHot = WorkspaceId.make("ws_ret_hot");
        const wsSocialOnly = WorkspaceId.make("ws_ret_social_only");

        const adOnlyId = AdAccountId.make("ad_ret_only_disc");
        const orphanAdId = AdAccountId.make("ad_ret_orphan_cmp");
        const orphanCampaignId = AdCampaignId.make("cmp_ret_orphan");
        const leftoverAdId = AdAccountId.make("ad_ret_leftover_noview");
        const expiredSocialId = SocialAccountId.make("sa_ret_expired_org");
        const activeSocialId = SocialAccountId.make("sa_ret_social_only");

        // Phase 1: seed active workspaces + 550 idle workspaces in Postgres.
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          const peal = yield* PealApi.Client;
          const vault = yield* TokenVault;
          const headers = yield* systemHeaders;

          // Hot workspace whose WorkspaceMembers view will be cached before the sweep.
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Hot Workspace",
              ownerId: UserId.make("usr_ret_hot"),
              slug: "hot-retention-ws",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsHot,
            }),
            { headers },
          );
          yield* readUntil(
            peal.WorkspaceMembers.get(wsHot, { headers }),
            (view) => view !== null && view.name === "Hot Workspace",
          );

          // (a) Disconnected ad account in WorkspaceAds (NO WorkspaceAnalytics row)
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: adOnlyId,
              currency: "USD",
              defaultAttributionWindow: "7d_click",
              displayName: "Secret Ads Only Brand",
              externalAccountId: "act_ret_only_1",
              network: "meta",
              vaultRef: `vault/${adOnlyId}`,
              workspaceId: wsAdsOnly,
            }),
            { headers },
          );
          yield* peal.SyncAdAccountMonthSpend(
            new SyncAdAccountMonthSpend({
              adAccountId: adOnlyId,
              currency: "USD",
              currentMonthSpendCents: 12_500,
              workspaceId: wsAdsOnly,
            }),
            { headers },
          );
          yield* peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: adOnlyId, workspaceId: wsAdsOnly }),
            { headers },
          );
          yield* readUntil(
            peal.WorkspaceAds.get(wsAdsOnly, { headers }),
            (view) => view?.accounts[adOnlyId]?.status === "disconnected",
          );

          // (b) Orphaned paid campaign in WorkspaceAnalytics (NO WorkspaceAds row, NO ad token)
          yield* peal.RecordPaidCampaignSnapshot(
            new RecordPaidCampaignSnapshot({
              row: {
                adAccountId: orphanAdId,
                attributionWindow: "7d_click",
                campaignId: orphanCampaignId,
                clicks: 12,
                conversionAction: "purchase",
                conversions: 2,
                currency: "USD",
                impressions: 900,
                linkedPostId: null,
                network: "google",
                spendCents: 8400,
              },
              syncedAt: DateTime.makeUnsafe(nowMs),
              workspaceId: wsOrphanCampaign,
            }),
            { headers },
          );
          yield* readUntil(
            peal.WorkspaceAnalytics.get(wsOrphanCampaign, { headers }),
            (view) =>
              view?.paidCampaigns[workspacePaidCampaignKey(orphanAdId, orphanCampaignId)] !==
              undefined,
          );

          // (c) Leftover "ad" OAuth token for a disconnected AdAccount with NO domain view
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: leftoverAdId,
              currency: "USD",
              defaultAttributionWindow: "7d_click",
              displayName: "Leftover No View Ads",
              externalAccountId: "act_leftover_noview",
              network: "tiktok",
              vaultRef: `vault/${leftoverAdId}`,
              workspaceId: wsLeftoverNoView,
            }),
            { headers },
          );
          yield* peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: leftoverAdId, workspaceId: wsLeftoverNoView }),
            { headers },
          );
          yield* readUntil(
            peal.WorkspaceAds.get(wsLeftoverNoView, { headers }),
            (view) => view?.accounts[leftoverAdId]?.status === "disconnected",
          );
          yield* vault.storeAdCredential({
            accountRefId: leftoverAdId,
            credentials: {
              accessToken: Redacted.make("tok_leftover_noview"),
              currency: "USD",
              externalAccountId: "act_leftover_noview",
            },
            expiresAtMs: null,
            network: "tiktok",
            refreshToken: null,
            workspaceId: wsLeftoverNoView,
          });
          // Remove the WorkspaceAds view row so this workspace has NO domain view at all.
          const leftoverAdsObj = `Peal.WorkspaceAdsView/${wsLeftoverNoView}`;
          yield* sql`DELETE FROM alchemy_domain_objects WHERE object = ${leftoverAdsObj}`;
          yield* invalidatePostgresObjectCacheForWorkspace(
            wsLeftoverNoView,
            new Set([leftoverAdsObj]),
          );

          // (d) Expired organic post metrics (>90 days) in WorkspaceAnalytics (NO WorkspaceAds row)
          yield* vault.storeSocialCredential({
            accountRefId: expiredSocialId,
            credentials: {
              accessToken: Redacted.make("tok_expired_org"),
              externalAccountId: "did:plc:ret-expired",
              handle: "@ret_expired",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: null,
            scopes: "",
            workspaceId: wsExpiredOrganic,
            xAnalyticsOptIn: false,
          });
          yield* peal.RecordOrganicPostMetrics(
            new RecordOrganicPostMetrics({
              clicks: 0,
              comments: 1,
              externalPostId: "post_expired_old",
              impressions: 200,
              likes: 10,
              metricKey: PostMetricKey.make(`${expiredSocialId}:post_expired_old`),
              platform: "bluesky",
              postId: null,
              publishedAt: DateTime.makeUnsafe(nowMs - 100 * DAY_MS),
              saves: 0,
              shares: 0,
              socialAccountId: expiredSocialId,
              source: "native",
              syncedAt: DateTime.makeUnsafe(nowMs - 100 * DAY_MS),
              views: 50,
              workspaceId: wsExpiredOrganic,
            }),
            { headers },
          );
          yield* readUntil(
            peal.WorkspaceAnalytics.get(wsExpiredOrganic, { headers }),
            (view) => Object.keys(view?.organicPosts ?? {}).length === 1,
          );

          // Social-only workspace for HiddenLogins check (no ad tokens, no WorkspaceAds)
          yield* vault.storeSocialCredential({
            accountRefId: activeSocialId,
            credentials: {
              accessToken: Redacted.make("tok_social_only"),
              externalAccountId: "did:plc:ret-social-only",
              handle: "@ret_social_only",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: null,
            scopes: "",
            workspaceId: wsSocialOnly,
            xAnalyticsOptIn: false,
          });

          // Bulk-insert 550 idle workspaces into operational tables and WorkspaceMembers view
          // with zero WorkspaceAds and zero WorkspaceAnalytics rows.
          yield* sql`
            INSERT INTO peal_workspace_memberships (workspace_id, user_id, role, email, name)
            SELECT
              'ws_idle_' || lpad(n::text, 4, '0'),
              'usr_idle_' || lpad(n::text, 4, '0'),
              'owner',
              'idle_' || n || '@synthetic.example',
              'Idle Owner ' || n
            FROM generate_series(1, ${IDLE_WORKSPACE_COUNT}::int) AS n
          `;
          yield* sql`
            INSERT INTO peal_workspace_billing (workspace_id, tier, billing_enabled)
            SELECT 'ws_idle_' || lpad(n::text, 4, '0'), 'free', false
            FROM generate_series(1, ${IDLE_WORKSPACE_COUNT}::int) AS n
          `;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT
              'Peal.WorkspaceMembersView/ws_idle_' || lpad(n::text, 4, '0'),
              'snapshot',
              json_build_object(
                'checkpoints', json_build_object(),
                'seq', 1,
                'state', json_build_object('members', json_build_object(), 'name', 'Idle ' || n)
              )::text,
              ${nowMs}
            FROM generate_series(1, ${IDLE_WORKSPACE_COUNT}::int) AS n
          `;
          yield* sql`VACUUM ANALYZE alchemy_domain_objects`;
        }).pipe(Effect.provide(runtime), Effect.scoped);

        // Phase 2: fresh runtime, warm hot workspace, run retention sweeps with view-read spies,
        // verify index plans, zero idle view reads, zero hot eviction, and all 4 cleanups.
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const opStore = yield* OperationalStore;
          const adAccounts = yield* AdAccount;
          const headers = yield* systemHeaders;

          // Verify PK index usage on both real parameterized production discovery queries.
          const adsPlan = yield* explainDiscoveryStatement(WORKSPACE_ADS_VIEW_PREFIX);
          expect(adsPlan).toContain("alchemy_domain_objects_pkey");
          expect(adsPlan).not.toContain("Seq Scan");

          const analyticsPlan = yield* explainDiscoveryStatement(WORKSPACE_ANALYTICS_VIEW_PREFIX);
          expect(analyticsPlan).toContain("alchemy_domain_objects_pkey");
          expect(analyticsPlan).not.toContain("Seq Scan");

          // Warm hot workspace into the in-process domain object cache.
          const hotBefore = yield* peal.WorkspaceMembers.get(wsHot, { headers });
          expect(hotBefore?.name).toBe("Hot Workspace");

          // Spy on WorkspaceAds.get and WorkspaceAnalytics.get calls during retention sweeps.
          const adsReads: string[] = [];
          const analyticsReads: string[] = [];
          const spiedPealLayer = Layer.succeed(PealApi.Client, {
            ...peal,
            WorkspaceAds: {
              ...peal.WorkspaceAds,
              get: (key, options) =>
                Effect.sync(() => {
                  adsReads.push(String(key));
                }).pipe(Effect.andThen(peal.WorkspaceAds.get(key, options))),
            },
            WorkspaceAnalytics: {
              ...peal.WorkspaceAnalytics,
              get: (key, options) =>
                Effect.sync(() => {
                  analyticsReads.push(String(key));
                }).pipe(Effect.andThen(peal.WorkspaceAnalytics.get(key, options))),
            },
          });

          const paidSummary = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide(spiedPealLayer),
          );
          expect(paidSummary.disconnectedAdAccountsScrubbed).toBe(2);
          expect(paidSummary.domainPaidCampaignsPurged).toBe(1);
          expect(paidSummary.leftoverAdTokensDeleted).toBe(1);

          // Paid retention read WorkspaceAds ONLY for wsAdsOnly (NOT for idle, orphan-campaign,
          // leftover-no-view, or organic-only workspaces) and WorkspaceAnalytics ONLY for
          // workspaces that actually have a WorkspaceAnalytics snapshot.
          expect(adsReads).toEqual([wsAdsOnly]);
          expect(analyticsReads.toSorted()).toEqual(
            [wsExpiredOrganic, wsOrphanCampaign].toSorted(),
          );

          adsReads.length = 0;
          analyticsReads.length = 0;

          const organicSummary = yield* pruneDomainOrganicMetricsOnce(nowMs).pipe(
            Effect.provide(spiedPealLayer),
          );
          expect(organicSummary.forgotten).toBe(1);

          // Organic retention NEVER touches WorkspaceAds and reads WorkspaceAnalytics ONLY for
          // workspaces with a WorkspaceAnalytics snapshot (zero of the 550 idle workspaces!).
          expect(adsReads).toEqual([]);
          expect(analyticsReads.toSorted()).toEqual(
            [wsExpiredOrganic, wsOrphanCampaign].toSorted(),
          );

          // HiddenLogins must not read WorkspaceAds for social-only workspaces.
          adsReads.length = 0;
          yield* removeHiddenLoginsOnce.pipe(Effect.provide(spiedPealLayer));
          expect(adsReads).toEqual([]);

          // Verify all 4 cleanups persisted cleanly (waiting for async outbox projections to settle).
          // (a) Disconnected ad account scrubbed
          const adsOnlyAfter = yield* readUntil(
            peal.WorkspaceAds.get(wsAdsOnly, { headers }),
            (view) => view?.accounts[adOnlyId]?.displayName === "Disconnected ad account",
          );
          expect(adsOnlyAfter?.accounts[adOnlyId]?.currentMonthSpendCents).toBe(0);

          // (b) Orphaned paid campaign purged
          const orphanAfter = yield* readUntil(
            peal.WorkspaceAnalytics.get(wsOrphanCampaign, { headers }),
            (view) => Object.keys(view?.paidCampaigns ?? {}).length === 0,
          );
          expect(orphanAfter?.paidCampaigns).toEqual({});

          // (c) Leftover ad token deleted and AdAccount aggregate scrubbed
          const leftoverToken = yield* opStore.getEncryptedToken(leftoverAdId);
          expect(leftoverToken).toBeNull();
          const leftoverAgg = yield* adAccounts.get(leftoverAdId);
          expect(leftoverAgg._tag).toBe("Connected");
          if (leftoverAgg._tag === "Connected") {
            expect(leftoverAgg.displayName).toBe("Disconnected ad account");
            expect(leftoverAgg.externalAccountId).toBe("removed");
          }

          // (d) Expired organic post forgotten in both WorkspaceAnalytics and WorkspaceOrganicAnalytics
          const expiredOrgAfter = yield* readUntil(
            peal.WorkspaceAnalytics.get(wsExpiredOrganic, { headers }),
            (view) => Object.keys(view?.organicPosts ?? {}).length === 0,
          );
          expect(expiredOrgAfter?.organicPosts).toEqual({});
          const expiredOrgPublicAfter = yield* readUntil(
            peal.WorkspaceOrganicAnalytics.get(wsExpiredOrganic, { headers }),
            (view) => Object.keys(view?.organicPosts ?? {}).length === 0,
          );
          expect(expiredOrgPublicAfter?.organicPosts).toEqual({});

          // Second sweep is an idempotent no-op and still skips all 550 idle workspaces.
          adsReads.length = 0;
          analyticsReads.length = 0;
          const paidSweep2 = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide(spiedPealLayer),
          );
          const organicSweep2 = yield* pruneDomainOrganicMetricsOnce(nowMs).pipe(
            Effect.provide(spiedPealLayer),
          );
          expect(paidSweep2).toEqual({
            disconnectedAdAccountsScrubbed: 0,
            domainPaidCampaignsPurged: 0,
            leftoverAdTokensDeleted: 0,
          });
          expect(organicSweep2).toEqual({ eventsTrimmed: 0, forgotten: 0 });
          expect(adsReads.toSorted()).toEqual([wsAdsOnly, wsLeftoverNoView].toSorted());
          expect(analyticsReads.toSorted()).toEqual(
            [wsExpiredOrganic, wsExpiredOrganic, wsOrphanCampaign, wsOrphanCampaign].toSorted(),
          );

          // Hot workspace MUST still be cached (0 rows touched in Postgres on re-read!).
          yield* Effect.sleep("100 millis");
          yield* rowsTouched;
          const touchedBeforeHotRead = yield* rowsTouched;
          const hotAfter = yield* peal.WorkspaceMembers.get(wsHot, { headers });
          expect(hotAfter?.name).toBe("Hot Workspace");
          const touchedAfterHotRead = yield* rowsTouched;
          expect(touchedAfterHotRead - touchedBeforeHotRead).toBe(0);
        }).pipe(Effect.provide(runtime), Effect.scoped);
      }).pipe(Effect.scoped),
    60_000,
  );
});
