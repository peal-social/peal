import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type AdAccountSpending, type Boost, type BoostStatus } from "peal-contract/AdsGroup";
import { type Ad, type AdCampaignDetails, type AdSet } from "peal-contract/AdsSchemas";
import {
  AdAccountNotFound,
  BoostNotFound,
  CeilingExceeded,
  InvalidDateRange,
  ManagedAdsLimitReached,
} from "peal-contract/Errors";
import type { PublicApi } from "peal-contract/PublicApi";
import {
  AdAccountId,
  networkAccountOf,
  workspaceOf as workspaceOfAdAccount,
} from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { Asked, StatusName } from "peal-domain-ads/Boost/BoostState";
import type { Budget } from "peal-domain-ads/Boost/Budget";
import type { CeilingState } from "peal-domain-ads/Ceiling/CeilingState";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Gate } from "peal-domain-ads/Placement/Gate";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AlertDismissals } from "../Ads/AlertDismissals.ts";
import { ManagedAds } from "../Ads/ManagedAds.ts";
import type { ManagedAd, ManagedAdSet, ManagedCampaign } from "../Ads/ManagementTypes.ts";
import { Reaching } from "../Ads/NetworkLive.ts";
import { mapNetworkError } from "./AdsManagementHelpers.ts";
import { AdsAnswers } from "./Answering.ts";
import { answer, atSurface, idempotency } from "./Domain.ts";

// Opaque base64url cursor wrapping the Accounts query's raw adAccountId cursor.
const Cursor = Schema.StringFromBase64Url;
export const encodeCursor = (id: string) => Schema.encodeEffect(Cursor)(id).pipe(Effect.orDie);
export const decodeCursor = Schema.decodeUnknownOption(Cursor);

export const noSpending: AdAccountSpending = {
  enabled: false,
  ceiling: null,
  authorizedBy: null,
  commitments: [],
};

export const boostStatuses: Readonly<Record<StatusName, BoostStatus>> = {
  Requested: "requested",
  Active: "active",
  Paused: "paused",
  Unconfirmed: "unconfirmed",
  Completed: "completed",
  Stopped: "stopped",
  Failed: "failed",
};

export const spendingOf = (
  state: CeilingState | null,
  workspaceId: WorkspaceId,
): AdAccountSpending => {
  if (
    state === null ||
    state.spending._tag !== "On" ||
    state.spending.workspaceId !== workspaceId
  ) {
    return noSpending;
  }
  return {
    enabled: true,
    ceiling: {
      amount: state.spending.ceiling.amount,
      currency: state.spending.ceiling.currency,
    },
    authorizedBy: state.spending.by,
    commitments: state.commitments.map((commitment) => ({
      boostId: commitment.boostId,
      months: [...commitment.months],
      committed: commitment.committed,
      standing: commitment.standing,
    })),
  };
};

export const boostOf = (boostId: string, state: Asked): Boost => ({
  id: boostId,
  adAccountId: state.order.adAccountId,
  postId: state.order.postId,
  targetId: state.order.targetId,
  status: boostStatuses[state.status._tag],
  budget:
    state.order.budget._tag === "Daily"
      ? { type: "daily", amount: state.order.budget.amount }
      : { type: "lifetime", amount: state.order.budget.amount },
  currency: state.order.currency,
  committed: state.committed,
  startsAt: state.order.startsAt,
  endsAt: state.order.endsAt,
  months: [...state.order.months],
  timeZone: state.order.timeZone,
  targeting: {
    countries: [...state.order.targeting.countries],
    ageMin: state.order.targeting.ageMin,
    ageMax: state.order.targeting.ageMax,
  },
  beneficiary: state.order.beneficiary,
  payer: state.order.payer,
  objects: {
    campaignId: state.objects.campaignId,
    adSetId: state.objects.adSetId,
    adId: state.objects.adId,
  },
  failureReason: state.status._tag === "Failed" ? state.status.reason : null,
  failureCode: state.status._tag === "Failed" ? state.status.code : null,
  pausing: state.pauseAsked !== null,
  resuming: state.resumeAsked !== null,
  stopping: state.stopAsked !== null,
  activatedAt: state.activatedAt,
});

export const domainBudgetOf = (budget: {
  readonly type: "daily" | "lifetime";
  readonly amount: number;
}): Budget =>
  budget.type === "daily"
    ? { _tag: "Daily", amount: budget.amount }
    : { _tag: "Lifetime", amount: budget.amount };

/** Decodes an ad account id and checks it belongs to the request's workspace. */
export const accountIdIn = (
  raw: string,
  workspaceId: WorkspaceId,
): Effect.Effect<AdAccountId, AdAccountNotFound> => {
  const parsed = Schema.decodeOption(AdAccountId)(raw);
  if (Option.isNone(parsed) || workspaceOfAdAccount(parsed.value) !== workspaceId) {
    return Effect.fail(AdAccountNotFound.make({ adAccountId: raw }));
  }
  return Effect.succeed(parsed.value);
};

/** Decodes a boost id, answering BoostNotFound when malformed. */
export const boostIdOf = (raw: string): Effect.Effect<BoostId, BoostNotFound> =>
  Schema.decodeOption(BoostId)(raw).pipe(
    Effect.fromOption,
    Effect.mapError(() => BoostNotFound.make({ boostId: raw })),
  );

export const ceilingExceeded = (rejection: {
  readonly ceiling: { readonly amount: number; readonly currency: string };
  readonly month: string;
  readonly committed: number;
  readonly requested: number;
}) =>
  CeilingExceeded.make({
    ceiling: { amount: rejection.ceiling.amount, currency: rejection.ceiling.currency },
    month: rejection.month,
    committed: rejection.committed,
    requested: rejection.requested,
  });

export const managedAdsLimit = (rejection: {
  readonly reason: string;
  readonly resetsAt: DateTime.Utc;
}) =>
  ManagedAdsLimitReached.make({
    reason: rejection.reason,
    resetsAt: rejection.resetsAt,
  });

export const invalidRange = ({ maxDays }: { readonly maxDays: number }) =>
  InvalidDateRange.make({
    message: `The range of days must run forwards and cover ${maxDays} days at most.`,
  });

/**
 * The ads group: each handler calls the ads member Api in process with the
 * request's headers, so the model's session, operator modes, metering and
 * atomic ceiling decisions judge every call, then maps answers and
 * rejections into the contract's shapes.
 */

export type AdsGroupHandlers = HttpApiBuilder.Handlers.FromGroup<
  (typeof PublicApi)["groups"]["ads"]
>;

export const makeAdsGroupContext = Effect.gen(function* () {
  const ads = yield* AdsApi.Client;
  const adsInternal = yield* AdsInternalApi.Client;
  const answers = yield* AdsAnswers;
  const managed = yield* ManagedAds;
  const reaching = yield* Reaching;
  const gate = yield* Gate;
  const insightsStore = yield* Insights;
  const alertDismissals = yield* AlertDismissals;
  const publishingInternal = yield* PublishingInternalApi.Client;
  const socialAccountsInternal = yield* SocialAccountsInternalApi.Client;

  const toCampaignDetails = (
    adAccountId: AdAccountId,
    currency: string,
    row: ManagedCampaign,
  ): AdCampaignDetails => ({
    id: row.id,
    adAccountId,
    name: row.name,
    status: row.status,
    objective: row.objective,
    buyingType: row.buyingType,
    dailyBudget: row.dailyBudget,
    lifetimeBudget: row.lifetimeBudget,
    spendCap: row.spendCap,
    currency,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

  const toAdSet = (adAccountId: AdAccountId, currency: string, row: ManagedAdSet): AdSet => ({
    id: row.id,
    adAccountId,
    campaignId: row.campaignId,
    name: row.name,
    status: row.status,
    optimizationGoal: row.optimizationGoal,
    billingEvent: row.billingEvent,
    bidStrategy: row.bidStrategy,
    bidAmount: row.bidAmount,
    dailyBudget: row.dailyBudget,
    lifetimeBudget: row.lifetimeBudget,
    currency,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    targeting: row.targeting,
  });

  const toAd = (adAccountId: AdAccountId, row: ManagedAd): Ad => ({
    id: row.id,
    adAccountId,
    campaignId: row.campaignId,
    adSetId: row.adSetId,
    creativeId: row.creativeId,
    name: row.name,
    status: row.status,
    effectiveStatus: row.effectiveStatus,
    createdAt: row.createdAt,
  });

  const connectedAccount = Effect.fn(function* (
    adAccountId: AdAccountId,
    requestHeaders: Parameters<typeof atSurface>[1],
  ) {
    const state = yield* answers.Account.get(adAccountId, {
      headers: atSurface("api", requestHeaders),
    }).pipe(answer({ AdAccountNotFound }));
    if (state === null || state._tag !== "Connected") {
      return yield* AdAccountNotFound.make({ adAccountId });
    }
    return state;
  });

  const nowDate = Effect.map(DateTime.now, DateTime.toDateUtc);

  const reachFor = (adAccountId: AdAccountId, objectKind?: string, objectId?: string) =>
    reaching
      .reach(networkAccountOf(adAccountId), adAccountId)
      .pipe(Effect.mapError(mapNetworkError(adAccountId, objectKind, objectId)));

  const releaseCommitment = (adAccountId: AdAccountId, commitmentId: BoostId) =>
    adsInternal
      .AdjustCommitment(
        {
          networkAccountId: networkAccountOf(adAccountId),
          boostId: commitmentId,
          committed: 0,
          standing: "closed",
        },
        { consistency: "strong" },
      )
      .pipe(Effect.ignore);

  const pauseCommitment = (adAccountId: AdAccountId, commitmentId: BoostId, committed: number) =>
    adsInternal
      .AdjustCommitment(
        {
          networkAccountId: networkAccountOf(adAccountId),
          boostId: commitmentId,
          committed,
          standing: "paused",
        },
        { consistency: "strong" },
      )
      .pipe(Effect.ignore);

  const readSpending = (
    adAccountId: AdAccountId,
    workspaceId: WorkspaceId,
    headers: Parameters<typeof atSurface>[1],
    from: typeof ads = ads,
  ) =>
    from.Spending.get(networkAccountOf(adAccountId), {
      headers: atSurface("api", headers),
    }).pipe(
      // Spending.view answers MissingPermission when spending is Off or held by another workspace.
      Effect.catchTag("MissingPermission", () => Effect.succeed(null)),
      answer({}),
      Effect.map((state) => spendingOf(state, workspaceId)),
    );

  const readBoost = (
    boostId: BoostId,
    headers: Parameters<typeof atSurface>[1],
    from: typeof ads = ads,
  ) =>
    from.Details.get(boostId, { headers: atSurface("api", headers) }).pipe(
      answer({ BoostNotFound }),
      Effect.flatMap((state) =>
        state === null || state._tag !== "Asked"
          ? Effect.fail(BoostNotFound.make({ boostId }))
          : Effect.succeed(boostOf(boostId, state)),
      ),
    );

  const commandOptions = Effect.fn("commandOptions")(function* (
    workspaceId: string,
    operation: string,
    headers: { readonly "idempotency-key"?: string },
    requestHeaders: Parameters<typeof atSurface>[1],
    body: unknown,
  ) {
    const { commandId } = yield* idempotency(
      workspaceId,
      operation,
      headers["idempotency-key"],
      body,
    );
    return {
      headers: atSurface("api", requestHeaders),
      consistency: "strong" as const,
      ...(commandId === undefined ? {} : { commandId }),
    };
  });

  return {
    ads,
    adsInternal,
    answers,
    managed,
    reaching,
    gate,
    insightsStore,
    alertDismissals,
    publishingInternal,
    socialAccountsInternal,
    toCampaignDetails,
    toAdSet,
    toAd,
    connectedAccount,
    nowDate,
    reachFor,
    releaseCommitment,
    pauseCommitment,
    readSpending,
    readBoost,
    commandOptions,
  };
});

export type AdsGroupContext = Effect.Success<typeof makeAdsGroupContext>;
