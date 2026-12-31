import {
  AdoptAdAccountChangeLimits,
  DisconnectAdAccount,
  DisplayHandle,
  PealApi,
  PostMetricKey,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  RefreshSocialAccountProfile,
  SyncAdAccountMonthSpend,
  maxPostMetricPermalinkLength,
} from "@peal/domain";
import type { OrganicPostSource } from "@peal/domain";
import type { AttributionWindow, Iso4217Currency } from "@peal/shared/Ads";
import {
  AD_ATTRIBUTION_WINDOW_SOURCE,
  computeRoas,
  DEFAULT_AD_ATTRIBUTION_WINDOW,
  DEFAULT_AD_CONVERSION_ACTION,
  maxAdCampaignNameLength,
} from "@peal/shared/Ads";
import { OrganicPostMetricSnapshot, PaidAdDailyMetric } from "@peal/shared/Analytics";
import type { PostId, ProfileId } from "@peal/shared/Ids";
import { AdAccountId, AdCampaignId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { isXPostingUnavailableOnPlan } from "@peal/shared/Pricing";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type {
  AdAdapterError,
  AdCampaignMetricRow,
  AdCredentials,
  AdNetworkAdapter,
  DailyAdCampaignMetricRow,
} from "../adapters/ads/AdAdapter.ts";
import { AdAdapterRegistry, normalizeAdCurrency } from "../adapters/ads/AdAdapter.ts";
import type {
  NativePostMetricRow,
  OrganicMetricField,
  RefreshedSocialProfile,
} from "../adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry, organicMetricFields } from "../adapters/social/SocialAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import type { StoredSocialCredential } from "../auth/TokenVault.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { SocialServerScope } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PlatformStore } from "../db/PlatformStore.ts";
import type {
  RecordAnalyticsSnapshotInput,
  RecordAnalyticsSnapshotsResult,
} from "../db/PlatformStore.ts";
import { randomTokenHex } from "../http/HttpHelpers.ts";
import { isXTokenBilledToServer } from "../http/oauth/descriptors.ts";
import type { FindPublishedPost } from "../runtime/StoredPosts.ts";
import { StoredPosts } from "../runtime/StoredPosts.ts";
import { isIndependentBlueskyServer } from "../shared/BlueskyServers.ts";
import { cleanupStaleXDomainMetrics } from "./DomainAnalyticsRetention.ts";
import {
  forgetSocialAccountPollingState,
  newestPostAtFromPosts,
  pruneAbsentWorkspacePollingStates,
  recordSocialAccountSyncSuccess,
  shouldSyncSocialAccountNow,
} from "./SocialAccountPollingCadence.ts";
import { enqueueWorkspaceWebhookEvent } from "./WebhookEmitter.ts";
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
const PAID_DAILY_WINDOW_OFFSET_DAYS = 7;
const PAID_DAILY_BACKFILL_OFFSET_DAYS = 29;

const OrganicPostSnapshotJson = Schema.fromJsonString(OrganicPostMetricSnapshot);
const PaidAdDailyMetricJson = Schema.fromJsonString(PaidAdDailyMetric);

const UpstreamAdRevocationAuditMetadataJson = Schema.fromJsonString(
  Schema.Struct({
    initialErrorKind: Schema.String,
    network: Schema.String,
    secondOpinionErrorKind: Schema.String,
  }),
);

const isUpstreamRevocationErrorKind = (kind: string): boolean =>
  kind === "auth_expired" || kind === "permission_denied";

type AdAccountSyncCurrency =
  | { readonly currency: Iso4217Currency; readonly kind: "resolved" }
  | { readonly error: AdAdapterError; readonly kind: "fetch_failed" }
  | { readonly kind: "unknown" };

/**
 * Change limits used to be saved in the platform store and never enforced. Hands the ones an owner
 * set back then to the ad account, which enforces them. Accounts that already have limits keep
 * them.
 */
const adoptSavedChangeLimits = (input: {
  readonly accountRefId: string;
  readonly alreadyEnforced: boolean;
  readonly headers: Headers.Headers;
  readonly maybePlatformStore: Option.Option<PlatformStore["Service"]>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (input.alreadyEnforced || Option.isNone(input.maybePlatformStore)) {
      return;
    }

    const saved = yield* input.maybePlatformStore.value.getAdAccountSafety(
      input.workspaceId,
      input.accountRefId,
    );
    if (Option.isNone(saved)) {
      return;
    }

    const { learningPhaseWarnDeltaPct, max24hBudgetDeltaPct, maxCampaignsCreatedPer24h } =
      saved.value;
    yield* input.peal.AdoptAdAccountChangeLimits(
      new AdoptAdAccountChangeLimits({
        adAccountId: AdAccountId.make(input.accountRefId),
        changeLimits: {
          learningPhaseWarnDeltaPct,
          max24hBudgetDeltaPct,
          maxCampaignsCreatedPer24h,
        },
        workspaceId: input.workspaceId,
      }),
      { headers: input.headers },
    );
  }).pipe(
    catchAndWarnWorkerFailure({
      entityId: input.accountRefId,
      message: "Failed to hand saved ad change limits to the ad account",
      operation: "adopt_ad_change_limits",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );

const resolveAdAccountSyncCurrency = (input: {
  readonly accountRefId: string;
  readonly adapter: AdNetworkAdapter;
  readonly credentials: AdCredentials;
  readonly domainCurrency: string | undefined;
  readonly network: string;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: string;
}): Effect.Effect<AdAccountSyncCurrency> =>
  Effect.gen(function* () {
    let resolvedCurrency =
      normalizeAdCurrency(input.credentials.currency) ?? normalizeAdCurrency(input.domainCurrency);

    if (resolvedCurrency === undefined && input.adapter.fetchAccountCurrency !== undefined) {
      const fetchedCurrency = yield* input.adapter
        .fetchAccountCurrency(input.credentials)
        .pipe(Effect.result);
      if (Result.isFailure(fetchedCurrency)) {
        return { error: fetchedCurrency.failure, kind: "fetch_failed" as const };
      }
      resolvedCurrency = normalizeAdCurrency(fetchedCurrency.success);
    }

    if (resolvedCurrency === undefined) {
      yield* warnWorkerFailure({
        entityId: input.accountRefId,
        errorTag: "AdAccountCurrencyUnknown",
        message: `Skipping ${input.network} ad spend sync because account native currency is unknown`,
        operation: "resolve_ad_currency",
        reason: "Account currency could not be resolved from vault, domain, or upstream API",
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      });

      return { kind: "unknown" as const };
    }

    if (normalizeAdCurrency(input.credentials.currency) !== resolvedCurrency) {
      yield* input.vault
        .updateAdAccountCurrency({
          workspaceId: input.workspaceId,
          adAccountId: input.accountRefId,
          currency: resolvedCurrency,
        })
        .pipe(
          catchAndWarnWorkerFailure({
            entityId: input.accountRefId,
            message: "Failed to backfill ad account native currency to token vault",
            operation: "update_ad_account_currency",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        );
    }

    return { currency: resolvedCurrency, kind: "resolved" as const };
  });

/** This month's results per campaign, and everything the account spent, deleted campaigns included. */
const fetchMonthResults = Effect.fnUntraced(function* (
  adapter: AdNetworkAdapter,
  input: Parameters<AdNetworkAdapter["fetchCampaignSnapshots"]>[0],
) {
  const rows = yield* adapter.fetchCampaignSnapshots(input);
  if (adapter.fetchMonthSpend === undefined) {
    const monthSpendCents = rows.reduce(
      (total, row) => total + clampNonNegInt(row.spendUsdCents),
      0,
    );

    return { monthSpendCents, rows };
  }

  const monthSpend = yield* adapter.fetchMonthSpend(input.credentials);

  return { monthSpendCents: clampNonNegInt(monthSpend), rows };
});

const recordDomainPaidCampaignSnapshots = (input: {
  readonly accountRefId: string;
  readonly adAccountId: AdAccountId;
  readonly headers: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly resolvedCurrency: Iso4217Currency;
  readonly rows: readonly AdCampaignMetricRow[];
  readonly syncedAt: DateTime.Utc;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  Effect.gen(function* () {
    let syncedCount = 0;

    yield* Effect.forEach(
      input.rows,
      (row) =>
        Schema.decodeEffect(AdCampaignId)(row.externalCampaignId).pipe(
          Effect.flatMap((campaignId) =>
            input.peal.RecordPaidCampaignSnapshot(
              new RecordPaidCampaignSnapshot({
                row: {
                  adAccountId: input.adAccountId,
                  ...(row.allConversions !== undefined
                    ? { allConversions: clampNullableFinite(row.allConversions) }
                    : {}),
                  attributionWindow: row.attributionWindow,
                  attributionWindowSource:
                    row.attributionWindowSource ?? AD_ATTRIBUTION_WINDOW_SOURCE[row.network],
                  ...(row.budgetLevel !== undefined ? { budgetLevel: row.budgetLevel } : {}),
                  campaignId,
                  campaignName: row.campaignName.slice(0, maxAdCampaignNameLength),
                  ...(row.campaignStatus !== undefined
                    ? { campaignStatus: row.campaignStatus }
                    : {}),
                  clicks: clampNonNegInt(row.clicks),
                  conversionAction: row.conversionAction,
                  conversionValueCents: clampNullableInt(row.conversionValueUsdCents),
                  conversions: clampNullableFinite(row.conversions) ?? 0,
                  currency: normalizeAdCurrency(row.currency) ?? input.resolvedCurrency,
                  ...(row.dailyBudgetCents !== undefined
                    ? { dailyBudgetCents: clampNullableInt(row.dailyBudgetCents) }
                    : {}),
                  impressions: clampNonNegInt(row.impressions),
                  linkedPostId: null,
                  network: row.network,
                  spendCents: clampNonNegInt(row.spendUsdCents),
                },
                syncedAt: input.syncedAt,
                workspaceId: input.workspaceId,
              }),
              { headers: input.headers },
            ),
          ),
          Effect.result,
          Effect.flatMap((recorded) => {
            if (Result.isFailure(recorded)) {
              const formatted = formatTaggedError(recorded.failure);

              return warnWorkerFailure({
                entityId: input.accountRefId,
                errorTag: formatted.errorTag,
                message: `Failed to record ${row.network} paid campaign snapshot`,
                operation: "record_paid_snapshot",
                reason: formatted.reason,
                worker: "metrics-sync",
                workspaceId: input.workspaceId,
              });
            }

            syncedCount += 1;

            return Effect.void;
          }),
        ),
      { concurrency: 8, discard: true },
    );

    return syncedCount;
  });

/**
 * TikTok Ads tokens do not expire on their own; they fail when the advertiser cancels access.
 * Double-check with `secondOpinion` (a separate endpoint/permission) before disconnecting
 * the account, deleting the token, and recording a `connection.ads.revoked_upstream` audit event.
 * Never runs on Meta or Google (whose tokens expire normally) or on rate limits / outages.
 */
const handleTikTokUpstreamRevocation = (input: {
  readonly accountRefId: string;
  readonly credentials: AdCredentials;
  readonly headers: Headers.Headers;
  readonly initialError: AdAdapterError;
  readonly maybeOperationalStore: Option.Option<OperationalStore["Service"]>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly secondOpinion:
    | ((credentials: AdCredentials) => Effect.Effect<unknown, AdAdapterError>)
    | undefined;
  readonly syncedAtIso: string;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (
      !isUpstreamRevocationErrorKind(input.initialError.kind) ||
      input.secondOpinion === undefined
    ) {
      return false;
    }

    const secondOpinion = yield* input.secondOpinion(input.credentials).pipe(Effect.result);

    if (
      Result.isSuccess(secondOpinion) ||
      !isUpstreamRevocationErrorKind(secondOpinion.failure.kind)
    ) {
      return false;
    }

    // A reconnect during this sweep replaces the token. Never disconnect over a stale one.
    const maybeCurrentCredential = yield* input.vault
      .getAdCredential(input.accountRefId, { workspaceId: input.workspaceId })
      .pipe(Effect.option);
    if (
      Option.isNone(maybeCurrentCredential) ||
      Redacted.value(maybeCurrentCredential.value.credentials.accessToken) !==
        Redacted.value(input.credentials.accessToken)
    ) {
      return false;
    }

    const disconnected = yield* input.peal
      .DisconnectAdAccount(
        new DisconnectAdAccount({
          adAccountId: AdAccountId.make(input.accountRefId),
          workspaceId: input.workspaceId,
        }),
        { headers: input.headers },
      )
      .pipe(Effect.result);

    if (Result.isFailure(disconnected)) {
      const formatted = formatTaggedError(disconnected.failure);
      if (formatted.errorTag !== "AdAccountNotFound") {
        yield* warnWorkerFailure({
          entityId: input.accountRefId,
          errorTag: formatted.errorTag,
          message:
            "Failed to disconnect TikTok ad account after upstream revocation; keeping token to retry on next sync",
          operation: "disconnect_revoked_tiktok_ad_account",
          reason: formatted.reason,
          worker: "metrics-sync",
          workspaceId: input.workspaceId,
        });

        return false;
      }
    }

    yield* input.vault.deleteCredential(input.workspaceId, input.accountRefId).pipe(
      catchAndWarnWorkerFailure({
        entityId: input.accountRefId,
        message: "Failed to delete TikTok ad credential after upstream revocation",
        operation: "delete_revoked_tiktok_ad_credential",
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      }),
    );

    if (Option.isSome(input.maybeOperationalStore)) {
      const metadataJson = yield* Schema.encodeEffect(UpstreamAdRevocationAuditMetadataJson)({
        initialErrorKind: input.initialError.kind,
        network: "tiktok",
        secondOpinionErrorKind: secondOpinion.failure.kind,
      }).pipe(Effect.orElseSucceed(() => "{}"));

      yield* input.maybeOperationalStore.value
        .recordAuditEvent({
          action: "connection.ads.revoked_upstream",
          actorId: "system:metrics-sync-worker",
          actorKind: "system",
          actorLabel: "Metrics Sync Worker",
          category: "connections",
          createdAtIso: input.syncedAtIso,
          id: `aud_tiktok_revoked_${randomTokenHex(8)}`,
          ipAddress: "metrics-sync-worker",
          metadataJson,
          targetId: input.accountRefId,
          workspaceId: input.workspaceId,
        })
        .pipe(
          catchAndWarnWorkerFailure({
            entityId: input.accountRefId,
            message: "Failed to record upstream TikTok ad revocation audit event",
            operation: "record_tiktok_revocation_audit_event",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        );
    }

    yield* Effect.logInfo(
      "Disconnected TikTok ad account after confirmed upstream revocation",
    ).pipe(
      Effect.annotateLogs({
        entityId: input.accountRefId,
        initialErrorKind: input.initialError.kind,
        network: "tiktok",
        secondOpinionErrorKind: secondOpinion.failure.kind,
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      }),
    );

    return true;
  });

const formatUtcDay = (epochMs: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(epochMs)).slice(0, 10);

const computePaidDailyRange = (nowMs: number, hasExistingPaidRows: boolean) => {
  const until = formatUtcDay(nowMs);
  const finalizedCutoffDay = formatUtcDay(nowMs - PAID_DAILY_WINDOW_OFFSET_DAYS * DAY_MS);
  const since = hasExistingPaidRows
    ? finalizedCutoffDay
    : formatUtcDay(nowMs - PAID_DAILY_BACKFILL_OFFSET_DAYS * DAY_MS);

  return { finalizedCutoffDay, since, until };
};

const isFiniteNumber = (value: number | null | undefined): value is number =>
  Predicate.isNumber(value) && Number.isFinite(value);

const clampNullableInt = (value: number | null | undefined): number | null =>
  isFiniteNumber(value) ? Math.max(0, Math.trunc(value)) : null;

const clampNonNegInt = (value: number | null | undefined): number => clampNullableInt(value) ?? 0;

const clampNullableFinite = (value: number | null | undefined): number | null =>
  isFiniteNumber(value) ? Math.max(0, value) : null;

const EMPTY_SNAPSHOT_WRITE: RecordAnalyticsSnapshotsResult = {
  latestSeq: null,
  written: 0,
};

interface PaidDailySnapshotWriteResult {
  readonly latestSeq: number;
  readonly since: string;
  readonly until: string;
  readonly written: number;
}

interface AnalyticsWindow {
  readonly since: string;
  readonly until: string;
}

interface PaidSweepWriteState {
  readonly latestSeq: number;
  readonly window: AnalyticsWindow;
}

const mergeAnalyticsWindow = (
  current: AnalyticsWindow | null,
  next: AnalyticsWindow,
): AnalyticsWindow => {
  if (current === null) {
    return next;
  }

  return {
    since: next.since < current.since ? next.since : current.since,
    until: next.until > current.until ? next.until : current.until,
  };
};

const mergeOrganicLatestSeq = (
  current: number | null,
  write: RecordAnalyticsSnapshotsResult,
): number | null => {
  if (write.written === 0 || write.latestSeq === null) {
    return current;
  }

  return current === null ? write.latestSeq : Math.max(current, write.latestSeq);
};

const mergePaidSweepWrite = (
  current: PaidSweepWriteState | null,
  write: PaidDailySnapshotWriteResult | null,
): PaidSweepWriteState | null => {
  if (write === null) {
    return current;
  }

  const nextWindow = mergeAnalyticsWindow(current?.window ?? null, {
    since: write.since,
    until: write.until,
  });

  return {
    latestSeq: current === null ? write.latestSeq : Math.max(current.latestSeq, write.latestSeq),
    window: nextWindow,
  };
};

const recordSnapshotsSafely = (input: {
  readonly defectMessage: string;
  readonly entityId: string;
  readonly failureMessage: string;
  readonly operation: string;
  readonly platformStore: PlatformStore["Service"];
  readonly rows: readonly RecordAnalyticsSnapshotInput[];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<RecordAnalyticsSnapshotsResult> => {
  if (Array.isReadonlyArrayEmpty(input.rows)) {
    return Effect.succeed(EMPTY_SNAPSHOT_WRITE);
  }

  return Effect.suspend(() =>
    input.platformStore.recordAnalyticsSnapshots(input.workspaceId, input.rows),
  ).pipe(
    orElseWarnWorkerFailure({
      entityId: input.entityId,
      fallback: () => EMPTY_SNAPSHOT_WRITE,
      message: input.failureMessage,
      operation: input.operation,
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
    isolateWorkerItemDefect({
      entityId: input.entityId,
      fallback: () => EMPTY_SNAPSHOT_WRITE,
      message: input.defectMessage,
      operation: input.operation,
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );
};

const emitAnalyticsSyncedWebhook = (input: {
  readonly deltaSeq: number;
  readonly kind: "organicPost" | "adCampaign";
  readonly maybeOperationalStore: Option.Option<OperationalStore["Service"]>;
  readonly scope: "organic" | "paid";
  readonly syncedAt: DateTime.Utc;
  readonly window?: AnalyticsWindow;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<void> => {
  if (Option.isNone(input.maybeOperationalStore)) {
    return Effect.void;
  }

  const operationalStore = input.maybeOperationalStore.value;
  const deltaCursor = String(input.deltaSeq);
  const subjectId = `${input.workspaceId}_${input.kind}`;

  return Effect.suspend(() =>
    enqueueWorkspaceWebhookEvent({
      event: {
        data: {
          deltaCursor,
          kind: input.kind,
          scope: input.scope,
          syncedAt: input.syncedAt,
          ...(input.window !== undefined ? { window: input.window } : {}),
        },
        type: "analytics.synced",
      },
      eventIdentity: `cursor_${deltaCursor}`,
      occurredAt: input.syncedAt,
      subjectId,
      workspaceId: input.workspaceId,
    }).pipe(Effect.provideService(OperationalStore, operationalStore)),
  ).pipe(
    catchAndWarnWorkerFailure({
      entityId: subjectId,
      message: `Failed to enqueue analytics.synced webhook for ${input.kind}`,
      operation: "emit_analytics_synced_webhook",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
    isolateWorkerItemDefect({
      entityId: subjectId,
      fallback: () => undefined,
      message: `Unexpected defect while enqueuing analytics.synced webhook for ${input.kind}`,
      operation: "emit_analytics_synced_webhook",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );
};

const emitSweepAnalyticsWebhooks = (input: {
  readonly maybeOperationalStore: Option.Option<OperationalStore["Service"]>;
  readonly organicLatestSeq: number | null;
  readonly paidSweepWrite: PaidSweepWriteState | null;
  readonly syncedAt: DateTime.Utc;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (input.organicLatestSeq !== null) {
      yield* emitAnalyticsSyncedWebhook({
        deltaSeq: input.organicLatestSeq,
        kind: "organicPost",
        maybeOperationalStore: input.maybeOperationalStore,
        scope: "organic",
        syncedAt: input.syncedAt,
        workspaceId: input.workspaceId,
      });
    }

    if (input.paidSweepWrite !== null) {
      yield* emitAnalyticsSyncedWebhook({
        deltaSeq: input.paidSweepWrite.latestSeq,
        kind: "adCampaign",
        maybeOperationalStore: input.maybeOperationalStore,
        scope: "paid",
        syncedAt: input.syncedAt,
        window: input.paidSweepWrite.window,
        workspaceId: input.workspaceId,
      });
    }
  });

const persistDailyPaidSnapshots = (input: {
  readonly accountRefId: string;
  readonly adAccountId: AdAccountId;
  readonly finalizedCutoffDay: string;
  readonly network: string;
  readonly platformStore: PlatformStore["Service"];
  readonly resolvedCurrency: Iso4217Currency;
  readonly rows: readonly DailyAdCampaignMetricRow[];
  readonly syncedAt: DateTime.Utc;
  readonly syncedAtIso: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<RecordAnalyticsSnapshotsResult> =>
  Effect.gen(function* () {
    const snapshotRows: RecordAnalyticsSnapshotInput[] = [];

    for (const row of input.rows) {
      const impressions = clampNonNegInt(row.impressions);
      const clicks = clampNonNegInt(row.clicks);
      const spendMinorUnits = clampNonNegInt(row.spendMinorUnits);
      const conversions = clampNullableFinite(row.conversions) ?? 0;
      const conversionValueMinorUnits = clampNullableInt(row.conversionValueMinorUnits);
      const reach = clampNullableInt(row.reach);
      const ctr = impressions > 0 ? clicks / impressions : null;
      const cpcMinorUnits = clicks > 0 ? Math.round(spendMinorUnits / clicks) : null;
      const cpmMinorUnits =
        impressions > 0 ? Math.round((spendMinorUnits * 1000) / impressions) : null;
      const roas = computeRoas(conversionValueMinorUnits, spendMinorUnits);
      const currency = normalizeAdCurrency(row.currency) ?? input.resolvedCurrency;

      const encoded = yield* Schema.decodeEffect(AdCampaignId)(row.externalCampaignId).pipe(
        Effect.flatMap((campaignId) =>
          Schema.encodeEffect(PaidAdDailyMetricJson)({
            adAccountId: input.adAccountId,
            adId: null,
            adSetId: null,
            ...(row.allConversions !== undefined
              ? { allConversions: clampNullableFinite(row.allConversions) }
              : {}),
            attributionWindow: row.attributionWindow,
            attributionWindowSource:
              row.attributionWindowSource ?? AD_ATTRIBUTION_WINDOW_SOURCE[row.network],
            ...(row.budgetLevel !== undefined ? { budgetLevel: row.budgetLevel } : {}),
            campaignId,
            campaignName: row.campaignName.slice(0, maxAdCampaignNameLength),
            ...(row.campaignStatus !== undefined ? { campaignStatus: row.campaignStatus } : {}),
            clicks,
            conversionAction: row.conversionAction,
            conversionValueMinorUnits,
            conversions,
            cpcMinorUnits,
            cpmMinorUnits,
            ctr,
            currency,
            ...(row.dailyBudgetCents !== undefined
              ? { dailyBudgetCents: clampNullableInt(row.dailyBudgetCents) }
              : {}),
            day: row.day,
            impressions,
            isFinalized: row.day <= input.finalizedCutoffDay,
            linkedPostId: null,
            nativeBoostPostRef: null,
            network: row.network,
            organizationId: input.workspaceId,
            profileId: null,
            reach,
            roas,
            scope: "paid",
            spendMinorUnits,
            syncedAt: input.syncedAt,
          }),
        ),
        Effect.result,
      );

      if (Result.isFailure(encoded)) {
        const formatted = formatTaggedError(encoded.failure);
        yield* warnWorkerFailure({
          entityId: input.accountRefId,
          errorTag: formatted.errorTag,
          message: `Skipping invalid daily ${input.network} paid analytics snapshot row`,
          operation: "record_paid_analytics_snapshots",
          reason: formatted.reason,
          worker: "metrics-sync",
          workspaceId: input.workspaceId,
        });
        continue;
      }

      snapshotRows.push({
        adAccountId: input.accountRefId,
        connectionId: null,
        entityKey: `${input.accountRefId}:${row.externalCampaignId}:${row.day}`,
        payloadJson: encoded.success,
        platformOrNetwork: row.network,
        profileId: null,
        scope: "paid_ad",
        snapshotDate: row.day,
        syncedAt: input.syncedAtIso,
      });
    }

    return yield* recordSnapshotsSafely({
      defectMessage: `Unexpected defect while recording daily ${input.network} paid analytics snapshots`,
      entityId: input.accountRefId,
      failureMessage: `Failed to record daily ${input.network} paid analytics snapshots`,
      operation: "record_paid_analytics_snapshots",
      platformStore: input.platformStore,
      rows: snapshotRows,
      workspaceId: input.workspaceId,
    });
  });

const syncAccountDailyPaidSnapshots = (input: {
  readonly accountRefId: string;
  readonly adAccountId: AdAccountId;
  readonly adapter: AdNetworkAdapter;
  readonly attributionWindow: AttributionWindow;
  readonly conversionAction: string;
  readonly credentials: AdCredentials;
  readonly maybePlatformStore: Option.Option<PlatformStore["Service"]>;
  readonly network: string;
  readonly nowMs: number;
  readonly resolvedCurrency: Iso4217Currency;
  readonly syncedAt: DateTime.Utc;
  readonly syncedAtIso: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<PaidDailySnapshotWriteResult | null> =>
  Effect.gen(function* () {
    const fetchDaily = input.adapter.fetchDailyCampaignMetrics;
    if (Option.isNone(input.maybePlatformStore) || fetchDaily === undefined) {
      return null;
    }

    const platformStore = input.maybePlatformStore.value;
    const existingPage = yield* Effect.suspend(() =>
      platformStore.listAnalyticsSnapshots({
        adAccountId: input.accountRefId,
        limit: 1,
        scope: "paid_ad",
        workspaceId: input.workspaceId,
      }),
    ).pipe(
      orElseWarnWorkerFailure({
        entityId: input.accountRefId,
        fallback: () => null,
        message: `Failed to check existing ${input.network} paid analytics snapshots; defaulting to 8-day window`,
        operation: "list_paid_analytics_snapshots",
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: input.accountRefId,
        fallback: () => null,
        message: `Unexpected defect while checking existing ${input.network} paid analytics snapshots; defaulting to 8-day window`,
        operation: "list_paid_analytics_snapshots",
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      }),
    );

    const hasExistingPaidRows = existingPage === null || existingPage.items.length > 0;
    const range = computePaidDailyRange(input.nowMs, hasExistingPaidRows);

    const dailyRows = yield* Effect.suspend(() =>
      fetchDaily({
        attributionWindow: input.attributionWindow,
        conversionAction: input.conversionAction,
        credentials: input.credentials,
        since: range.since,
        until: range.until,
      }),
    ).pipe(
      orElseWarnWorkerFailure({
        entityId: input.accountRefId,
        fallback: () => null,
        message: `Failed to fetch daily ${input.network} paid campaign metrics`,
        operation: "fetch_daily_paid_metrics",
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: input.accountRefId,
        fallback: () => null,
        message: `Unexpected defect while fetching daily ${input.network} paid campaign metrics`,
        operation: "fetch_daily_paid_metrics",
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      }),
    );

    if (dailyRows === null || dailyRows.length === 0) {
      return null;
    }

    const writeResult = yield* persistDailyPaidSnapshots({
      accountRefId: input.accountRefId,
      adAccountId: input.adAccountId,
      finalizedCutoffDay: range.finalizedCutoffDay,
      network: input.network,
      platformStore,
      resolvedCurrency: input.resolvedCurrency,
      rows: dailyRows,
      syncedAt: input.syncedAt,
      syncedAtIso: input.syncedAtIso,
      workspaceId: input.workspaceId,
    });

    if (writeResult.written === 0 || writeResult.latestSeq === null) {
      return null;
    }

    return {
      latestSeq: writeResult.latestSeq,
      since: range.since,
      until: range.until,
      written: writeResult.written,
    };
  });

type OrganicCounts = Readonly<Record<OrganicMetricField, number | null>>;
type StoredCounts = { readonly [Field in OrganicMetricField]?: number | null };

/** A post as the network returned it, completed with what Peal knows and stored before. */
interface ReconciledPost {
  readonly caption: string | null;
  readonly counts: OrganicCounts;
  readonly externalPostId: string;
  readonly permalink: string | null;
  readonly platform: SocialPlatform;
  readonly postId: PostId | null;
  readonly publishedAt: DateTime.Utc;
  readonly source: OrganicPostSource;
}

const pickMerged = ({
  failedFields,
  field,
  incoming,
  prior,
}: {
  readonly failedFields: ReadonlySet<OrganicMetricField>;
  readonly field: OrganicMetricField;
  readonly incoming: StoredCounts;
  readonly prior: StoredCounts;
}): number | null => {
  const value = failedFields.has(field) ? prior[field] : incoming[field];

  return field === "completionRate" ? clampNullableFinite(value) : clampNullableInt(value);
};

const mergeCounts = (post: NativePostMetricRow, prior: StoredCounts): OrganicCounts => {
  const failedFields = new Set(post.failedMetricFields);
  const merged = (field: OrganicMetricField): number | null =>
    pickMerged({ failedFields, field, incoming: post, prior });

  return {
    avgWatchTimeMs: merged("avgWatchTimeMs"),
    clicks: merged("clicks"),
    comments: merged("comments"),
    completionRate: merged("completionRate"),
    impressions: merged("impressions"),
    likes: merged("likes"),
    quotes: merged("quotes"),
    reach: merged("reach"),
    saves: merged("saves"),
    shares: merged("shares"),
    views: merged("views"),
    watchTimeMs: merged("watchTimeMs"),
  };
};

const hasFailedFields = ({ failedMetricFields = [] }: NativePostMetricRow): boolean =>
  Array.isReadonlyArrayNonEmpty(failedMetricFields);

/** Whether this read brought any number, so that there is something to store. */
const hasFreshCounts = (post: NativePostMetricRow): boolean => {
  const failedFields = new Set(post.failedMetricFields);

  return (
    !hasFailedFields(post) ||
    organicMetricFields.some((field) => !failedFields.has(field) && isFiniteNumber(post[field]))
  );
};

const MAX_CAPTION_LENGTH = 160;

/** PostgreSQL refuses JSON with a NUL or half of a surrogate pair, and the whole batch with it. */
const captionOf = (text: string | null | undefined): string | null => {
  const caption = (text ?? "")
    .replaceAll("\0", "")
    .trim()
    .slice(0, MAX_CAPTION_LENGTH)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .toWellFormed();

  return caption.length > 0 ? caption : null;
};

const permalinkOf = (permalink: string): string | null =>
  /^https?:\/\//u.test(permalink) && permalink.length <= maxPostMetricPermalinkLength
    ? permalink
    : null;

/** An adapter gives the time of the read when the network sent no date, which is no date at all. */
const publishedAtOf = (post: NativePostMetricRow, nowMs: number): Option.Option<DateTime.Utc> =>
  pipe(
    DateTime.make(post.publishedAtIso),
    Option.map(DateTime.toUtc),
    Option.filter((publishedAt) => DateTime.toEpochMillis(publishedAt) < nowMs),
  );

type OrganicAnalyticsView = NonNullable<
  Effect.Success<ReturnType<(typeof PealApi.Client)["Service"]["WorkspaceOrganicAnalytics"]["get"]>>
>;

const loadOrganicAnalyticsView = (input: {
  readonly accountRefId: string;
  readonly headers: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<OrganicAnalyticsView | null> =>
  Effect.suspend(() =>
    input.peal.WorkspaceOrganicAnalytics.get(input.workspaceId, { headers: input.headers }),
  ).pipe(
    orElseWarnWorkerFailure({
      entityId: input.accountRefId,
      fallback: () => null,
      message: "Failed to load workspace organic analytics view during metrics sync",
      operation: "workspace_organic_analytics_get",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
    isolateWorkerItemDefect({
      entityId: input.accountRefId,
      fallback: () => null,
      message:
        "Unexpected defect while loading workspace organic analytics view during metrics sync",
      operation: "workspace_organic_analytics_get",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );

/** The stored numbers of the posts whose read failed in part, or `null` when they can't be read. */
const loadPriorCounts = (input: {
  readonly accountRefId: string;
  readonly platformStore: PlatformStore["Service"];
  readonly posts: readonly NativePostMetricRow[];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<ReadonlyMap<string, StoredCounts> | null> => {
  if (Array.isReadonlyArrayEmpty(input.posts)) {
    return Effect.succeed(new Map());
  }

  return Effect.suspend(() =>
    input.platformStore.getLatestOrganicPostSnapshotsByKeys({
      connectionId: input.accountRefId,
      platformPostIds: input.posts.map((post) => post.externalPostId),
      workspaceId: input.workspaceId,
    }),
  ).pipe(
    Effect.map((rows) =>
      pipe(
        rows,
        Array.map((row) => Schema.decodeOption(OrganicPostSnapshotJson)(row.payloadJson)),
        Array.getSomes,
        Array.map((snapshot): readonly [string, StoredCounts] => [
          snapshot.platformPostId,
          snapshot,
        ]),
        (entries) => new Map(entries),
      ),
    ),
    orElseWarnWorkerFailure({
      entityId: input.accountRefId,
      fallback: () => null,
      message: "Failed to load stored organic post numbers during metrics sync",
      operation: "latest_organic_snapshots_get",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
    isolateWorkerItemDefect({
      entityId: input.accountRefId,
      fallback: () => null,
      message: "Unexpected defect while loading stored organic post numbers during metrics sync",
      operation: "latest_organic_snapshots_get",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );
};

const loadPublishedPostFinder = (input: {
  readonly accountRefId: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<FindPublishedPost> =>
  Effect.gen(function* () {
    const maybeStoredPosts = yield* Effect.serviceOption(StoredPosts);
    if (Option.isNone(maybeStoredPosts)) {
      return () => Option.none();
    }

    return yield* maybeStoredPosts.value.publishedPostFinder(input.workspaceId);
  }).pipe(
    isolateWorkerItemDefect({
      entityId: input.accountRefId,
      fallback: (): FindPublishedPost => () => Option.none(),
      message: "Unexpected defect while matching synced posts with Peal posts",
      operation: "published_posts_read",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );

/**
 * Completes the fetched posts with their Peal post and with the numbers that could not be read this
 * time. A post is left out when nothing new was read, or when its stored numbers can't be: writing
 * it would replace good numbers with none.
 */
const reconcileOrganicPosts = (input: {
  readonly accountRefId: string;
  readonly maybePlatformStore: Option.Option<PlatformStore["Service"]>;
  readonly nowMs: number;
  readonly organicView: OrganicAnalyticsView | null;
  readonly platform: SocialPlatform;
  readonly posts: readonly NativePostMetricRow[];
  readonly syncedAt: DateTime.Utc;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<readonly ReconciledPost[]> =>
  Effect.gen(function* () {
    const incompletePosts = input.posts.filter(hasFailedFields);
    if (Array.isReadonlyArrayNonEmpty(incompletePosts)) {
      yield* warnWorkerFailure({
        entityId: input.accountRefId,
        errorTag: "InsightsNotRead",
        message: `Kept the stored numbers of ${input.platform} posts whose insights could not be read`,
        operation: "fetch_post_insights",
        reason: `${incompletePosts.length} of ${input.posts.length} posts`,
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      });
    }

    const snapshotCounts = Option.isSome(input.maybePlatformStore)
      ? yield* loadPriorCounts({
          accountRefId: input.accountRefId,
          platformStore: input.maybePlatformStore.value,
          posts: incompletePosts,
          workspaceId: input.workspaceId,
        })
      : null;
    const findPublishedPost = yield* loadPublishedPostFinder(input);

    const isPriorKnown = snapshotCounts !== null || input.organicView !== null;

    return input.posts
      .filter((post) => hasFreshCounts(post) && (isPriorKnown || !hasFailedFields(post)))
      .map((post): ReconciledPost => {
        const listed =
          input.organicView?.organicPosts[`${input.accountRefId}:${post.externalPostId}`];
        const published = Option.getOrNull(
          findPublishedPost({
            permalink: post.permalink,
            platformPostId: post.externalPostId,
            socialAccountId: input.accountRefId,
          }),
        );

        return {
          caption:
            captionOf(published?.title) ??
            captionOf(published?.previewText) ??
            captionOf(post.caption),
          // A snapshot comes first: the view may still hold `0` for a number nobody reported.
          counts: mergeCounts(post, snapshotCounts?.get(post.externalPostId) ?? listed ?? {}),
          externalPostId: post.externalPostId,
          permalink: permalinkOf(post.permalink),
          platform: post.platform,
          postId: published?.postId ?? null,
          publishedAt: Option.getOrElse(
            publishedAtOf(post, input.nowMs),
            () => published?.publishedAt ?? listed?.publishedAt ?? input.syncedAt,
          ),
          source: published === null ? post.source : "peal",
        };
      });
  });

const persistOrganicPostSnapshots = (input: {
  readonly accountRefId: string;
  readonly nowMs: number;
  readonly platform: string;
  readonly platformStore: PlatformStore["Service"];
  readonly posts: readonly ReconciledPost[];
  readonly profileId: ProfileId | null;
  readonly snapshotDate: string;
  readonly syncedAt: DateTime.Utc;
  readonly syncedAtIso: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<RecordAnalyticsSnapshotsResult> =>
  Effect.gen(function* () {
    const snapshotRows: RecordAnalyticsSnapshotInput[] = [];
    for (const post of input.posts) {
      const postAgeMs = Math.max(0, input.nowMs - DateTime.toEpochMillis(post.publishedAt));
      const encoded = yield* Schema.encodeEffect(OrganicPostSnapshotJson)({
        ...post.counts,
        caption: post.caption,
        connectionId: SocialAccountId.make(input.accountRefId),
        granularity: "lifetime",
        isFinalized: selectPollingTier(postAgeMs) === "frozen",
        organizationId: input.workspaceId,
        permalink: post.permalink,
        platform: post.platform,
        platformPostId: post.externalPostId,
        postId: post.postId,
        profileId: input.profileId,
        publishedAt: post.publishedAt,
        scope: "organic",
        snapshotDate: input.snapshotDate,
        syncedAt: input.syncedAt,
      }).pipe(Effect.result);

      if (Result.isFailure(encoded)) {
        const formatted = formatTaggedError(encoded.failure);
        yield* warnWorkerFailure({
          entityId: input.accountRefId,
          errorTag: formatted.errorTag,
          message: `Skipping invalid organic ${input.platform} analytics snapshot row`,
          operation: "record_analytics_snapshots",
          reason: formatted.reason,
          worker: "metrics-sync",
          workspaceId: input.workspaceId,
        });
        continue;
      }

      snapshotRows.push({
        adAccountId: null,
        connectionId: input.accountRefId,
        entityKey: `${input.accountRefId}:${post.externalPostId}:${input.snapshotDate}`,
        payloadJson: encoded.success,
        platformOrNetwork: post.platform,
        profileId: input.profileId,
        scope: "organic_post",
        snapshotDate: input.snapshotDate,
        syncedAt: input.syncedAtIso,
      });
    }

    return yield* recordSnapshotsSafely({
      defectMessage: `Unexpected defect while recording organic ${input.platform} analytics snapshots`,
      entityId: input.accountRefId,
      failureMessage: `Failed to record organic ${input.platform} analytics snapshots`,
      operation: "record_analytics_snapshots",
      platformStore: input.platformStore,
      rows: snapshotRows,
      workspaceId: input.workspaceId,
    });
  });

const cleanupStaleXSnapshots = (input: {
  readonly accountRefId: string;
  readonly platformPostIds: readonly string[];
  readonly platformStore: PlatformStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<void> =>
  Effect.suspend(() =>
    input.platformStore.deleteAnalyticsSnapshotsNotIn({
      connectionId: input.accountRefId,
      platformPostIds: input.platformPostIds,
      workspaceId: input.workspaceId,
    }),
  ).pipe(
    catchAndWarnWorkerFailure({
      entityId: input.accountRefId,
      message: "Failed to delete stale X organic analytics snapshots",
      operation: "delete_stale_analytics_snapshots",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
    isolateWorkerItemDefect({
      entityId: input.accountRefId,
      fallback: () => undefined,
      message: "Unexpected defect while deleting stale X organic analytics snapshots",
      operation: "delete_stale_analytics_snapshots",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );

const syncAccountOrganicSnapshots = (input: {
  readonly accountRefId: string;
  readonly maybePlatformStore: Option.Option<PlatformStore["Service"]>;
  readonly nowMs: number;
  readonly platform: string;
  /** Every post the network returned, those left out of `posts` included. */
  readonly platformPostIds: readonly string[];
  readonly posts: readonly ReconciledPost[];
  readonly profileId: ProfileId | null;
  readonly snapshotDate: string;
  readonly syncedAt: DateTime.Utc;
  readonly syncedAtIso: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<RecordAnalyticsSnapshotsResult> =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybePlatformStore)) {
      return EMPTY_SNAPSHOT_WRITE;
    }

    const platformStore = input.maybePlatformStore.value;
    const writeResult = yield* persistOrganicPostSnapshots({
      accountRefId: input.accountRefId,
      nowMs: input.nowMs,
      platform: input.platform,
      platformStore,
      posts: input.posts,
      profileId: input.profileId,
      snapshotDate: input.snapshotDate,
      syncedAt: input.syncedAt,
      syncedAtIso: input.syncedAtIso,
      workspaceId: input.workspaceId,
    });

    if (input.platform === "x") {
      yield* cleanupStaleXSnapshots({
        accountRefId: input.accountRefId,
        platformPostIds: input.platformPostIds,
        platformStore,
        workspaceId: input.workspaceId,
      });
    }

    return writeResult;
  });

const isAlreadyListed = (
  listed: OrganicAnalyticsView["organicPosts"][string] | undefined,
  command: RecordOrganicPostMetrics,
): boolean =>
  listed !== undefined &&
  organicMetricFields.every((field) => listed[field] === command[field]) &&
  listed.caption === command.caption &&
  listed.externalPostId === command.externalPostId &&
  listed.permalink === command.permalink &&
  listed.platform === command.platform &&
  listed.postId === command.postId &&
  listed.publishedAt !== undefined &&
  DateTime.toEpochMillis(listed.publishedAt) === DateTime.toEpochMillis(command.publishedAt) &&
  listed.socialAccountId === command.socialAccountId &&
  listed.source === command.source;

const recordDomainOrganicPosts = (input: {
  readonly accountRefId: string;
  readonly headers: Headers.Headers;
  readonly organicView: OrganicAnalyticsView | null;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: string;
  readonly posts: readonly ReconciledPost[];
  readonly syncedAt: DateTime.Utc;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  Effect.gen(function* () {
    const socialAccountId = SocialAccountId.make(input.accountRefId);
    let syncedCount = 0;

    yield* Effect.forEach(
      input.posts,
      (post) =>
        Effect.gen(function* () {
          const command = new RecordOrganicPostMetrics({
            ...post.counts,
            caption: post.caption,
            externalPostId: post.externalPostId,
            metricKey: PostMetricKey.make(`${input.accountRefId}:${post.externalPostId}`),
            permalink: post.permalink,
            platform: post.platform,
            postId: post.postId,
            publishedAt: post.publishedAt,
            socialAccountId,
            source: post.source,
            syncedAt: input.syncedAt,
            workspaceId: input.workspaceId,
          });
          if (isAlreadyListed(input.organicView?.organicPosts[command.metricKey], command)) {
            syncedCount += 1;

            return;
          }

          const recorded = yield* input.peal
            .RecordOrganicPostMetrics(command, { headers: input.headers })
            .pipe(Effect.result);
          if (Result.isFailure(recorded)) {
            const formatted = formatTaggedError(recorded.failure);
            yield* warnWorkerFailure({
              entityId: input.accountRefId,
              errorTag: formatted.errorTag,
              message: `Failed to record organic ${input.platform} post metrics`,
              operation: "record_organic_metrics",
              reason: formatted.reason,
              worker: "metrics-sync",
              workspaceId: input.workspaceId,
            });

            return;
          }

          syncedCount += 1;
        }).pipe(
          isolateWorkerItemDefect({
            entityId: input.accountRefId,
            fallback: () => undefined,
            message: `Unexpected defect while recording organic ${input.platform} post metrics`,
            operation: "record_organic_metrics",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        ),
      { concurrency: 8, discard: true },
    );

    return syncedCount;
  });

/** Ceiling per account and sweep, above what any adapter is asked for. */
const MAX_ORGANIC_POSTS_PER_ACCOUNT = 100;
/** One slow platform server must not hold up the sweep for everyone else. */
const FETCH_ORGANIC_POSTS_TIMEOUT = "2 minutes";
/** Room for one request, not for the waits a server can ask for between two. */
const FETCH_INDEPENDENT_POSTS_TIMEOUT = "20 seconds";

/**
 * X charges for every post it reads. A plan that includes no X posts has nothing to pay for reads
 * made through this server's X app, so there they need the customer's own app.
 */
const areXReadsUnavailableOnPlan = (input: {
  readonly maybeOperationalStore: Option.Option<OperationalStore["Service"]>;
  readonly oauthClientId: string | null | undefined;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const config = Option.getOrUndefined(maybeConfig);
    if (config !== undefined && !isXTokenBilledToServer(config, input.oauthClientId)) {
      return false;
    }
    const billing = Option.isSome(input.maybeOperationalStore)
      ? yield* input.maybeOperationalStore.value
          .getWorkspaceBilling(input.workspaceId)
          .pipe(Effect.orElseSucceed(() => null))
      : null;

    return isXPostingUnavailableOnPlan({
      billingEnabled: billing?.billingEnabled ?? config?.billingEnabled ?? false,
      tier: billing?.tier ?? "free",
      xBillingMode: "includedAllowance",
    });
  });

const syncRefreshedSocialProfile = (input: {
  readonly accountRefId: string;
  readonly currentDisplayName: string | undefined;
  readonly currentDomainHandle: string | undefined;
  readonly currentVaultHandle: string;
  readonly headers: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly profile: RefreshedSocialProfile | null;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<void> =>
  Option.match(
    input.profile === null
      ? Option.none()
      : Option.all([
          Schema.decodeOption(DisplayHandle)(input.profile.displayName.trim().slice(0, 160)),
          Schema.decodeOption(DisplayHandle)(input.profile.handle.trim().slice(0, 160)),
        ]),
    {
      onNone: () => Effect.void,
      onSome: ([displayName, handle]) =>
        Effect.gen(function* () {
          if (handle !== input.currentVaultHandle) {
            yield* input.vault
              .updateSocialAccountHandle({
                workspaceId: input.workspaceId,
                socialAccountId: input.accountRefId,
                handle,
              })
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: input.accountRefId,
                  message: "Failed to refresh social account handle in token vault",
                  operation: "update_social_account_handle",
                  worker: "metrics-sync",
                  workspaceId: input.workspaceId,
                }),
              );
          }

          if (input.currentDisplayName !== displayName || input.currentDomainHandle !== handle) {
            yield* input.peal
              .RefreshSocialAccountProfile(
                new RefreshSocialAccountProfile({
                  displayName,
                  handle,
                  socialAccountId: SocialAccountId.make(input.accountRefId),
                  workspaceId: input.workspaceId,
                }),
                { headers: input.headers },
              )
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: input.accountRefId,
                  message: "Failed to refresh social account profile metadata in domain",
                  operation: "refresh_social_account_profile",
                  worker: "metrics-sync",
                  workspaceId: input.workspaceId,
                }),
              );
          }
        }),
    },
  );

const fetchNativePostsWithProfile = (input: {
  readonly accountRefId: string;
  readonly adapter: SocialAdapterRegistry["Service"]["get"] extends (platform: never) => infer A
    ? A
    : never;
  readonly credentials: StoredSocialCredential["credentials"];
  readonly effectiveXOptIn: boolean;
  readonly platform: SocialPlatform;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    let profile: RefreshedSocialProfile | null = null;
    const posts = yield* input.adapter
      .fetchNativePosts(input.credentials, 25, {
        onProfileRefreshed: (next) => {
          profile = next;
        },
        xAnalyticsOptIn: input.effectiveXOptIn,
      })
      .pipe(
        Effect.timeout(
          isIndependentBlueskyServer(input.credentials.serviceUrl)
            ? FETCH_INDEPENDENT_POSTS_TIMEOUT
            : FETCH_ORGANIC_POSTS_TIMEOUT,
        ),
        Effect.map((rows) => rows.slice(0, MAX_ORGANIC_POSTS_PER_ACCOUNT)),
        orElseWarnWorkerFailure({
          entityId: input.accountRefId,
          fallback: () => null,
          message: `Failed to fetch native ${input.platform} posts during metrics sync`,
          operation: "fetch_native_posts",
          worker: "metrics-sync",
          workspaceId: input.workspaceId,
        }),
      );

    return { posts, profile };
  });

const verifySocialConnectionAfterFetch = (input: {
  readonly accountRefId: string;
  readonly fallbackProfileId: ProfileId | undefined;
  readonly headers: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: SocialPlatform;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<
  { readonly active: false } | { readonly active: true; readonly profileId: ProfileId | null }
> =>
  Effect.gen(function* () {
    const [stillStored, latestConnections] = yield* Effect.all(
      [
        input.vault
          .getSocialCredential(input.accountRefId, {
            platform: input.platform,
            workspaceId: input.workspaceId,
          })
          .pipe(Effect.result),
        input.peal.WorkspaceConnections.get(input.workspaceId, { headers: input.headers }).pipe(
          orElseWarnWorkerFailure({
            entityId: input.accountRefId,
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
      return { active: false as const };
    }

    const latestConn = latestConnections?.connections[input.accountRefId];
    if (
      latestConnections !== null &&
      (latestConn === undefined || (input.platform === "x" && !latestConn.xAnalyticsOptIn))
    ) {
      return { active: false as const };
    }

    return {
      active: true as const,
      profileId: latestConn?.profileId ?? input.fallbackProfileId ?? null,
    };
  });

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
  const maybeUsage = Schema.decodeOption(MetaAppUsageSchema)(rawHeader);
  if (maybeUsage._tag === "None") {
    return { action: "normal", maxPct: 0 };
  }
  const maxPct = Math.max(
    maybeUsage.value.call_count ?? 0,
    maybeUsage.value.total_cputime ?? 0,
    maybeUsage.value.total_time ?? 0,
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

/**
 * What a sweep covers. The supervisor runs one sweep for each: anyone can run a Bluesky server that
 * answers slowly, so accounts on `independentServers` only ever wait for each other, and ad spend
 * waits for nobody's posts.
 */
export type MetricsSyncPart = "ads" | "independentServers" | "platforms";

const ALL_METRICS_SYNC_PARTS: readonly MetricsSyncPart[] = [
  "ads",
  "independentServers",
  "platforms",
];

export interface WorkspaceMetricsSyncInput {
  readonly attributionWindow?: AttributionWindow;
  readonly conversionAction?: string;
  /** Everything when left out. */
  readonly parts?: readonly MetricsSyncPart[];
  /** When true (scheduled supervisor sweeps), quiet accounts wait 2 hours between fetches. */
  readonly respectPollingCadence?: boolean;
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
 * Workspace parts with a metrics sweep in flight, scoped per `TokenVault` runtime instance.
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
 * Runs `sync` for the parts of `workspaceId` that no other sweep on this runtime is busy with.
 * Skipping the others (instead of queueing) means a hung upstream fetch never piles up a backlog of
 * 30-minute sweeps behind it.
 */
const withWorkspaceMetricsSyncSlots = <E, R>(
  vault: TokenVault["Service"],
  workspaceId: string,
  parts: readonly MetricsSyncPart[],
  sync: (free: readonly MetricsSyncPart[]) => Effect.Effect<MetricsSyncSummary, E, R>,
): Effect.Effect<MetricsSyncSummary, E, R> => {
  const inFlight = getInFlightSetForVault(vault);
  const slot = (part: MetricsSyncPart): string => `${part}:${workspaceId}`;

  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const free = parts.filter((part) => !inFlight.has(slot(part)));
      for (const part of free) {
        inFlight.add(slot(part));
      }

      return free;
    }),
    (free) => (free.length > 0 ? sync(free) : Effect.succeed(EMPTY_METRICS_SYNC_SUMMARY)),
    (free) =>
      Effect.sync(() => {
        for (const part of free) {
          inFlight.delete(slot(part));
        }
      }),
  );
};

const socialServerScopeForServiceUrl = (
  serviceUrl: string | null | undefined,
): Exclude<SocialServerScope, "all"> =>
  isIndependentBlueskyServer(serviceUrl) ? "independent" : "platforms";

const socialServerScopeForParts = (parts: ReadonlySet<MetricsSyncPart>): SocialServerScope => {
  const wantIndependent = parts.has("independentServers");
  const wantPlatforms = parts.has("platforms");
  if (wantIndependent && !wantPlatforms) {
    return "independent";
  }
  if (wantPlatforms && !wantIndependent) {
    return "platforms";
  }

  return "all";
};

const loadMetricsSyncViews = (input: {
  readonly headers: Headers.Headers;
  readonly needAds: boolean;
  readonly needConnections: boolean;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.all(
    [
      input.needConnections
        ? input.peal.WorkspaceConnections.get(input.workspaceId, { headers: input.headers }).pipe(
            orElseWarnWorkerFailure({
              fallback: () => null,
              message: "Failed to load workspace connections view during metrics sync",
              operation: "workspace_connections_get",
              worker: "metrics-sync",
              workspaceId: input.workspaceId,
            }),
          )
        : Effect.succeed(null),
      input.needAds
        ? input.peal.WorkspaceAds.get(input.workspaceId, { headers: input.headers }).pipe(
            orElseWarnWorkerFailure({
              fallback: () => null,
              message: "Failed to load workspace ads view during metrics sync",
              operation: "workspace_ads_get",
              worker: "metrics-sync",
              workspaceId: input.workspaceId,
            }),
          )
        : Effect.succeed(null),
    ],
    { concurrency: 2 },
  );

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
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);
    const maybeOperationalStore = yield* Effect.serviceOption(OperationalStore);

    const workspaceId = WorkspaceId.make(input.workspaceId);
    const headers = yield* auth.internalSystemHeaders("metrics-sync-worker");
    const nowMs = yield* Clock.currentTimeMillis;
    const syncedAt = DateTime.makeUnsafe(nowMs);
    const syncedAtIso = DateTime.formatIso(syncedAt);
    const snapshotDate = syncedAtIso.slice(0, 10);
    const parts = new Set(input.parts ?? ALL_METRICS_SYNC_PARTS);

    let organicPostsSynced = 0;
    let xAccountsSkippedOptOut = 0;
    let paidCampaignRowsSynced = 0;
    let adAccountsSpendSynced = 0;
    let organicLatestSeq: number | null = null;
    let paidSweepWrite: PaidSweepWriteState | null = null;

    const wantSocial = parts.has("independentServers") || parts.has("platforms");
    const socialServerScope = socialServerScopeForParts(parts);

    let socialCredsLoaded = false;
    const [storedSocial, adCreds] = yield* Effect.all(
      [
        wantSocial
          ? vault.listWorkspaceSocialCredentials(input.workspaceId, socialServerScope).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  socialCredsLoaded = true;
                }),
              ),
              orElseWarnWorkerFailure({
                fallback: () => [],
                message: "Failed to list workspace social credentials during metrics sync",
                operation: "list_social_credentials",
                worker: "metrics-sync",
                workspaceId: input.workspaceId,
              }),
            )
          : Effect.succeed([]),
        parts.has("ads")
          ? vault.listWorkspaceAdCredentials(input.workspaceId).pipe(
              orElseWarnWorkerFailure({
                fallback: () => [],
                message: "Failed to list workspace ad credentials during metrics sync",
                operation: "list_ad_credentials",
                worker: "metrics-sync",
                workspaceId: input.workspaceId,
              }),
            )
          : Effect.succeed([]),
      ],
      { concurrency: 2 },
    );
    if (socialCredsLoaded) {
      pruneAbsentWorkspacePollingStates(vault, input.workspaceId, storedSocial, socialServerScope);
    }
    const socialCreds = storedSocial.filter((stored) =>
      parts.has(
        isIndependentBlueskyServer(stored.credentials.serviceUrl)
          ? "independentServers"
          : "platforms",
      ),
    );
    if (Array.isReadonlyArrayEmpty(socialCreds) && adCreds.length === 0) {
      return EMPTY_METRICS_SYNC_SUMMARY;
    }

    // Read only the authoritative domain views needed by this sweep's credentials.
    const [connectionsView, adsView] = yield* loadMetricsSyncViews({
      headers,
      needAds: adCreds.length > 0,
      needConnections: Array.isReadonlyArrayNonEmpty(socialCreds),
      peal,
      workspaceId,
    });

    const syncSocial = Effect.forEach(
      socialCreds,
      (stored) =>
        Effect.gen(function* () {
          const domainConnection = connectionsView?.connections[stored.accountRefId];
          if (
            stored.paused === true ||
            (connectionsView !== null && domainConnection === undefined)
          ) {
            forgetSocialAccountPollingState(vault, {
              workspaceId: input.workspaceId,
              accountRefId: stored.accountRefId,
            });
            return;
          }

          const effectiveXOptIn =
            domainConnection !== undefined
              ? domainConnection.xAnalyticsOptIn
              : stored.xAnalyticsOptIn;

          if (stored.platform === "x" && !effectiveXOptIn) {
            forgetSocialAccountPollingState(vault, {
              workspaceId: input.workspaceId,
              accountRefId: stored.accountRefId,
            });
            xAccountsSkippedOptOut += 1;
            return;
          }
          if (
            stored.platform === "x" &&
            (yield* areXReadsUnavailableOnPlan({
              maybeOperationalStore,
              oauthClientId: stored.oauthClientId,
              workspaceId,
            }))
          ) {
            return;
          }
          if (
            !shouldSyncSocialAccountNow(vault, {
              workspaceId: input.workspaceId,
              accountRefId: stored.accountRefId,
              nowMs,
              respectPollingCadence: input.respectPollingCadence,
            })
          ) {
            return;
          }

          if (
            stored.platform === "x" &&
            domainConnection !== undefined &&
            domainConnection.xAnalyticsOptIn !== stored.xAnalyticsOptIn
          ) {
            yield* vault
              .updateXAnalyticsOptIn({
                workspaceId: input.workspaceId,
                socialAccountId: stored.accountRefId,
                enabled: effectiveXOptIn,
              })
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

          const { posts, profile: refreshedProfile } = yield* fetchNativePostsWithProfile({
            accountRefId: stored.accountRefId,
            adapter: socialRegistry.get(stored.platform),
            credentials: stored.credentials,
            effectiveXOptIn,
            platform: stored.platform,
            workspaceId: input.workspaceId,
          });

          if (posts === null) {
            return;
          }

          // Re-verify after the upstream fetch, since `RecordOrganicPostMetrics` itself never
          // checks the account: the vault row catches a disconnect whose `WorkspaceConnections`
          // view update has not landed yet (credentials are deleted right after the domain
          // command), and the fresh view catches an X analytics opt-out made mid-fetch.
          const verification = yield* verifySocialConnectionAfterFetch({
            accountRefId: stored.accountRefId,
            fallbackProfileId: domainConnection?.profileId,
            headers,
            peal,
            platform: stored.platform,
            vault,
            workspaceId,
          });
          if (!verification.active) {
            forgetSocialAccountPollingState(vault, {
              workspaceId: input.workspaceId,
              accountRefId: stored.accountRefId,
            });
            return;
          }

          recordSocialAccountSyncSuccess(vault, {
            workspaceId: input.workspaceId,
            accountRefId: stored.accountRefId,
            lastSyncedAt: nowMs,
            newestPostAt: newestPostAtFromPosts(posts),
            serverScope: socialServerScopeForServiceUrl(stored.credentials.serviceUrl),
          });

          yield* syncRefreshedSocialProfile({
            accountRefId: stored.accountRefId,
            currentDisplayName: domainConnection?.displayName,
            currentDomainHandle: domainConnection?.handle,
            currentVaultHandle: stored.credentials.handle,
            headers,
            peal,
            profile: refreshedProfile,
            vault,
            workspaceId,
          });

          const platformPostIds = posts.map((post) => post.externalPostId);
          const organicView = Array.isReadonlyArrayNonEmpty(posts)
            ? yield* loadOrganicAnalyticsView({
                accountRefId: stored.accountRefId,
                headers,
                peal,
                workspaceId,
              })
            : null;
          const reconciledPosts = yield* reconcileOrganicPosts({
            accountRefId: stored.accountRefId,
            maybePlatformStore,
            nowMs,
            organicView,
            platform: stored.platform,
            posts,
            syncedAt,
            workspaceId,
          });
          const synced = yield* recordDomainOrganicPosts({
            accountRefId: stored.accountRefId,
            headers,
            organicView,
            peal,
            platform: stored.platform,
            posts: reconciledPosts,
            syncedAt,
            workspaceId,
          });
          organicPostsSynced += synced;

          yield* cleanupStaleXDomainMetrics({
            accountRefId: stored.accountRefId,
            headers,
            peal,
            platform: stored.platform,
            platformPostIds,
            workspaceId,
          });

          const organicWrite = yield* syncAccountOrganicSnapshots({
            accountRefId: stored.accountRefId,
            maybePlatformStore,
            nowMs,
            platform: stored.platform,
            platformPostIds,
            posts: reconciledPosts,
            profileId: verification.profileId,
            snapshotDate,
            syncedAt,
            syncedAtIso,
            workspaceId,
          });

          organicLatestSeq = mergeOrganicLatestSeq(organicLatestSeq, organicWrite);
        }).pipe(
          isolateWorkerItemDefect({
            entityId: stored.accountRefId,
            fallback: () => undefined,
            message: `Unexpected defect while syncing ${stored.platform} account metrics`,
            operation: "sync_social_account_metrics",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        ),
      { concurrency: 4, discard: true },
    );

    /** Disconnects a TikTok account whose access was withdrawn there, and logs any other failure. */
    const handleAdFetchFailure = Effect.fnUntraced(function* (failure: {
      readonly credentials: (typeof adCreds)[number]["credentials"];
      readonly error: AdAdapterError;
      readonly message: string;
      readonly operation: string;
      readonly secondOpinion: Parameters<typeof handleTikTokUpstreamRevocation>[0]["secondOpinion"];
      readonly storedAd: (typeof adCreds)[number];
    }) {
      const { accountRefId, network } = failure.storedAd;
      const revoked =
        network === "tiktok" &&
        (yield* handleTikTokUpstreamRevocation({
          accountRefId,
          credentials: failure.credentials,
          headers,
          initialError: failure.error,
          maybeOperationalStore,
          peal,
          secondOpinion: failure.secondOpinion,
          syncedAtIso,
          vault,
          workspaceId,
        }));
      if (revoked) {
        return;
      }

      const formatted = formatTaggedError(failure.error);
      yield* warnWorkerFailure({
        entityId: accountRefId,
        errorTag: formatted.errorTag,
        message: failure.message,
        operation: failure.operation,
        reason: formatted.reason,
        worker: "metrics-sync",
        workspaceId,
      });
    });

    const syncAds = Effect.forEach(
      adCreds,
      (storedAd) =>
        Effect.gen(function* () {
          const domainAd = adsView?.accounts[storedAd.accountRefId];
          if (domainAd !== undefined && domainAd.status === "disconnected") {
            return;
          }

          // Before anything is read from the network, so an account whose sync fails gets them too.
          yield* adoptSavedChangeLimits({
            accountRefId: storedAd.accountRefId,
            alreadyEnforced: domainAd === undefined || domainAd.changeLimits !== undefined,
            headers,
            maybePlatformStore,
            peal,
            workspaceId,
          });

          const adapter = adRegistry.get(storedAd.network);
          const currencyOutcome = yield* resolveAdAccountSyncCurrency({
            accountRefId: storedAd.accountRefId,
            adapter,
            credentials: storedAd.credentials,
            domainCurrency: domainAd?.currency,
            network: storedAd.network,
            vault,
            workspaceId: input.workspaceId,
          });
          if (currencyOutcome.kind === "fetch_failed") {
            yield* handleAdFetchFailure({
              credentials: storedAd.credentials,
              error: currencyOutcome.error,
              message: `Failed to resolve ${storedAd.network} ad account native currency; skipping spend sync`,
              operation: "fetch_account_currency",
              secondOpinion: adapter.probeReportAccess,
              storedAd,
            });

            return;
          }
          if (currencyOutcome.kind === "unknown") {
            return;
          }
          const resolvedCurrency = currencyOutcome.currency;

          const credentialsWithCurrency = {
            ...storedAd.credentials,
            currency: resolvedCurrency,
          };
          const accountAttributionWindow: AttributionWindow =
            input.attributionWindow ??
            domainAd?.defaultAttributionWindow ??
            DEFAULT_AD_ATTRIBUTION_WINDOW[storedAd.network];
          const accountConversionAction =
            input.conversionAction ??
            domainAd?.defaultConversionAction ??
            DEFAULT_AD_CONVERSION_ACTION[storedAd.network];

          const monthResult = yield* fetchMonthResults(adapter, {
            attributionWindow: accountAttributionWindow,
            conversionAction: accountConversionAction,
            credentials: credentialsWithCurrency,
          }).pipe(Effect.result);

          // Never wipe authoritative monthly spend to $0 when the ad network API fails or rate-limits,
          // otherwise monthly spend cap guardrails would be bypassed on subsequent change sheets.
          if (Result.isFailure(monthResult)) {
            yield* handleAdFetchFailure({
              credentials: credentialsWithCurrency,
              error: monthResult.failure,
              message: `Failed to fetch ${storedAd.network} ad campaign snapshots; keeping prior MTD spend`,
              operation: "fetch_campaign_snapshots",
              secondOpinion: adapter.fetchAccountCurrency,
              storedAd,
            });

            return;
          }

          const { monthSpendCents, rows } = monthResult.success;
          const adAccountId = AdAccountId.make(storedAd.accountRefId);

          // Campaigns that already run spend toward the monthly ceiling too. Keep the last known
          // total when it can't be read, rather than making room that isn't there.
          const readAtMs = yield* Clock.currentTimeMillis;
          const runningBudgets =
            adapter.fetchRunningBudgets === undefined
              ? null
              : yield* adapter.fetchRunningBudgets(credentialsWithCurrency).pipe(
                  orElseWarnWorkerFailure({
                    entityId: storedAd.accountRefId,
                    fallback: () => null,
                    message: `Failed to read ${storedAd.network} running daily budgets; keeping the prior total`,
                    operation: "fetch_running_budgets",
                    worker: "metrics-sync",
                    workspaceId: input.workspaceId,
                  }),
                );

          // `SyncAdAccountMonthSpend` runs FIRST: the `AdAccount` aggregate rejects it for a
          // disconnected or removed account, so a disconnect racing the upstream fetch stops
          // here before any paid campaign row is written (no separate vault re-check needed).
          const spendSynced = yield* peal
            .SyncAdAccountMonthSpend(
              new SyncAdAccountMonthSpend({
                adAccountId,
                currency: resolvedCurrency,
                currentMonthSpendCents: monthSpendCents,
                ...(runningBudgets !== null
                  ? {
                      running: {
                        // In one order, so the same budgets are not recorded as news.
                        budgets: runningBudgets.toSorted((left, right) =>
                          left.targetRef < right.targetRef ? -1 : 1,
                        ),
                        readAtMs,
                      },
                    }
                  : {}),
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

          const syncedRows = yield* recordDomainPaidCampaignSnapshots({
            accountRefId: storedAd.accountRefId,
            adAccountId,
            headers,
            peal,
            resolvedCurrency,
            rows,
            syncedAt,
            workspaceId,
          });
          paidCampaignRowsSynced += syncedRows;

          const paidWrite = yield* syncAccountDailyPaidSnapshots({
            accountRefId: storedAd.accountRefId,
            adAccountId,
            adapter,
            attributionWindow: accountAttributionWindow,
            conversionAction: accountConversionAction,
            credentials: credentialsWithCurrency,
            maybePlatformStore,
            network: storedAd.network,
            nowMs,
            resolvedCurrency,
            syncedAt,
            syncedAtIso,
            workspaceId,
          }).pipe(
            isolateWorkerItemDefect({
              entityId: storedAd.accountRefId,
              fallback: () => null,
              message: `Unexpected defect during daily ${storedAd.network} paid analytics snapshot sync`,
              operation: "sync_daily_paid_snapshots",
              worker: "metrics-sync",
              workspaceId: input.workspaceId,
            }),
          );

          paidSweepWrite = mergePaidSweepWrite(paidSweepWrite, paidWrite);
        }).pipe(
          isolateWorkerItemDefect({
            entityId: storedAd.accountRefId,
            fallback: () => undefined,
            message: `Unexpected defect while syncing ${storedAd.network} ad account metrics`,
            operation: "sync_ad_account_metrics",
            worker: "metrics-sync",
            workspaceId: input.workspaceId,
          }),
        ),
      { concurrency: 4, discard: true },
    );

    yield* Effect.all([syncSocial, syncAds], { concurrency: 2, discard: true });

    yield* emitSweepAnalyticsWebhooks({
      maybeOperationalStore,
      organicLatestSeq,
      paidSweepWrite,
      syncedAt,
      workspaceId,
    });

    return {
      adAccountsSpendSynced,
      organicPostsSynced,
      paidCampaignRowsSynced,
      xAccountsSkippedOptOut,
    };
  });

/**
 * Day-1 organic & paid ads analytics polling worker:
 * - Runs at most one sweep per workspace and part at a time in this process; an overlapping tick skips
 *   (returns an empty summary) so sweeps never stampede upstream quotas or overwrite newer
 *   snapshots / month-to-date spend with stale in-flight fetches
 * - Syncs native organic posts into `OrganicPostMetric` (respecting authoritative X `xAnalyticsOptIn` from domain `WorkspaceConnections`)
 * - Syncs connected ad accounts (Meta, Google & TikTok Ads) campaign snapshots with explicit attribution windows into workspace-scoped `AdCampaignSnapshot`
 * - Sums month-to-date spend per ad account and updates authoritative `AdAccount.currentMonthSpendCents`
 */
export const syncWorkspaceMetricsOnce = (
  input: WorkspaceMetricsSyncInput,
): Effect.Effect<MetricsSyncSummary, never, WorkspaceMetricsSyncServices> =>
  Effect.flatMap(TokenVault, (vault) =>
    withWorkspaceMetricsSyncSlots(
      vault,
      input.workspaceId,
      input.parts ?? ALL_METRICS_SYNC_PARTS,
      (parts) => syncWorkspaceMetricsUnserialized({ ...input, parts }),
    ),
  );

/**
 * Polls organic post analytics and paid ads MTD spend across EVERY workspace
 * with stored encrypted social/ad OAuth tokens. `WorkerSupervisor` schedules each part on its own.
 */
export const runMetricsSyncAllWorkspacesOnce = (
  parts: readonly MetricsSyncPart[] = ALL_METRICS_SYNC_PARTS,
  options?: { readonly respectPollingCadence?: boolean },
): Effect.Effect<
  AllWorkspacesMetricsSyncSummary,
  never,
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AdAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const workspaceIds = yield* store.listDistinctTokenWorkspacesForParts(parts).pipe(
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
        syncWorkspaceMetricsOnce({
          parts,
          ...(options?.respectPollingCadence === true ? { respectPollingCadence: true } : {}),
          workspaceId,
        }).pipe(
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
