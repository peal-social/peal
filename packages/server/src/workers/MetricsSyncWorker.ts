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
import * as Schema from "effect/Schema";
import { AdAdapterRegistry, normalizeAdCurrency } from "../adapters/ads/AdAdapter.ts";
import { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import {
  catchAndWarnWorkerFailure,
  formatTaggedError,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

export type PollingTier = "hot" | "warm" | "cool" | "frozen";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Classifies an organic post into its adaptive analytics polling cadence tier:
 * - `hot`: <= 24h (poll every 15m; ephemeral 24h Stories stay `hot` until expiry, then freeze)
 * - `warm`: <= 7d (poll every 2h)
 * - `cool`: <= 30d (poll every 12h)
 * - `frozen`: > 30d, or expired ephemeral Stories (> 24h)
 */
export const selectPollingTier = (postAgeMs: number, isEphemeralStory = false): PollingTier => {
  if (postAgeMs <= DAY_MS) {
    return "hot";
  }
  if (isEphemeralStory) {
    return "frozen";
  }
  if (postAgeMs <= 7 * DAY_MS) {
    return "warm";
  }
  if (postAgeMs <= 30 * DAY_MS) {
    return "cool";
  }
  return "frozen";
};

const MetaAppUsageSchema = Schema.fromJsonString(
  Schema.Struct({
    call_count: Schema.optionalKey(Schema.Finite),
    total_cputime: Schema.optionalKey(Schema.Finite),
    total_time: Schema.optionalKey(Schema.Finite),
  }),
);

export type MetaBackpressureAction = "normal" | "slow_down" | "pause";

export interface MetaBackpressureEvaluation {
  readonly action: MetaBackpressureAction;
  readonly maxPct: number;
}

/**
 * Evaluates Meta `X-App-Usage` JSON header utilization percentage for proactive polling backpressure:
 * - >= 85%: `"pause"` non-critical polling until quota resets
 * - >= 70%: `"slow_down"` polling concurrency
 * - < 70%: `"normal"`
 */
export const evaluateMetaUsageHeader = (
  rawHeader: string | null | undefined,
): MetaBackpressureEvaluation => {
  if (rawHeader === null || rawHeader === undefined || rawHeader.trim().length === 0) {
    return { action: "normal", maxPct: 0 };
  }
  const decoded = Schema.decodeOption(MetaAppUsageSchema)(rawHeader);
  if (decoded._tag === "None") {
    return { action: "normal", maxPct: 0 };
  }
  const maxPct = Math.max(
    decoded.value.call_count ?? 0,
    decoded.value.total_cputime ?? 0,
    decoded.value.total_time ?? 0,
  );
  if (maxPct >= 85) {
    return { action: "pause", maxPct };
  }
  if (maxPct >= 70) {
    return { action: "slow_down", maxPct };
  }
  return { action: "normal", maxPct };
};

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
          orElseWarnWorkerFailure({
            fallback: () => null,
            message: "Failed to load workspace connections view during metrics sync",
            operation: "workspace_connections_get",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        ),
        peal.WorkspaceAds.get(workspaceId, { headers }).pipe(
          orElseWarnWorkerFailure({
            fallback: () => null,
            message: "Failed to load workspace ads view during metrics sync",
            operation: "workspace_ads_get",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        ),
        vault.listWorkspaceSocialCredentials(input.workspaceId).pipe(
          orElseWarnWorkerFailure({
            fallback: () => [],
            message: "Failed to list workspace social credentials during metrics sync",
            operation: "list_social_credentials",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        ),
        vault.listWorkspaceAdCredentials(input.workspaceId).pipe(
          orElseWarnWorkerFailure({
            fallback: () => [],
            message: "Failed to list workspace ad credentials during metrics sync",
            operation: "list_ad_credentials",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        ),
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
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: stored.accountRefId,
                  message: "Failed to sync X analytics opt-in preference to token vault",
                  operation: "update_x_analytics_opt_in",
                  worker: "metrics-sync",
                  workspaceId: input.workspaceId,
                }),
              );
          }

          const adapter = socialRegistry.get(stored.platform);
          const posts = yield* adapter
            .fetchNativePosts(stored.credentials, 25, { xAnalyticsOptIn: effectiveXOptIn })
            .pipe(
              orElseWarnWorkerFailure({
                entityId: stored.accountRefId,
                fallback: () => [],
                message: `Failed to fetch native ${stored.platform} posts during metrics sync`,
                operation: "fetch_native_posts",
                worker: "metrics-sync",
                workspaceId: input.workspaceId,
              }),
            );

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
                orElseWarnWorkerFailure({
                  entityId: stored.accountRefId,
                  fallback: () => null,
                  message: "Failed to re-load workspace connections view during metrics sync",
                  operation: "workspace_connections_get",
                  worker: "metrics-sync",
                  workspaceId: input.workspaceId,
                }),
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
                const impressions = Math.max(0, Math.trunc(post.impressions ?? 0));
                const views = Math.max(0, Math.trunc(post.views ?? 0));

                const recorded = yield* peal
                  .RecordOrganicPostMetrics(
                    new RecordOrganicPostMetrics({
                      clicks: Math.max(0, Math.trunc(post.clicks ?? 0)),
                      comments: Math.max(0, Math.trunc(post.comments ?? 0)),
                      externalPostId: post.externalPostId,
                      impressions,
                      likes: Math.max(0, Math.trunc(post.likes ?? 0)),
                      metricKey: PostMetricKey.make(
                        `${stored.accountRefId}:${post.externalPostId}`,
                      ),
                      platform: post.platform,
                      postId: null,
                      publishedAt: resolvedPublishedAt,
                      saves: Math.max(0, Math.trunc(post.saves ?? 0)),
                      shares: Math.max(0, Math.trunc(post.shares ?? 0)),
                      socialAccountId: SocialAccountId.make(stored.accountRefId),
                      source: post.source,
                      syncedAt,
                      views,
                      workspaceId,
                    }),
                    { headers },
                  )
                  .pipe(Effect.result);
                if (Result.isFailure(recorded)) {
                  const formatted = formatTaggedError(recorded.failure);
                  yield* warnWorkerFailure({
                    entityId: stored.accountRefId,
                    errorTag: formatted.errorTag,
                    message: `Failed to record organic ${stored.platform} post metrics`,
                    operation: "record_organic_metrics",
                    reason: formatted.reason,
                    worker: "metrics-sync",
                    workspaceId: input.workspaceId,
                  });

                  return;
                }

                organicPostsSynced += 1;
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
          let resolvedCurrency =
            normalizeAdCurrency(storedAd.credentials.currency) ??
            normalizeAdCurrency(domainAd?.currency);

          if (resolvedCurrency === undefined && adapter.fetchAccountCurrency !== undefined) {
            const fetchedCurrency = yield* adapter
              .fetchAccountCurrency(storedAd.credentials)
              .pipe(Effect.result);
            if (Result.isFailure(fetchedCurrency)) {
              const formatted = formatTaggedError(fetchedCurrency.failure);
              yield* warnWorkerFailure({
                entityId: storedAd.accountRefId,
                errorTag: formatted.errorTag,
                message: `Failed to resolve ${storedAd.network} ad account native currency; skipping spend sync`,
                operation: "fetch_account_currency",
                reason: formatted.reason,
                worker: "metrics-sync",
                workspaceId: input.workspaceId,
              });

              return;
            }
            resolvedCurrency = normalizeAdCurrency(fetchedCurrency.success);
          }

          if (resolvedCurrency === undefined) {
            yield* warnWorkerFailure({
              entityId: storedAd.accountRefId,
              errorTag: "AdAccountCurrencyUnknown",
              message: `Skipping ${storedAd.network} ad spend sync because account native currency is unknown`,
              operation: "resolve_ad_currency",
              reason: "Account currency could not be resolved from vault, domain, or upstream API",
              worker: "metrics-sync",
              workspaceId: input.workspaceId,
            });

            return;
          }

          if (normalizeAdCurrency(storedAd.credentials.currency) !== resolvedCurrency) {
            yield* vault
              .updateAdAccountCurrency(input.workspaceId, storedAd.accountRefId, resolvedCurrency)
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: storedAd.accountRefId,
                  message: "Failed to backfill ad account native currency to token vault",
                  operation: "update_ad_account_currency",
                  worker: "metrics-sync",
                  workspaceId: input.workspaceId,
                }),
              );
          }

          const credentialsWithCurrency = {
            ...storedAd.credentials,
            currency: resolvedCurrency,
          };

          const rowsResult = yield* adapter
            .fetchCampaignSnapshots({
              attributionWindow,
              conversionAction,
              credentials: credentialsWithCurrency,
            })
            .pipe(Effect.result);

          // Never wipe authoritative monthly spend to $0 when the ad network API fails or rate-limits,
          // otherwise monthly spend cap guardrails would be bypassed on subsequent change sheets.
          if (Result.isFailure(rowsResult)) {
            const formatted = formatTaggedError(rowsResult.failure);
            yield* warnWorkerFailure({
              entityId: storedAd.accountRefId,
              errorTag: formatted.errorTag,
              message: `Failed to fetch ${storedAd.network} ad campaign snapshots; keeping prior MTD spend`,
              operation: "fetch_campaign_snapshots",
              reason: formatted.reason,
              worker: "metrics-sync",
              workspaceId: input.workspaceId,
            });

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
                currency: resolvedCurrency,
                currentMonthSpendCents: monthSpendCents,
                workspaceId,
              }),
              { headers },
            )
            .pipe(Effect.result);

          if (Result.isFailure(spendSynced)) {
            const formatted = formatTaggedError(spendSynced.failure);
            yield* warnWorkerFailure({
              entityId: storedAd.accountRefId,
              errorTag: formatted.errorTag,
              message: `Failed to sync ${storedAd.network} ad account MTD spend`,
              operation: "sync_ad_month_spend",
              reason: formatted.reason,
              worker: "metrics-sync",
              workspaceId: input.workspaceId,
            });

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
                      currency: normalizeAdCurrency(row.currency) ?? resolvedCurrency,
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
                  Effect.flatMap((recorded) => {
                    if (Result.isFailure(recorded)) {
                      const formatted = formatTaggedError(recorded.failure);

                      return warnWorkerFailure({
                        entityId: storedAd.accountRefId,
                        errorTag: formatted.errorTag,
                        message: `Failed to record ${row.network} paid campaign snapshot`,
                        operation: "record_paid_snapshot",
                        reason: formatted.reason,
                        worker: "metrics-sync",
                        workspaceId: input.workspaceId,
                      });
                    }

                    paidCampaignRowsSynced += 1;

                    return Effect.void;
                  }),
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
    orElseWarnWorkerFailure({
      fallback: () => [] as readonly string[],
      message: "Failed to list distinct token workspaces for metrics sync",
      operation: "list_token_workspaces",
      worker: "metrics-sync",
    }),
  );

  const summaries = yield* Effect.forEach(
    workspaceIds,
    (workspaceId) =>
      syncWorkspaceMetricsOnce({ workspaceId }).pipe(
        isolateWorkerItemDefect({
          fallback: () => EMPTY_METRICS_SYNC_SUMMARY,
          message: "Unexpected defect while syncing workspace metrics",
          operation: "sync_workspace_metrics",
          worker: "metrics-sync",
          workspaceId,
        }),
      ),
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
