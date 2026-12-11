import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Failure returned by an ads action (including ceiling or kill-switch refusals). */
export class AdsActionFailed extends Schema.TaggedError<
  AdsActionFailed,
  { readonly brand: unique symbol }
>()("AdsActionFailed", {
  code: Schema.String,
  reason: Schema.String,
}) {}

/** Request to boost a published post through `peal-domain-ads`'s proved Ceiling. */
export interface BoostPostRequest {
  readonly workspaceId: WorkspaceId;
  readonly adAccountId: string;
  readonly postId: string;
  readonly budgetAmount: number;
  readonly budgetKind: "total" | "daily";
  readonly currency: string;
  readonly durationDays: number;
  readonly idempotencyKey: string;
}

/** Ad object snapshot (campaign, ad_set, or ad) with aggregated lookback metrics. */
export interface AdObjectMetrics {
  readonly adAccountId: string;
  readonly objectId: string;
  readonly level: "campaign" | "ad_set" | "ad";
  readonly name: string;
  readonly status: "active" | "paused" | "archived";
  readonly budgetAmount: number | null;
  readonly currency: string;
  readonly spend: number;
  readonly impressions: number;
  readonly reach: number;
  readonly clicks: number;
  readonly results: number;
  readonly ctr: number;
  readonly cpc: number;
  readonly cpa: number;
  readonly roas: number;
}

/** One daily insight point for historical backtesting (30-90 days). */
export interface HistoricalInsightPoint {
  readonly day: string;
  readonly objectId: string;
  readonly level: "campaign" | "ad_set" | "ad";
  readonly name: string;
  readonly spend: number;
  readonly impressions: number;
  readonly reach: number;
  readonly clicks: number;
  readonly results: number;
  readonly budgetAmount: number | null;
}

/** Snapshot of an ad object's mutable state before an automated rule acts, enabling undo. */
export interface AdObjectStateSnapshot {
  readonly status: "active" | "paused";
  readonly budgetAmount: number | null;
}

/**
 * Ads actions port: bridges `peal-domain-automations` to `peal-domain-ads` (Phase A boosts,
 * formally proved Ceiling, insights) plus a clean ad-rule adapter seam for campaign/ad-set/ad actions.
 */
export class AdsActions extends Context.Service<
  AdsActions,
  {
    readonly boostPost: (
      request: BoostPostRequest,
    ) => Effect.Effect<{ readonly boostId: string; readonly committed: number }, AdsActionFailed>;
    readonly listAdObjects: (args: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly level: "campaign" | "ad_set" | "ad";
      readonly lookbackDays: number;
    }) => Effect.Effect<ReadonlyArray<AdObjectMetrics>>;
    readonly applyAdRuleAction: (args: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly objectId: string;
      readonly level: "campaign" | "ad_set" | "ad";
      readonly action: "pause" | "resume" | "rebudget";
      readonly newBudgetAmount?: number;
      readonly currency?: string;
      readonly idempotencyKey: string;
    }) => Effect.Effect<
      {
        readonly previousState: AdObjectStateSnapshot;
        readonly appliedState: AdObjectStateSnapshot;
      },
      AdsActionFailed
    >;
    readonly undoAdRuleAction: (args: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly objectId: string;
      readonly level: "campaign" | "ad_set" | "ad";
      readonly previousState: AdObjectStateSnapshot;
      readonly idempotencyKey: string;
    }) => Effect.Effect<{ readonly restored: boolean }, AdsActionFailed>;
    readonly getHistoricalInsights: (args: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly level: "campaign" | "ad_set" | "ad";
      readonly days: number;
    }) => Effect.Effect<ReadonlyArray<HistoricalInsightPoint>>;
  }
>()("Peal/Automations/AdsActions") {}

/** In-memory AdsActions stub for stories and tests. */
export const NoopAdsActions = Layer.succeed(
  AdsActions,
  AdsActions.of({
    boostPost: ({ idempotencyKey, budgetAmount }) =>
      Effect.succeed({ boostId: `boost:${idempotencyKey}`, committed: budgetAmount }),
    listAdObjects: () => Effect.succeed([]),
    applyAdRuleAction: ({ action, newBudgetAmount }) =>
      Effect.succeed({
        previousState: { status: action === "resume" ? "paused" : "active", budgetAmount: 1000 },
        appliedState: {
          status: action === "pause" ? "paused" : "active",
          budgetAmount: newBudgetAmount ?? 1000,
        },
      }),
    undoAdRuleAction: () => Effect.succeed({ restored: true }),
    getHistoricalInsights: () => Effect.succeed([]),
  }),
);
