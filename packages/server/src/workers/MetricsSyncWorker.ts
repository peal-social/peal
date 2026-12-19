import {
  PealApi,
  PostMetricKey,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  SyncAdAccountMonthSpend,
} from "@peal/domain";
import type { AttributionWindow } from "@peal/shared/Ads";
import { AdAccountId, AdCampaignId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import { AdAdapterRegistry } from "../adapters/ads/AdAdapter.ts";
import { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { OperationalStore } from "../db/OperationalStore.ts";

export interface MetricsSyncSummary {
  readonly adAccountsSpendSynced: number;
  readonly organicPostsSynced: number;
  readonly paidCampaignRowsSynced: number;
  readonly xAccountsSkippedOptOut: number;
}

export interface AllWorkspacesMetricsSyncSummary extends MetricsSyncSummary {
  readonly workspacesScanned: number;
}

interface WorkspaceSyncLockEntry {
  readonly semaphore: Semaphore.Semaphore;
  waiters: number;
}

const workspaceMetricsSyncLocks = new Map<string, WorkspaceSyncLockEntry>();

const withWorkspaceMetricsSyncLock = <A, E, R>(
  workspaceId: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      let entry = workspaceMetricsSyncLocks.get(workspaceId);
      if (entry === undefined) {
        entry = { semaphore: Semaphore.makeUnsafe(1), waiters: 0 };
        workspaceMetricsSyncLocks.set(workspaceId, entry);
      }
      entry.waiters += 1;

      return entry;
    }),
    (entry) => entry.semaphore.withPermits(1)(effect),
    (entry) =>
      Effect.sync(() => {
        entry.waiters = Math.max(0, entry.waiters - 1);
        if (entry.waiters === 0 && workspaceMetricsSyncLocks.get(workspaceId) === entry) {
          workspaceMetricsSyncLocks.delete(workspaceId);
        }
      }),
  );

/**
 * Day-1 organic & paid ads analytics polling worker:
 * - Serializes concurrent sync sweeps per workspace so overlapping ticks never stampede upstream
 *   quotas or overwrite newer snapshots / month-to-date spend with stale in-flight fetches
 * - Syncs native organic posts into `OrganicPostMetric` (respecting authoritative X `xAnalyticsOptIn` from domain `WorkspaceConnections`)
 * - Syncs Meta & Google Ads campaign snapshots with explicit attribution windows into workspace-scoped `AdCampaignSnapshot`
 * - Sums month-to-date spend per ad account and updates authoritative `AdAccount.currentMonthSpendCents`
 */
export const syncWorkspaceMetricsOnce = (input: {
  readonly attributionWindow?: AttributionWindow;
  readonly conversionAction?: string;
  readonly workspaceId: string;
}): Effect.Effect<
  MetricsSyncSummary,
  never,
  | TokenVault
  | SocialAdapterRegistry
  | AdAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier
> =>
  withWorkspaceMetricsSyncLock(
    input.workspaceId,
    Effect.gen(function* () {
      const vault = yield* TokenVault;
      const socialRegistry = yield* SocialAdapterRegistry;
      const adRegistry = yield* AdAdapterRegistry;
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;

      const workspaceId = WorkspaceId.make(input.workspaceId);
      const headers = yield* auth.internalSystemHeaders("metrics-sync-worker");
      const nowMs = yield* Clock.currentTimeMillis;
      const syncedAt = DateTime.makeUnsafe(nowMs);
      const attributionWindow: AttributionWindow = input.attributionWindow ?? "1d_view_7d_click";
      const conversionAction = input.conversionAction ?? "purchase";

      let organicPostsSynced = 0;
      let xAccountsSkippedOptOut = 0;
      let paidCampaignRowsSynced = 0;
      let adAccountsSpendSynced = 0;

      // Read authoritative domain views (`WorkspaceConnections` & `WorkspaceAds`) and decrypt
      // workspace social & ad credentials concurrently.
      const [connectionsView, adsView, socialCreds, adCreds] = yield* Effect.all(
        [
          peal.WorkspaceConnections.get(workspaceId, { headers }).pipe(
            Effect.orElseSucceed(() => null),
          ),
          peal.WorkspaceAds.get(workspaceId, { headers }).pipe(Effect.orElseSucceed(() => null)),
          vault
            .listWorkspaceSocialCredentials(input.workspaceId)
            .pipe(Effect.orElseSucceed(() => [])),
          vault.listWorkspaceAdCredentials(input.workspaceId).pipe(Effect.orElseSucceed(() => [])),
        ],
        { concurrency: 4 },
      );

      const syncSocial = Effect.forEach(
        socialCreds,
        (stored) =>
          Effect.gen(function* () {
            const domainConnection = connectionsView?.connections[stored.accountRefId];
            if (connectionsView !== null && domainConnection === undefined) {
              return;
            }

            const effectiveXOptIn =
              domainConnection !== undefined
                ? domainConnection.xAnalyticsOptIn
                : stored.xAnalyticsOptIn;

            if (stored.platform === "x" && !effectiveXOptIn) {
              xAccountsSkippedOptOut += 1;
              return;
            }

            if (
              stored.platform === "x" &&
              domainConnection !== undefined &&
              domainConnection.xAnalyticsOptIn !== stored.xAnalyticsOptIn
            ) {
              yield* vault
                .updateXAnalyticsOptIn(input.workspaceId, stored.accountRefId, effectiveXOptIn)
                .pipe(Effect.ignore);
            }

            const adapter = socialRegistry.get(stored.platform);
            const posts = yield* adapter
              .fetchNativePosts(stored.credentials, 25)
              .pipe(Effect.orElseSucceed(() => []));

            if (posts.length === 0) {
              return;
            }

            // Re-verify the social credential and domain connection after the upstream fetch so
            // an account disconnect or X opt-out racing the fetch never commits stale metrics.
            const [stillStored, latestConnections] = yield* Effect.all(
              [
                vault
                  .getSocialCredential(stored.accountRefId, {
                    platform: stored.platform,
                    workspaceId: input.workspaceId,
                  })
                  .pipe(Effect.result),
                peal.WorkspaceConnections.get(workspaceId, { headers }).pipe(
                  Effect.orElseSucceed(() => null),
                ),
              ],
              { concurrency: 2 },
            );

            if (Result.isFailure(stillStored)) {
              return;
            }

            if (latestConnections !== null) {
              const latestConn = latestConnections.connections[stored.accountRefId];
              if (latestConn === undefined) {
                return;
              }
              if (stored.platform === "x" && !latestConn.xAnalyticsOptIn) {
                return;
              }
            }

            yield* Effect.forEach(
              posts,
              (post) =>
                Effect.gen(function* () {
                  const parsedPublished = DateTime.make(post.publishedAtIso);
                  const resolvedPublishedAt =
                    parsedPublished._tag === "Some"
                      ? DateTime.toUtc(parsedPublished.value)
                      : syncedAt;
                  const impressions = Math.max(0, Math.trunc(post.impressions));

                  const recorded = yield* peal
                    .RecordOrganicPostMetrics(
                      new RecordOrganicPostMetrics({
                        clicks: Math.max(0, Math.trunc(post.clicks)),
                        comments: Math.max(0, Math.trunc(post.comments)),
                        externalPostId: post.externalPostId,
                        impressions,
                        likes: Math.max(0, Math.trunc(post.likes)),
                        metricKey: PostMetricKey.make(
                          `${stored.accountRefId}:${post.externalPostId}`,
                        ),
                        platform: post.platform,
                        postId: null,
                        publishedAt: resolvedPublishedAt,
                        saves: 0,
                        shares: Math.max(0, Math.trunc(post.shares)),
                        socialAccountId: SocialAccountId.make(stored.accountRefId),
                        source: post.source,
                        syncedAt,
                        views: impressions,
                        workspaceId,
                      }),
                      { headers },
                    )
                    .pipe(Effect.result);

                  if (Result.isSuccess(recorded)) {
                    organicPostsSynced += 1;
                  }
                }),
              { concurrency: 8, discard: true },
            );
          }),
        { concurrency: 4, discard: true },
      );

      const syncAds = Effect.forEach(
        adCreds,
        (storedAd) =>
          Effect.gen(function* () {
            const domainAd = adsView?.accounts[storedAd.accountRefId];
            if (domainAd !== undefined && domainAd.status === "disconnected") {
              return;
            }

            const adapter = adRegistry.get(storedAd.network);
            const rowsResult = yield* adapter
              .fetchCampaignSnapshots({
                attributionWindow,
                conversionAction,
                credentials: storedAd.credentials,
              })
              .pipe(Effect.result);

            // Never wipe authoritative monthly spend to $0 when the ad network API fails or rate-limits,
            // otherwise monthly spend cap guardrails would be bypassed on subsequent change sheets.
            if (Result.isFailure(rowsResult)) {
              return;
            }

            // Re-verify the ad credential still exists after the upstream fetch so a concurrent
            // disconnect never records stale campaign rows or spend.
            const stillStoredAd = yield* vault
              .getAdCredential(storedAd.accountRefId, {
                network: storedAd.network,
                workspaceId: input.workspaceId,
              })
              .pipe(Effect.result);

            if (Result.isFailure(stillStoredAd)) {
              return;
            }

            const rows = rowsResult.success;
            let monthSpendCents = 0;
            const adAccountId = AdAccountId.make(storedAd.accountRefId);

            for (const row of rows) {
              monthSpendCents += Math.max(0, Math.trunc(row.spendUsdCents));
            }

            // Authoritative AdAccount enforces connected status; abort before writing paid
            // campaign rows if the account was disconnected or removed mid-sync.
            const spendSynced = yield* peal
              .SyncAdAccountMonthSpend(
                new SyncAdAccountMonthSpend({
                  adAccountId,
                  currentMonthSpendCents: monthSpendCents,
                  workspaceId,
                }),
                { headers },
              )
              .pipe(Effect.result);

            if (Result.isFailure(spendSynced)) {
              return;
            }

            adAccountsSpendSynced += 1;

            yield* Effect.forEach(
              rows,
              (row) => {
                const spendCents = Math.max(0, Math.trunc(row.spendUsdCents));

                return peal
                  .RecordPaidCampaignSnapshot(
                    new RecordPaidCampaignSnapshot({
                      row: {
                        adAccountId,
                        attributionWindow: row.attributionWindow,
                        campaignId: AdCampaignId.make(row.externalCampaignId),
                        clicks: Math.max(0, Math.trunc(row.clicks)),
                        conversionAction: row.conversionAction,
                        conversions: Math.max(0, row.conversions),
                        currency: "USD",
                        impressions: Math.max(0, Math.trunc(row.impressions)),
                        linkedPostId: null,
                        network: row.network,
                        spendCents,
                      },
                      syncedAt,
                      workspaceId,
                    }),
                    { headers },
                  )
                  .pipe(
                    Effect.result,
                    Effect.andThen((recorded) =>
                      Result.isSuccess(recorded)
                        ? Effect.sync(() => {
                            paidCampaignRowsSynced += 1;
                          })
                        : Effect.void,
                    ),
                  );
              },
              { concurrency: 8, discard: true },
            );
          }),
        { concurrency: 4, discard: true },
      );

      yield* Effect.all([syncSocial, syncAds], { concurrency: 2, discard: true });

      return {
        adAccountsSpendSynced,
        organicPostsSynced,
        paidCampaignRowsSynced,
        xAccountsSkippedOptOut,
      };
    }),
  );

/**
 * Polls organic post analytics and paid ads MTD spend across EVERY workspace
 * with stored encrypted social/ad OAuth tokens. Scheduled by `WorkerSupervisor`.
 */
export const runMetricsSyncAllWorkspacesOnce: Effect.Effect<
  AllWorkspacesMetricsSyncSummary,
  never,
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AdAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier
> = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const workspaceIds = yield* store.listDistinctTokenWorkspaces.pipe(
    Effect.orElseSucceed(() => [] as readonly string[]),
  );

  const summaries = yield* Effect.forEach(
    workspaceIds,
    (workspaceId) => syncWorkspaceMetricsOnce({ workspaceId }),
    { concurrency: 4 },
  );

  let organicPostsSynced = 0;
  let xAccountsSkippedOptOut = 0;
  let paidCampaignRowsSynced = 0;
  let adAccountsSpendSynced = 0;

  for (const summary of summaries) {
    organicPostsSynced += summary.organicPostsSynced;
    xAccountsSkippedOptOut += summary.xAccountsSkippedOptOut;
    paidCampaignRowsSynced += summary.paidCampaignRowsSynced;
    adAccountsSpendSynced += summary.adAccountsSpendSynced;
  }

  return {
    adAccountsSpendSynced,
    organicPostsSynced,
    paidCampaignRowsSynced,
    workspacesScanned: workspaceIds.length,
    xAccountsSkippedOptOut,
  };
});
