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

export interface WorkspaceMetricsSyncInput {
  readonly attributionWindow?: AttributionWindow;
  readonly conversionAction?: string;
  readonly workspaceId: string;
}

type WorkspaceMetricsSyncServices =
  | TokenVault
  | SocialAdapterRegistry
  | AdAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier;

const EMPTY_METRICS_SYNC_SUMMARY: MetricsSyncSummary = {
  adAccountsSpendSynced: 0,
  organicPostsSynced: 0,
  paidCampaignRowsSynced: 0,
  xAccountsSkippedOptOut: 0,
};

/**
 * Workspaces with a metrics sweep in flight, scoped per `TokenVault` runtime instance.
 * Single-process only: it does not coordinate across replicas (unlike `TokenHealthWorker`'s
 * Postgres advisory lock), and scoping by runtime prevents stale entries from leaking across
 * isolated test/server runtimes.
 */
const workspaceMetricsSyncsByVault = new WeakMap<TokenVault["Service"], Set<string>>();

const getInFlightSetForVault = (vault: TokenVault["Service"]): Set<string> => {
  let set = workspaceMetricsSyncsByVault.get(vault);
  if (set === undefined) {
    set = new Set<string>();
    workspaceMetricsSyncsByVault.set(vault, set);
  }

  return set;
};

/**
 * Runs `effect` only if no other sweep of `workspaceId` is in flight on this runtime; otherwise
 * returns `onBusy` at once. Skipping (instead of queueing) means a hung upstream fetch never piles
 * up a backlog of 30-minute sweeps behind it.
 */
const withWorkspaceMetricsSyncSlot = <A, E, R>(
  vault: TokenVault["Service"],
  workspaceId: string,
  effect: Effect.Effect<A, E, R>,
  onBusy: Effect.Effect<A>,
): Effect.Effect<A, E, R> => {
  const inFlight = getInFlightSetForVault(vault);

  return Effect.acquireUseRelease(
    Effect.sync(() => {
      if (inFlight.has(workspaceId)) {
        return false;
      }
      inFlight.add(workspaceId);

      return true;
    }),
    (acquired) => (acquired ? effect : onBusy),
    (acquired) =>
      acquired
        ? Effect.sync(() => {
            inFlight.delete(workspaceId);
          })
        : Effect.void,
  );
};

/**
 * One metrics sweep of a workspace WITHOUT the per-workspace in-flight guard.
 *
 * @internal Production callers use {@link syncWorkspaceMetricsOnce}. Exported only so the
 * concurrency model test can run the real sweep un-serialized as its planted bug.
 */
export const syncWorkspaceMetricsUnserialized = (
  input: WorkspaceMetricsSyncInput,
): Effect.Effect<MetricsSyncSummary, never, WorkspaceMetricsSyncServices> =>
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

          // Re-verify after the upstream fetch, since `RecordOrganicPostMetrics` itself never
          // checks the account: the vault row catches a disconnect whose `WorkspaceConnections`
          // view update has not landed yet (credentials are deleted right after the domain
          // command), and the fresh view catches an X analytics opt-out made mid-fetch.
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

          const rows = rowsResult.success;
          let monthSpendCents = 0;
          const adAccountId = AdAccountId.make(storedAd.accountRefId);

          for (const row of rows) {
            monthSpendCents += Math.max(0, Math.trunc(row.spendUsdCents));
          }

          // `SyncAdAccountMonthSpend` runs FIRST: the `AdAccount` aggregate rejects it for a
          // disconnected or removed account, so a disconnect racing the upstream fetch stops
          // here before any paid campaign row is written (no separate vault re-check needed).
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
  });

/**
 * Day-1 organic & paid ads analytics polling worker:
 * - Runs at most one sweep per workspace at a time in this process; an overlapping tick skips
 *   (returns an empty summary) so sweeps never stampede upstream quotas or overwrite newer
 *   snapshots / month-to-date spend with stale in-flight fetches
 * - Syncs native organic posts into `OrganicPostMetric` (respecting authoritative X `xAnalyticsOptIn` from domain `WorkspaceConnections`)
 * - Syncs Meta & Google Ads campaign snapshots with explicit attribution windows into workspace-scoped `AdCampaignSnapshot`
 * - Sums month-to-date spend per ad account and updates authoritative `AdAccount.currentMonthSpendCents`
 */
export const syncWorkspaceMetricsOnce = (
  input: WorkspaceMetricsSyncInput,
): Effect.Effect<MetricsSyncSummary, never, WorkspaceMetricsSyncServices> =>
  Effect.flatMap(TokenVault, (vault) =>
    withWorkspaceMetricsSyncSlot(
      vault,
      input.workspaceId,
      syncWorkspaceMetricsUnserialized(input),
      Effect.succeed(EMPTY_METRICS_SYNC_SUMMARY),
    ),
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
