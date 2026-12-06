import { randomUUID } from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type AdAccountSpending,
  type Boost,
  type BoostStatus,
  defaultAdAccountPageSize,
  defaultBoostPageSize,
  defaultCampaignPageSize,
} from "peal-contract/AdsGroup";
import {
  type Ad,
  type AdAlert,
  type AdCampaignDetails,
  type AdEntityStatus,
  type AdSet,
  defaultAdPageSize,
  defaultAdSetPageSize,
} from "peal-contract/AdsSchemas";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdObjectNotFound,
  BoostExists,
  BoostNotFound,
  BoostsRunning,
  CallInFlight,
  CeilingEmpty,
  CeilingExceeded,
  CurrencyMismatch,
  Forbidden,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  InvalidCursor,
  InvalidDateRange,
  ManagedAdsLimitReached,
  PostNotPromotable,
  SpendingOff,
  SpendingUnavailable,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import {
  AdAccountId,
  networkAccountOf,
  workspaceOf as workspaceOfAdAccount,
} from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { Asked, StatusName } from "peal-domain-ads/Boost/BoostState";
import type { Budget } from "peal-domain-ads/Boost/Budget";
import { planOf, startOf } from "peal-domain-ads/Boost/Plan";
import { SpecialAdCategory, Targeting } from "peal-domain-ads/Boost/Targeting";
import { admit } from "peal-domain-ads/Ceiling/Admission";
import type { CeilingState } from "peal-domain-ads/Ceiling/CeilingState";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Currency, Money } from "peal-domain-ads/Money";
import { networkOf, traits } from "peal-domain-ads/Network";
import { spendAds } from "peal-domain-ads/Permissions";
import { Gate } from "peal-domain-ads/Placement/Gate";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AlertDismissals } from "../Ads/AlertDismissals.ts";
import { ManagedAds } from "../Ads/ManagedAds.ts";
import type { ManagedAd, ManagedAdSet, ManagedCampaign } from "../Ads/ManagementTypes.ts";
import { networkCapabilities } from "../Ads/NetworkCapabilities.ts";
import { Reaching } from "../Ads/NetworkLive.ts";
import { promotableOf } from "../Ads/PostsLive.ts";
import {
  canPauseOrDeleteAds,
  canReadAds,
  canSpendAds,
  defaultEndDate,
  domainTargetingOf,
  emptyTreeMetrics,
  fallbackTargeting,
  mapNetworkError,
  requireManagementOp,
  requirePermission,
  settleActivationOutcome,
  sumTreeMetrics,
  treeMetricsOf,
  verifyActivationAllowed,
} from "./AdsManagementHelpers.ts";
import { AdsAnswers } from "./Answering.ts";
import { answer, atSurface, callerOf, decodeWith, idempotency, workspaceOf } from "./Domain.ts";

// Opaque base64url cursor wrapping the Accounts query's raw adAccountId cursor.
const Cursor = Schema.StringFromBase64Url;
const encodeCursor = (id: string) => Schema.encodeEffect(Cursor)(id).pipe(Effect.orDie);
const decodeCursor = Schema.decodeUnknownOption(Cursor);

const noSpending: AdAccountSpending = {
  enabled: false,
  ceiling: null,
  authorizedBy: null,
  commitments: [],
};

const boostStatuses: Readonly<Record<StatusName, BoostStatus>> = {
  Requested: "requested",
  Active: "active",
  Paused: "paused",
  Unconfirmed: "unconfirmed",
  Completed: "completed",
  Stopped: "stopped",
  Failed: "failed",
};

const spendingOf = (state: CeilingState | null, workspaceId: WorkspaceId): AdAccountSpending => {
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

const boostOf = (boostId: string, state: Asked): Boost => ({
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

const domainBudgetOf = (budget: {
  readonly type: "daily" | "lifetime";
  readonly amount: number;
}): Budget =>
  budget.type === "daily"
    ? { _tag: "Daily", amount: budget.amount }
    : { _tag: "Lifetime", amount: budget.amount };

/** Decodes an ad account id and checks it belongs to the request's workspace. */
const accountIdIn = (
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
const boostIdOf = (raw: string): Effect.Effect<BoostId, BoostNotFound> =>
  Schema.decodeOption(BoostId)(raw).pipe(
    Effect.fromOption,
    Effect.mapError(() => BoostNotFound.make({ boostId: raw })),
  );

const ceilingExceeded = (rejection: {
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

const managedAdsLimit = (rejection: { readonly reason: string; readonly resetsAt: DateTime.Utc }) =>
  ManagedAdsLimitReached.make({
    reason: rejection.reason,
    resetsAt: rejection.resetsAt,
  });

const invalidRange = ({ maxDays }: { readonly maxDays: number }) =>
  InvalidDateRange.make({
    message: `The range of days must run forwards and cover ${maxDays} days at most.`,
  });

/**
 * The ads group: each handler calls the ads member Api in process with the
 * request's headers, so the model's session, operator modes, metering and
 * atomic ceiling decisions judge every call, then maps answers and
 * rejections into the contract's shapes.
 */
export const AdsGroupLive = HttpApiBuilder.group(PublicApi, "ads", (handlers) =>
  Effect.gen(function* () {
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

    const commandOptions = (
      workspaceId: string,
      operation: string,
      headers: { readonly "idempotency-key"?: string },
      requestHeaders: Parameters<typeof atSurface>[1],
      body: unknown,
    ) => {
      const { commandId } = idempotency(workspaceId, operation, headers["idempotency-key"], body);
      return {
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(commandId === undefined ? {} : { commandId }),
      };
    };

    return (
      handlers
        .handle(
          "listNetworks",
          Effect.fn(function* ({ headers, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const offers = yield* ads
              .Networks({}, { headers: atSurface("api", request.headers) })
              .pipe(answer({}));
            return {
              items: offers.map((offer) => ({
                network: offer.network,
                mode: offer.mode,
                spends: offer.spends,
                capabilities: networkCapabilities[offer.network],
              })),
            };
          }),
        )
        .handle(
          "listAccounts",
          Effect.fn(function* ({ headers, query, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
            if (decoded !== undefined && Option.isNone(decoded)) {
              return yield* InvalidCursor.make({});
            }
            const after =
              decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
            const page = yield* ads
              .Accounts(
                {},
                {
                  headers: atSurface("api", request.headers),
                  take: query.limit ?? defaultAdAccountPageSize,
                  ...(after === undefined ? {} : { after }),
                },
              )
              .pipe(answer({}));
            return {
              items: page.entries.map((row) => ({
                id: row.adAccountId,
                network: networkOf(row.networkAccountId),
                networkAccountId: row.networkAccountId,
                name: row.name,
                currency: row.currency,
                timeZone: row.timeZone,
                status: row.status,
                spendCap: row.spendCap,
                amountSpent: row.amountSpent,
                readAt: row.readAt,
              })),
              nextCursor: page.cursor === null ? null : yield* encodeCursor(page.cursor),
            };
          }),
        )
        .handle(
          "getAccount",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
            const state = yield* ads.Account.get(adAccountId, {
              headers: atSurface("api", request.headers),
            }).pipe(answer({ AdAccountNotFound }));
            if (state === null || state._tag !== "Connected") {
              return yield* AdAccountNotFound.make({ adAccountId });
            }
            const networkAccountId = networkAccountOf(adAccountId);
            const spending = yield* readSpending(adAccountId, workspaceId, request.headers);
            return {
              id: adAccountId,
              network: networkOf(networkAccountId),
              networkAccountId,
              name: state.name,
              currency: state.currency,
              timeZone: state.timeZone,
              status: state.status,
              spending,
            };
          }),
        )
        .handle(
          "disconnectAccount",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
            yield* ads
              .DisconnectAdAccount(
                { adAccountId },
                commandOptions(
                  workspaceId,
                  "ads.disconnectAccount",
                  headers,
                  request.headers,
                  params,
                ),
              )
              .pipe(answer({ AdAccountNotFound, BoostsRunning }));
          }),
        )
        .handle(
          "allowSpending",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
            const ceiling = yield* decodeWith(Money, ["body", "ceiling"])(payload.ceiling);
            yield* ads
              .AllowSpending(
                { adAccountId, ceiling },
                commandOptions(workspaceId, "ads.allowSpending", headers, request.headers, {
                  params,
                  payload,
                }),
              )
              .pipe(
                answer({
                  AdAccountNotFound,
                  SpendingUnavailable,
                  CurrencyMismatch,
                  CeilingEmpty,
                  HeldElsewhere,
                }),
              );
            return yield* readSpending(adAccountId, workspaceId, request.headers, answers);
          }),
        )
        .handle(
          "stopSpending",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
            yield* ads
              .StopSpending(
                { adAccountId },
                commandOptions(workspaceId, "ads.stopSpending", headers, request.headers, params),
              )
              .pipe(answer({ AdAccountNotFound, BoostsRunning }));
          }),
        )
        .handle(
          "boost",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const postId = PostId.make(payload.postId);
            const targetId = PostTargetId.make(payload.targetId);
            const currency = yield* decodeWith(Currency, ["body", "currency"])(payload.currency);
            const targeting = yield* decodeWith(Targeting, ["body", "targeting"])(
              payload.targeting,
            );
            const specialAdCategory = yield* decodeWith(SpecialAdCategory, [
              "body",
              "specialAdCategory",
            ])(payload.specialAdCategory ?? "none");
            const budget = domainBudgetOf(payload.budget);
            const startsAt = payload.startsAt ?? null;
            const beneficiary = payload.beneficiary ?? null;
            const payer = payload.payer ?? null;

            // Dry-run validation: checks permission, account/network standing, billing managedAds
            // allowance, boost plan, monthly ceiling (via domain `admit`), and post eligibility
            // without writing events, holding posts, or committing spend.
            if (payload.validateOnly === true) {
              if (
                actor._tag !== "Member" ||
                actor.workspaceId !== workspaceId ||
                !actor.permissions.includes(spendAds) ||
                (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
              ) {
                return yield* Forbidden.make({
                  reason: "missingPermission",
                  permission: spendAds,
                });
              }
              const asCaller = { headers: atSurface("api", request.headers) };
              const account = yield* answers.Account.get(adAccountId, asCaller).pipe(
                answer({ AdAccountNotFound }),
              );
              if (account === null || account._tag !== "Connected") {
                return yield* AdAccountNotFound.make({ adAccountId });
              }
              const networkAccountId = networkAccountOf(adAccountId);
              const network = networkOf(networkAccountId);
              const offers = yield* answers.Networks({}, asCaller).pipe(answer({}));
              const offer = offers.find((each) => each.network === network);
              if (!traits[network].spends || offer?.mode !== "spend") {
                return yield* SpendingUnavailable.make({ network });
              }
              if (account.status !== "active") {
                return yield* AccountUnusable.make({ status: account.status });
              }
              if (currency !== account.currency) {
                return yield* CurrencyMismatch.make({
                  expected: account.currency,
                  given: currency,
                });
              }
              const { paused } = yield* managed.allowance(workspaceId);
              if (paused !== null) {
                return yield* managedAdsLimit(paused);
              }
              const now = yield* DateTime.now;
              const planned = planOf(
                {
                  budget,
                  startsAt,
                  endsAt: payload.endsAt,
                  targeting,
                  specialAdCategory,
                  beneficiary,
                  payer,
                },
                account.timeZone,
                now,
              );
              if (planned._tag === "Invalid") {
                return yield* InvalidBoost.make({ violations: [...planned.violations] });
              }
              const dryRunBoostId =
                payload.boostId === undefined
                  ? BoostId.make(randomUUID())
                  : yield* decodeWith(BoostId, ["body", "boostId"])(payload.boostId);
              const ceilingState = yield* answers.Spending.get(networkAccountId, asCaller).pipe(
                Effect.catchTag("MissingPermission", () => Effect.succeed(null)),
                answer({}),
              );
              if (ceilingState === null) {
                return yield* SpendingOff.make({});
              }
              const admitted = admit(ceilingState, {
                boostId: dryRunBoostId,
                workspaceId,
                currency,
                months: planned.plan.months,
                committed: planned.plan.committed,
              });
              if (admitted._tag !== "SpendCommitted") {
                switch (admitted._tag) {
                  case "BoostExists":
                    return yield* BoostExists.make({ boostId: admitted.boostId });
                  case "SpendingOff":
                    return yield* SpendingOff.make({});
                  case "HeldElsewhere":
                    return yield* HeldElsewhere.make({});
                  case "CurrencyMismatch":
                    return yield* CurrencyMismatch.make({
                      expected: admitted.expected,
                      given: admitted.given,
                    });
                  case "CeilingExceeded":
                    return yield* ceilingExceeded(admitted);
                }
              }
              const post = yield* publishingInternal.Outgoing.get(postId, { atLeast: [] }).pipe(
                Effect.orDie,
              );
              const promotable = promotableOf(post ?? { _tag: "Absent" }, workspaceId, targetId);
              if (promotable._tag === "Refused") {
                return yield* PostNotPromotable.make({ reason: promotable.reason });
              }
              const access = yield* socialAccountsInternal.Access.get(promotable.socialAccountId, {
                atLeast: [],
              }).pipe(Effect.orDie);
              if (
                access === null ||
                access._tag !== "Connected" ||
                access.workspaceId !== workspaceId
              ) {
                return yield* PostNotPromotable.make({ reason: "notFound" });
              }
              if (access.platform !== "facebook" && access.platform !== "instagram") {
                return yield* PostNotPromotable.make({ reason: "platform" });
              }
              return {
                dryRun: true,
                boost: null,
                committed: planned.plan.committed,
                currency,
                months: [...planned.plan.months],
                startsAt: planned.plan.startsAt,
                endsAt: planned.plan.endsAt,
              };
            }

            const { validateOnly: _ignored, ...canonicalBody } = payload;
            const keys = idempotency(
              workspaceId,
              "ads.boost",
              headers["idempotency-key"],
              canonicalBody,
            );
            const callerBoostId = payload.boostId !== undefined;
            const boostId = callerBoostId
              ? yield* decodeWith(BoostId, ["body", "boostId"])(payload.boostId)
              : BoostId.make(keys.idOf("boost"));
            yield* ads
              .RequestBoost(
                {
                  boostId,
                  adAccountId,
                  postId,
                  targetId,
                  budget,
                  currency,
                  startsAt,
                  endsAt: payload.endsAt,
                  targeting,
                  specialAdCategory,
                  beneficiary,
                  payer,
                },
                {
                  headers: atSurface("api", request.headers),
                  consistency: "strong",
                  ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
                },
              )
              .pipe(
                answer({
                  AdAccountNotFound,
                  SpendingUnavailable,
                  AccountUnusable,
                  CurrencyMismatch,
                  InvalidBoost: (rejection: { readonly violations: ReadonlyArray<string> }) =>
                    InvalidBoost.make({ violations: [...rejection.violations] }),
                  SpendingOff,
                  HeldElsewhere,
                  CeilingExceeded: ceilingExceeded,
                  BoostExists: callerBoostId ? BoostExists : IdempotencyKeyReused,
                  LimitReached: managedAdsLimit,
                }),
              );
            // Just committed with strong consistency: a boost not found now is a server defect.
            const boost = yield* readBoost(boostId, request.headers, answers).pipe(
              Effect.catchTag("BoostNotFound", Effect.die),
            );
            return {
              dryRun: false,
              boost,
              committed: boost.committed,
              currency: boost.currency,
              months: [...boost.months],
              startsAt: boost.startsAt,
              endsAt: boost.endsAt,
            };
          }),
        )
        .handle(
          "listBoosts",
          Effect.fn(function* ({ headers, query, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId =
              query.adAccountId === undefined
                ? undefined
                : yield* decodeWith(AdAccountId, ["query", "adAccountId"])(query.adAccountId);
            const page = yield* ads
              .Boosts(
                {
                  ...(adAccountId === undefined ? {} : { adAccountId }),
                  ...(query.postId === undefined ? {} : { postId: PostId.make(query.postId) }),
                },
                {
                  headers: atSurface("api", request.headers),
                  take: query.limit ?? defaultBoostPageSize,
                  ...(query.cursor === undefined ? {} : { after: query.cursor }),
                },
              )
              .pipe(answer({ InvalidCursor }));
            return {
              items: page.entries.map((row) => ({
                id: row.boostId,
                adAccountId: row.adAccountId,
                postId: row.postId,
                status: boostStatuses[row.status],
                committed: row.committed,
                currency: row.currency,
                startsAt: row.startsAt,
                endsAt: row.endsAt,
                requestedAt: row.requestedAt,
              })),
              nextCursor: page.cursor,
            };
          }),
        )
        .handle(
          "getBoost",
          Effect.fn(function* ({ headers, params, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const boostId = yield* boostIdOf(params.boostId);
            return yield* readBoost(boostId, request.headers);
          }),
        )
        .handle(
          "pauseBoost",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const boostId = yield* boostIdOf(params.boostId);
            yield* ads
              .PauseBoost(
                { boostId },
                commandOptions(workspaceId, "ads.pauseBoost", headers, request.headers, params),
              )
              .pipe(answer({ BoostNotFound, CallInFlight }));
            return yield* readBoost(boostId, request.headers, answers);
          }),
        )
        .handle(
          "resumeBoost",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const boostId = yield* boostIdOf(params.boostId);
            yield* ads
              .ResumeBoost(
                { boostId },
                commandOptions(workspaceId, "ads.resumeBoost", headers, request.headers, params),
              )
              .pipe(answer({ BoostNotFound, CallInFlight }));
            return yield* readBoost(boostId, request.headers, answers);
          }),
        )
        .handle(
          "stopBoost",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const boostId = yield* boostIdOf(params.boostId);
            yield* ads
              .StopBoost(
                { boostId },
                commandOptions(workspaceId, "ads.stopBoost", headers, request.headers, params),
              )
              .pipe(answer({ BoostNotFound, CallInFlight }));
            return yield* readBoost(boostId, request.headers, answers);
          }),
        )
        .handle(
          "listCampaigns",
          Effect.fn(function* ({ headers, query, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
            if (decoded !== undefined && Option.isNone(decoded)) {
              return yield* InvalidCursor.make({});
            }
            const after =
              decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
            const page = yield* ads
              .Campaigns(
                { adAccountId },
                {
                  headers: atSurface("api", request.headers),
                  take: query.limit ?? defaultCampaignPageSize,
                  ...(after === undefined ? {} : { after }),
                },
              )
              .pipe(answer({ AdAccountNotFound }));
            return {
              items: page.entries.map((row) => ({
                id: row.campaignId,
                name: row.name,
                status: row.status,
              })),
              nextCursor: page.cursor === null ? null : yield* encodeCursor(page.cursor),
            };
          }),
        )
        .handle(
          "getAccountInsights",
          Effect.fn(function* ({ headers, query, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const insights = yield* ads
              .AccountInsights(
                { adAccountId, since: query.since, until: query.until },
                { headers: atSurface("api", request.headers) },
              )
              .pipe(answer({ AdAccountNotFound, InvalidRange: invalidRange }));
            return {
              adAccountId,
              currency: insights.currency,
              since: query.since,
              until: query.until,
              days: [...insights.days],
              totals: insights.totals,
            };
          }),
        )
        .handle(
          "getCampaignInsights",
          Effect.fn(function* ({ headers, query, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const insights = yield* ads
              .CampaignInsights(
                { adAccountId, since: query.since, until: query.until },
                { headers: atSurface("api", request.headers) },
              )
              .pipe(answer({ AdAccountNotFound, InvalidRange: invalidRange }));
            return {
              adAccountId,
              currency: insights.currency,
              since: query.since,
              until: query.until,
              campaigns: [...insights.campaigns],
            };
          }),
        )
        .handle(
          "getPostInsights",
          Effect.fn(function* ({ headers, query, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const rows = yield* ads
              .PostInsights(
                { postId: PostId.make(query.postId) },
                { headers: atSurface("api", request.headers) },
              )
              .pipe(answer({}));
            return {
              postId: query.postId,
              boosts: rows.map((row) => ({
                boostId: row.boostId,
                adAccountId: row.adAccountId,
                status: boostStatuses[row.status],
                currency: row.currency,
                campaignId: row.campaignId,
                spend: row.spend,
                impressions: row.impressions,
                clicks: row.clicks,
                results: row.results,
              })),
            };
          }),
        )
        // --- Phase B1: Standalone Ads & Full Hierarchy CRUD ------------------
        .handle(
          "createStandaloneAd",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const currency = yield* decodeWith(Currency, ["body", "currency"])(payload.currency);
            const targeting = yield* decodeWith(Targeting, ["body", "targeting"])(
              domainTargetingOf(payload.targeting),
            );
            const specialAdCategory = yield* decodeWith(SpecialAdCategory, [
              "body",
              "specialAdCategory",
            ])(payload.specialAdCategory ?? "none");
            const budget = domainBudgetOf(payload.budget);
            const startsAt = payload.startsAt ?? null;
            const beneficiary = payload.beneficiary ?? null;
            const payer = payload.payer ?? null;

            if (payload.validateOnly === true) {
              const account = yield* connectedAccount(adAccountId, request.headers);
              const networkAccountId = networkAccountOf(adAccountId);
              const network = networkOf(networkAccountId);
              const offers = yield* answers
                .Networks({}, { headers: atSurface("api", request.headers) })
                .pipe(answer({}));
              const offer = offers.find((each) => each.network === network);
              if (!traits[network].spends || offer?.mode !== "spend") {
                return yield* SpendingUnavailable.make({ network });
              }
              if (account.status !== "active") {
                return yield* AccountUnusable.make({ status: account.status });
              }
              if (currency !== account.currency) {
                return yield* CurrencyMismatch.make({
                  expected: account.currency,
                  given: currency,
                });
              }
              const { paused } = yield* managed.allowance(workspaceId);
              if (paused !== null) return yield* managedAdsLimit(paused);
              const now = yield* DateTime.now;
              const planned = planOf(
                {
                  budget,
                  startsAt,
                  endsAt: payload.endsAt,
                  targeting,
                  specialAdCategory,
                  beneficiary,
                  payer,
                },
                account.timeZone,
                now,
              );
              if (planned._tag === "Invalid") {
                return yield* InvalidBoost.make({ violations: [...planned.violations] });
              }
              const dryId =
                payload.commitmentId === undefined
                  ? BoostId.make(randomUUID())
                  : yield* decodeWith(BoostId, ["body", "commitmentId"])(payload.commitmentId);
              const ceilingState = yield* answers.Spending.get(networkAccountId, {
                headers: atSurface("api", request.headers),
              }).pipe(
                Effect.catchTag("MissingPermission", () => Effect.succeed(null)),
                answer({}),
              );
              if (ceilingState === null) return yield* SpendingOff.make({});
              const admitted = admit(ceilingState, {
                boostId: dryId,
                workspaceId,
                currency,
                months: planned.plan.months,
                committed: planned.plan.committed,
              });
              if (admitted._tag !== "SpendCommitted") {
                switch (admitted._tag) {
                  case "BoostExists":
                    return yield* BoostExists.make({ boostId: admitted.boostId });
                  case "SpendingOff":
                    return yield* SpendingOff.make({});
                  case "HeldElsewhere":
                    return yield* HeldElsewhere.make({});
                  case "CurrencyMismatch":
                    return yield* CurrencyMismatch.make({
                      expected: admitted.expected,
                      given: admitted.given,
                    });
                  case "CeilingExceeded":
                    return yield* ceilingExceeded(admitted);
                }
              }
              return {
                dryRun: true,
                status: payload.activate === true ? ("active" as const) : ("paused" as const),
                commitmentId: dryId,
                adAccountId,
                campaignId: null,
                adSetId: null,
                adId: null,
                creativeId: null,
                committed: planned.plan.committed,
                currency,
                months: [...planned.plan.months],
                startsAt: planned.plan.startsAt,
                endsAt: planned.plan.endsAt,
              };
            }

            const { validateOnly: _ignored, ...canonicalBody } = payload;
            const keys = idempotency(
              workspaceId,
              "ads.createStandaloneAd",
              headers["idempotency-key"],
              canonicalBody,
            );
            const callerId = payload.commitmentId !== undefined;
            const commitmentId = callerId
              ? yield* decodeWith(BoostId, ["body", "commitmentId"])(payload.commitmentId)
              : BoostId.make(keys.idOf("standalone"));

            const { adapter, reach } = yield* reachFor(adAccountId);
            const createCampaignOp = yield* requireManagementOp(adapter, "createCampaign");
            const createAdSetOp = yield* requireManagementOp(adapter, "createAdSet");
            const createAdOp = yield* requireManagementOp(adapter, "createAd");
            const setAdStatusOp = yield* requireManagementOp(adapter, "setAdStatus");
            const setAdSetStatusOp = yield* requireManagementOp(adapter, "setAdSetStatus");
            const setCampaignStatusOp = yield* requireManagementOp(adapter, "setCampaignStatus");

            const { reply: reserved } = yield* ads
              .ReserveSpend(
                {
                  commitmentId,
                  adAccountId,
                  budget,
                  currency,
                  startsAt,
                  endsAt: payload.endsAt,
                  targeting,
                  specialAdCategory,
                  beneficiary,
                  payer,
                },
                {
                  headers: atSurface("api", request.headers),
                  consistency: "strong",
                  ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
                },
              )
              .pipe(
                answer({
                  AdAccountNotFound,
                  SpendingUnavailable,
                  AccountUnusable,
                  CurrencyMismatch,
                  InvalidBoost: (rejection: { readonly violations: ReadonlyArray<string> }) =>
                    InvalidBoost.make({ violations: [...rejection.violations] }),
                  SpendingOff,
                  HeldElsewhere,
                  CeilingExceeded: ceilingExceeded,
                  BoostExists: callerId ? BoostExists : IdempotencyKeyReused,
                  LimitReached: managedAdsLimit,
                }),
              );

            const now = yield* DateTime.now;
            const effectiveStartsAt = startOf({ startsAt }, now);
            const networkAccountId = networkAccountOf(adAccountId);
            // Create campaign, ad set, and ad PAUSED first under the serial gate.
            const created = yield* gate
              .serial(
                networkAccountId,
                Effect.gen(function* () {
                  const campaign = yield* createCampaignOp({
                    ...reach,
                    name: payload.name,
                    objective: payload.objective,
                    specialAdCategory,
                  });
                  const adSet = yield* createAdSetOp({
                    ...reach,
                    campaignId: campaign.id,
                    name: payload.name,
                    objective: payload.objective,
                    optimizationGoal: payload.optimizationGoal,
                    bidStrategy: payload.bidStrategy,
                    bidAmount: payload.bidAmount,
                    budget: payload.budget,
                    startsAt: effectiveStartsAt,
                    endsAt: payload.endsAt,
                    targeting: payload.targeting,
                    beneficiary,
                    payer,
                  });
                  const ad = yield* createAdOp({
                    ...reach,
                    adSetId: adSet.id,
                    name: payload.name,
                    creative: payload.creative,
                  });
                  return { campaign, adSet, ad };
                }),
              )
              .pipe(
                Effect.tapError(() => releaseCommitment(adAccountId, commitmentId)),
                Effect.mapError(mapNetworkError(adAccountId)),
              );

            if (payload.activate !== true) {
              yield* pauseCommitment(adAccountId, commitmentId, reserved.committed);
              return {
                dryRun: false,
                status: "paused" as const,
                commitmentId,
                adAccountId,
                campaignId: created.campaign.id,
                adSetId: created.adSet.id,
                adId: created.ad.id,
                creativeId: created.ad.creativeId,
                committed: reserved.committed,
                currency,
                months: [...reserved.months],
                startsAt: effectiveStartsAt,
                endsAt: payload.endsAt,
              };
            }

            // Enable innermost-out: ad -> adSet -> campaign.
            yield* gate
              .serial(
                networkAccountId,
                Effect.gen(function* () {
                  yield* setAdStatusOp({ ...reach, adId: created.ad.id, status: "active" });
                  yield* setAdSetStatusOp({
                    ...reach,
                    adSetId: created.adSet.id,
                    status: "active",
                  });
                }),
              )
              .pipe(
                Effect.tapError(() => releaseCommitment(adAccountId, commitmentId)),
                Effect.mapError(mapNetworkError(adAccountId)),
              );

            const activation = yield* gate
              .serial(
                networkAccountId,
                setCampaignStatusOp({
                  ...reach,
                  campaignId: created.campaign.id,
                  status: "active",
                }),
              )
              .pipe(Effect.result);

            let finalStatus: "active" | "paused" | "unconfirmed" = "active";
            if (activation._tag === "Failure") {
              if (
                activation.failure._tag === "OutcomeUnknown" ||
                activation.failure._tag === "Lost"
              ) {
                const settled = yield* settleActivationOutcome(adapter, reach, created.campaign.id);
                finalStatus =
                  settled === "active" ? "active" : settled === "paused" ? "paused" : "unconfirmed";
                if (finalStatus === "paused") {
                  yield* pauseCommitment(adAccountId, commitmentId, reserved.committed);
                }
              } else {
                yield* releaseCommitment(adAccountId, commitmentId);
                return yield* mapNetworkError(adAccountId)(activation.failure);
              }
            }

            if (finalStatus === "active") {
              yield* managed.count(adAccountId, [created.ad.id], yield* nowDate);
            }

            return {
              dryRun: false,
              status: finalStatus,
              commitmentId,
              adAccountId,
              campaignId: created.campaign.id,
              adSetId: created.adSet.id,
              adId: created.ad.id,
              creativeId: created.ad.creativeId,
              committed: reserved.committed,
              currency,
              months: [...reserved.months],
              startsAt: effectiveStartsAt,
              endsAt: payload.endsAt,
            };
          }),
        )
        .handle(
          "createCampaign",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign");
            const createOp = yield* requireManagementOp(adapter, "createCampaign");
            const setStatusOp = yield* requireManagementOp(adapter, "setCampaignStatus");

            let reservedId: BoostId | null = null;
            let reservedAmount = 0;
            if (payload.budget !== undefined) {
              const currency = yield* decodeWith(Currency, ["body", "currency"])(
                payload.currency ?? account.currency,
              );
              const targeting =
                payload.targeting === undefined
                  ? fallbackTargeting
                  : yield* decodeWith(Targeting, ["body", "targeting"])(
                      domainTargetingOf(payload.targeting),
                    );
              const specialAdCategory = yield* decodeWith(SpecialAdCategory, [
                "body",
                "specialAdCategory",
              ])(payload.specialAdCategory ?? "none");
              const now = yield* DateTime.now;
              const keys = idempotency(
                workspaceId,
                "ads.createCampaign",
                headers["idempotency-key"],
                payload,
              );
              reservedId = BoostId.make(keys.idOf("campaign"));
              const { reply } = yield* ads
                .ReserveSpend(
                  {
                    commitmentId: reservedId,
                    adAccountId,
                    budget: domainBudgetOf(payload.budget),
                    currency,
                    startsAt: payload.startsAt ?? null,
                    endsAt: payload.endsAt ?? defaultEndDate(now),
                    targeting,
                    specialAdCategory,
                    beneficiary: payload.beneficiary ?? null,
                    payer: payload.payer ?? null,
                  },
                  {
                    headers: atSurface("api", request.headers),
                    consistency: "strong",
                    ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
                  },
                )
                .pipe(
                  answer({
                    AdAccountNotFound,
                    SpendingUnavailable,
                    AccountUnusable,
                    CurrencyMismatch,
                    InvalidBoost: (rejection: { readonly violations: ReadonlyArray<string> }) =>
                      InvalidBoost.make({ violations: [...rejection.violations] }),
                    SpendingOff,
                    HeldElsewhere,
                    CeilingExceeded: ceilingExceeded,
                    BoostExists: IdempotencyKeyReused,
                    LimitReached: managedAdsLimit,
                  }),
                );
              reservedAmount = reply.committed;
            } else if (payload.status === "active") {
              yield* verifyActivationAllowed({
                adAccountId,
                workspaceId,
                headers: request.headers,
                answers,
                managed,
              });
            }

            const networkAccountId = networkAccountOf(adAccountId);
            const created = yield* gate
              .serial(
                networkAccountId,
                createOp({
                  ...reach,
                  name: payload.name,
                  objective: payload.objective,
                  budget: payload.budget,
                  spendCap: payload.spendCap,
                  specialAdCategory: payload.specialAdCategory,
                }),
              )
              .pipe(
                Effect.tapError(() =>
                  reservedId === null ? Effect.void : releaseCommitment(adAccountId, reservedId),
                ),
                Effect.mapError(mapNetworkError(adAccountId, "campaign")),
              );

            if (payload.status === "active") {
              const activated = yield* gate
                .serial(
                  networkAccountId,
                  setStatusOp({ ...reach, campaignId: created.id, status: "active" }),
                )
                .pipe(Effect.result);
              if (activated._tag === "Failure") {
                if (
                  activated.failure._tag === "OutcomeUnknown" ||
                  activated.failure._tag === "Lost"
                ) {
                  const status = yield* settleActivationOutcome(adapter, reach, created.id);
                  return toCampaignDetails(adAccountId, account.currency, { ...created, status });
                }
                if (reservedId !== null) yield* releaseCommitment(adAccountId, reservedId);
                return yield* mapNetworkError(
                  adAccountId,
                  "campaign",
                  created.id,
                )(activated.failure);
              }
              yield* managed.count(adAccountId, [created.id], yield* nowDate);
              return toCampaignDetails(adAccountId, account.currency, activated.success);
            }

            if (reservedId !== null) {
              yield* pauseCommitment(adAccountId, reservedId, reservedAmount);
            }
            return toCampaignDetails(adAccountId, account.currency, created);
          }),
        )
        .handle(
          "bulkSetCampaignStatus",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            const activating = payload.status === "active";
            yield* requirePermission(
              actor,
              workspaceId,
              activating ? canSpendAds : canPauseOrDeleteAds,
              { forbidImpersonation: activating },
            );
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            if (activating) {
              yield* verifyActivationAllowed({
                adAccountId,
                workspaceId,
                headers: request.headers,
                answers,
                managed,
              });
            } else {
              yield* connectedAccount(adAccountId, request.headers);
            }
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign");
            const setStatusOp = yield* requireManagementOp(adapter, "setCampaignStatus");
            const networkAccountId = networkAccountOf(adAccountId);
            const results: Array<{
              readonly campaignId: string;
              readonly status: AdEntityStatus;
              readonly ok: boolean;
              readonly errorCode: string | null;
            }> = [];
            const activatedIds: Array<string> = [];
            for (const campaignId of payload.campaignIds) {
              const outcome = yield* gate
                .serial(
                  networkAccountId,
                  setStatusOp({ ...reach, campaignId, status: payload.status }),
                )
                .pipe(Effect.result);
              if (outcome._tag === "Success") {
                results.push({
                  campaignId,
                  status: outcome.success.status,
                  ok: true,
                  errorCode: null,
                });
                if (outcome.success.status === "active" || outcome.success.status === "inReview") {
                  activatedIds.push(campaignId);
                }
              } else if (
                activating &&
                (outcome.failure._tag === "OutcomeUnknown" || outcome.failure._tag === "Lost")
              ) {
                const settled = yield* settleActivationOutcome(adapter, reach, campaignId);
                results.push({
                  campaignId,
                  status: settled,
                  ok: settled === "active",
                  errorCode: settled === "active" ? null : "outcome_unknown",
                });
              } else {
                const err = mapNetworkError(adAccountId, "campaign", campaignId)(outcome.failure);
                results.push({
                  campaignId,
                  status: "other",
                  ok: false,
                  errorCode: err._tag,
                });
              }
            }
            if (activatedIds.length > 0) {
              yield* managed.count(adAccountId, activatedIds, yield* nowDate);
            }
            return { results };
          }),
        )
        .handle(
          "getCampaign",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign", params.campaignId);
            const getOp = yield* requireManagementOp(adapter, "getCampaign");
            const found = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                getOp({ ...reach, campaignId: params.campaignId }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "campaign", params.campaignId)));
            if (found === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "campaign",
                objectId: params.campaignId,
              });
            }
            return toCampaignDetails(adAccountId, account.currency, found);
          }),
        )
        .handle(
          "updateCampaign",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign", params.campaignId);
            const updateOp = yield* requireManagementOp(adapter, "updateCampaign");

            let reservedId: BoostId | null = null;
            if (payload.budget !== undefined) {
              const currency = yield* decodeWith(Currency, ["body", "currency"])(
                payload.currency ?? account.currency,
              );
              const targeting =
                payload.targeting === undefined
                  ? fallbackTargeting
                  : yield* decodeWith(Targeting, ["body", "targeting"])(
                      domainTargetingOf(payload.targeting),
                    );
              const now = yield* DateTime.now;
              const keys = idempotency(
                workspaceId,
                "ads.updateCampaign",
                headers["idempotency-key"],
                { params, payload },
                params.campaignId,
              );
              reservedId = BoostId.make(keys.idOf("campaign-update"));
              yield* ads
                .ReserveSpend(
                  {
                    commitmentId: reservedId,
                    adAccountId,
                    budget: domainBudgetOf(payload.budget),
                    currency,
                    startsAt: null,
                    endsAt: payload.endsAt ?? defaultEndDate(now),
                    targeting,
                    specialAdCategory: "none",
                    beneficiary: payload.beneficiary ?? null,
                    payer: payload.payer ?? null,
                  },
                  {
                    headers: atSurface("api", request.headers),
                    consistency: "strong",
                    ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
                  },
                )
                .pipe(
                  answer({
                    AdAccountNotFound,
                    SpendingUnavailable,
                    AccountUnusable,
                    CurrencyMismatch,
                    InvalidBoost: (rejection: { readonly violations: ReadonlyArray<string> }) =>
                      InvalidBoost.make({ violations: [...rejection.violations] }),
                    SpendingOff,
                    HeldElsewhere,
                    CeilingExceeded: ceilingExceeded,
                    BoostExists: IdempotencyKeyReused,
                    LimitReached: managedAdsLimit,
                  }),
                );
            }

            const updated = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                updateOp({
                  ...reach,
                  campaignId: params.campaignId,
                  name: payload.name,
                  budget: payload.budget,
                  spendCap: payload.spendCap,
                }),
              )
              .pipe(
                Effect.tapError(() =>
                  reservedId === null ? Effect.void : releaseCommitment(adAccountId, reservedId),
                ),
                Effect.mapError(mapNetworkError(adAccountId, "campaign", params.campaignId)),
              );
            return toCampaignDetails(adAccountId, account.currency, updated);
          }),
        )
        .handle(
          "deleteCampaign",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign", params.campaignId);
            const deleteOp = yield* requireManagementOp(adapter, "deleteCampaign");
            yield* gate
              .serial(
                networkAccountOf(adAccountId),
                deleteOp({ ...reach, campaignId: params.campaignId }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "campaign", params.campaignId)));
          }),
        )
        .handle(
          "setCampaignStatus",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            const activating = payload.status === "active";
            yield* requirePermission(
              actor,
              workspaceId,
              activating ? canSpendAds : canPauseOrDeleteAds,
              { forbidImpersonation: activating },
            );
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const account = activating
              ? yield* verifyActivationAllowed({
                  adAccountId,
                  workspaceId,
                  headers: request.headers,
                  answers,
                  managed,
                })
              : yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign", params.campaignId);
            const setStatusOp = yield* requireManagementOp(adapter, "setCampaignStatus");
            const result = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                setStatusOp({ ...reach, campaignId: params.campaignId, status: payload.status }),
              )
              .pipe(Effect.result);
            if (result._tag === "Failure") {
              if (
                activating &&
                (result.failure._tag === "OutcomeUnknown" || result.failure._tag === "Lost")
              ) {
                const settled = yield* settleActivationOutcome(adapter, reach, params.campaignId);
                return {
                  id: params.campaignId,
                  adAccountId,
                  name: params.campaignId,
                  status: settled,
                  objective: null,
                  buyingType: null,
                  dailyBudget: null,
                  lifetimeBudget: null,
                  spendCap: null,
                  currency: account.currency,
                  createdAt: null,
                  updatedAt: null,
                };
              }
              return yield* mapNetworkError(
                adAccountId,
                "campaign",
                params.campaignId,
              )(result.failure);
            }
            if (result.success.status === "active" || result.success.status === "inReview") {
              yield* managed.count(adAccountId, [result.success.id], yield* nowDate);
            }
            return toCampaignDetails(adAccountId, account.currency, result.success);
          }),
        )
        .handle(
          "duplicateCampaign",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const activating = payload.status === "active";
            if (activating) {
              yield* verifyActivationAllowed({
                adAccountId,
                workspaceId,
                headers: request.headers,
                answers,
                managed,
              });
            } else {
              yield* connectedAccount(adAccountId, request.headers);
            }
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign", params.campaignId);
            const dupOp = yield* requireManagementOp(adapter, "duplicateCampaign");
            const copied = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                dupOp({
                  ...reach,
                  objectId: params.campaignId,
                  name: payload.name,
                  deepCopy: payload.deepCopy,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "campaign", params.campaignId)));
            let status: AdEntityStatus = copied.status;
            if (activating) {
              const setStatusOp = yield* requireManagementOp(adapter, "setCampaignStatus");
              const turned = yield* gate
                .serial(
                  networkAccountOf(adAccountId),
                  setStatusOp({ ...reach, campaignId: copied.copiedId, status: "active" }),
                )
                .pipe(Effect.result);
              if (turned._tag === "Success") {
                status = turned.success.status;
                yield* managed.count(adAccountId, [copied.copiedId], yield* nowDate);
              } else if (
                turned.failure._tag === "OutcomeUnknown" ||
                turned.failure._tag === "Lost"
              ) {
                status = yield* settleActivationOutcome(adapter, reach, copied.copiedId);
              } else {
                return yield* mapNetworkError(
                  adAccountId,
                  "campaign",
                  copied.copiedId,
                )(turned.failure);
              }
            }
            return { sourceId: params.campaignId, copiedId: copied.copiedId, status };
          }),
        )
        .handle(
          "getAdsTree",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId);
            const listCampaignsOp = yield* requireManagementOp(adapter, "listCampaigns");
            const listAdSetsOp = yield* requireManagementOp(adapter, "listAdSets");
            const listAdsOp = yield* requireManagementOp(adapter, "listAds");

            if (
              (query.since !== undefined && query.until === undefined) ||
              (query.since === undefined && query.until !== undefined) ||
              (query.since !== undefined &&
                query.until !== undefined &&
                query.since > query.until) ||
              (query.compareSince !== undefined && query.compareUntil === undefined) ||
              (query.compareSince === undefined && query.compareUntil !== undefined) ||
              (query.compareSince !== undefined &&
                query.compareUntil !== undefined &&
                query.compareSince > query.compareUntil)
            ) {
              return yield* InvalidDateRange.make({
                message: "Provide balanced `since`/`until` dates running forwards.",
              });
            }

            const networkAccountId = networkAccountOf(adAccountId);
            const { campaignsPage, adSetsPage, adsPage } = yield* gate
              .serial(
                networkAccountId,
                Effect.gen(function* () {
                  const campaignsPage = yield* listCampaignsOp({ ...reach, limit: 200 });
                  const adSetsPage = yield* listAdSetsOp({ ...reach, limit: 200 });
                  const adsPage = yield* listAdsOp({ ...reach, limit: 200 });
                  return { campaignsPage, adSetsPage, adsPage };
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId)));

            const metricsByObject = (
              days: ReadonlyArray<{
                readonly objectId: string;
                readonly spend: number;
                readonly impressions: number;
                readonly clicks: number;
                readonly results: number | null;
              }>,
            ) => {
              const byId = new Map<
                string,
                { spend: number; impressions: number; clicks: number; results: number | null }
              >();
              for (const row of days) {
                const prev = byId.get(row.objectId) ?? {
                  spend: 0,
                  impressions: 0,
                  clicks: 0,
                  results: null,
                };
                prev.spend += row.spend;
                prev.impressions += row.impressions;
                prev.clicks += row.clicks;
                if (row.results !== null) prev.results = (prev.results ?? 0) + row.results;
                byId.set(row.objectId, prev);
              }
              return byId;
            };

            const allObjectIds = [
              ...campaignsPage.items.map((c) => c.id),
              ...adsPage.items.map((a) => a.id),
            ];
            const primaryDays =
              query.since !== undefined && query.until !== undefined && allObjectIds.length > 0
                ? yield* insightsStore.days(
                    adAccountId,
                    { since: query.since, until: query.until },
                    { _tag: "Objects", objectIds: allObjectIds },
                  )
                : [];
            const compareDays =
              query.compareSince !== undefined &&
              query.compareUntil !== undefined &&
              allObjectIds.length > 0
                ? yield* insightsStore.days(
                    adAccountId,
                    { since: query.compareSince, until: query.compareUntil },
                    { _tag: "Objects", objectIds: allObjectIds },
                  )
                : null;

            const primaryMap = metricsByObject(primaryDays);
            const compareMap = compareDays === null ? null : metricsByObject(compareDays);
            const metricsFor = (map: ReturnType<typeof metricsByObject>, id: string) => {
              const found = map.get(id);
              return found === undefined ? emptyTreeMetrics : treeMetricsOf(found);
            };

            const adsBySet = new Map<string, Array<ManagedAd>>();
            for (const ad of adsPage.items) {
              const list = adsBySet.get(ad.adSetId) ?? [];
              list.push(ad);
              adsBySet.set(ad.adSetId, list);
            }

            const setsByCampaign = new Map<string, Array<ManagedAdSet>>();
            for (const adSet of adSetsPage.items) {
              const list = setsByCampaign.get(adSet.campaignId) ?? [];
              list.push(adSet);
              setsByCampaign.set(adSet.campaignId, list);
            }

            const campaignsTree = campaignsPage.items.map((campaign) => {
              const childSets = (setsByCampaign.get(campaign.id) ?? []).map((adSet) => {
                const childAds = (adsBySet.get(adSet.id) ?? []).map((ad) => ({
                  id: ad.id,
                  name: ad.name,
                  status: ad.status,
                  creativeId: ad.creativeId,
                  metrics: metricsFor(primaryMap, ad.id),
                  comparison: compareMap === null ? null : metricsFor(compareMap, ad.id),
                }));
                return {
                  id: adSet.id,
                  name: adSet.name,
                  status: adSet.status,
                  dailyBudget: adSet.dailyBudget,
                  lifetimeBudget: adSet.lifetimeBudget,
                  metrics: sumTreeMetrics(childAds.map((a) => a.metrics)),
                  comparison:
                    compareMap === null
                      ? null
                      : sumTreeMetrics(childAds.map((a) => a.comparison ?? emptyTreeMetrics)),
                  ads: childAds,
                };
              });
              const campaignPrimary = primaryMap.has(campaign.id)
                ? metricsFor(primaryMap, campaign.id)
                : sumTreeMetrics(childSets.map((s) => s.metrics));
              const campaignCompare =
                compareMap === null
                  ? null
                  : compareMap.has(campaign.id)
                    ? metricsFor(compareMap, campaign.id)
                    : sumTreeMetrics(childSets.map((s) => s.comparison ?? emptyTreeMetrics));
              return {
                id: campaign.id,
                name: campaign.name,
                status: campaign.status,
                objective: campaign.objective,
                dailyBudget: campaign.dailyBudget,
                lifetimeBudget: campaign.lifetimeBudget,
                metrics: campaignPrimary,
                comparison: campaignCompare,
                adSets: childSets,
              };
            });

            return {
              adAccountId,
              currency: account.currency,
              since: query.since ?? null,
              until: query.until ?? null,
              compareSince: query.compareSince ?? null,
              compareUntil: query.compareUntil ?? null,
              totals: sumTreeMetrics(campaignsTree.map((c) => c.metrics)),
              comparisonTotals:
                compareMap === null
                  ? null
                  : sumTreeMetrics(campaignsTree.map((c) => c.comparison ?? emptyTreeMetrics)),
              campaigns: campaignsTree,
            };
          }),
        )
        .handle(
          "listAdSets",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
            if (decoded !== undefined && Option.isNone(decoded)) {
              return yield* InvalidCursor.make({});
            }
            const cursor =
              decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
            const { adapter, reach } = yield* reachFor(adAccountId, "adSet");
            const listOp = yield* requireManagementOp(adapter, "listAdSets");
            const page = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                listOp({
                  ...reach,
                  ...(query.campaignId === undefined ? {} : { campaignId: query.campaignId }),
                  limit: query.limit ?? defaultAdSetPageSize,
                  ...(cursor === undefined ? {} : { cursor }),
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "adSet")));
            return {
              items: page.items.map((row) => toAdSet(adAccountId, account.currency, row)),
              nextCursor: page.nextCursor === null ? null : yield* encodeCursor(page.nextCursor),
            };
          }),
        )
        .handle(
          "createAdSet",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const currency = yield* decodeWith(Currency, ["body", "currency"])(payload.currency);
            const targeting = yield* decodeWith(Targeting, ["body", "targeting"])(
              domainTargetingOf(payload.targeting),
            );
            const specialAdCategory = yield* decodeWith(SpecialAdCategory, [
              "body",
              "specialAdCategory",
            ])(payload.specialAdCategory ?? "none");
            const { adapter, reach } = yield* reachFor(adAccountId, "adSet");
            const createOp = yield* requireManagementOp(adapter, "createAdSet");
            const setStatusOp = yield* requireManagementOp(adapter, "setAdSetStatus");

            const keys = idempotency(
              workspaceId,
              "ads.createAdSet",
              headers["idempotency-key"],
              payload,
            );
            const commitmentId = BoostId.make(keys.idOf("adset"));
            const { reply: reserved } = yield* ads
              .ReserveSpend(
                {
                  commitmentId,
                  adAccountId,
                  budget: domainBudgetOf(payload.budget),
                  currency,
                  startsAt: payload.startsAt ?? null,
                  endsAt: payload.endsAt,
                  targeting,
                  specialAdCategory,
                  beneficiary: payload.beneficiary ?? null,
                  payer: payload.payer ?? null,
                },
                {
                  headers: atSurface("api", request.headers),
                  consistency: "strong",
                  ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
                },
              )
              .pipe(
                answer({
                  AdAccountNotFound,
                  SpendingUnavailable,
                  AccountUnusable,
                  CurrencyMismatch,
                  InvalidBoost: (rejection: { readonly violations: ReadonlyArray<string> }) =>
                    InvalidBoost.make({ violations: [...rejection.violations] }),
                  SpendingOff,
                  HeldElsewhere,
                  CeilingExceeded: ceilingExceeded,
                  BoostExists: IdempotencyKeyReused,
                  LimitReached: managedAdsLimit,
                }),
              );

            const effectiveStartsAt = startOf(
              { startsAt: payload.startsAt ?? null },
              yield* DateTime.now,
            );
            const networkAccountId = networkAccountOf(adAccountId);
            const created = yield* gate
              .serial(
                networkAccountId,
                createOp({
                  ...reach,
                  campaignId: payload.campaignId,
                  name: payload.name,
                  optimizationGoal: payload.optimizationGoal,
                  bidStrategy: payload.bidStrategy,
                  bidAmount: payload.bidAmount,
                  budget: payload.budget,
                  startsAt: effectiveStartsAt,
                  endsAt: payload.endsAt,
                  targeting: payload.targeting,
                  beneficiary: payload.beneficiary ?? null,
                  payer: payload.payer ?? null,
                }),
              )
              .pipe(
                Effect.tapError(() => releaseCommitment(adAccountId, commitmentId)),
                Effect.mapError(mapNetworkError(adAccountId, "adSet")),
              );

            if (payload.status === "active") {
              const turned = yield* gate
                .serial(
                  networkAccountId,
                  setStatusOp({ ...reach, adSetId: created.id, status: "active" }),
                )
                .pipe(Effect.result);
              if (turned._tag === "Failure") {
                if (turned.failure._tag === "OutcomeUnknown" || turned.failure._tag === "Lost") {
                  const status = yield* settleActivationOutcome(adapter, reach, created.id);
                  return toAdSet(adAccountId, account.currency, { ...created, status });
                }
                yield* releaseCommitment(adAccountId, commitmentId);
                return yield* mapNetworkError(adAccountId, "adSet", created.id)(turned.failure);
              }
              return toAdSet(adAccountId, account.currency, turned.success);
            }

            yield* pauseCommitment(adAccountId, commitmentId, reserved.committed);
            return toAdSet(adAccountId, account.currency, created);
          }),
        )
        .handle(
          "getAdSet",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "adSet", params.adSetId);
            const getOp = yield* requireManagementOp(adapter, "getAdSet");
            const found = yield* gate
              .serial(networkAccountOf(adAccountId), getOp({ ...reach, adSetId: params.adSetId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "adSet", params.adSetId)));
            if (found === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "adSet",
                objectId: params.adSetId,
              });
            }
            return toAdSet(adAccountId, account.currency, found);
          }),
        )
        .handle(
          "updateAdSet",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "adSet", params.adSetId);
            const updateOp = yield* requireManagementOp(adapter, "updateAdSet");

            let reservedId: BoostId | null = null;
            if (payload.budget !== undefined) {
              const currency = yield* decodeWith(Currency, ["body", "currency"])(
                payload.currency ?? account.currency,
              );
              const targeting =
                payload.targeting === undefined
                  ? fallbackTargeting
                  : yield* decodeWith(Targeting, ["body", "targeting"])(
                      domainTargetingOf(payload.targeting),
                    );
              const now = yield* DateTime.now;
              const keys = idempotency(
                workspaceId,
                "ads.updateAdSet",
                headers["idempotency-key"],
                {
                  params,
                  payload,
                },
                params.adSetId,
              );
              reservedId = BoostId.make(keys.idOf("adset-update"));
              yield* ads
                .ReserveSpend(
                  {
                    commitmentId: reservedId,
                    adAccountId,
                    budget: domainBudgetOf(payload.budget),
                    currency,
                    startsAt: null,
                    endsAt: payload.endsAt ?? defaultEndDate(now),
                    targeting,
                    specialAdCategory: "none",
                    beneficiary: payload.beneficiary ?? null,
                    payer: payload.payer ?? null,
                  },
                  {
                    headers: atSurface("api", request.headers),
                    consistency: "strong",
                    ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
                  },
                )
                .pipe(
                  answer({
                    AdAccountNotFound,
                    SpendingUnavailable,
                    AccountUnusable,
                    CurrencyMismatch,
                    InvalidBoost: (rejection: { readonly violations: ReadonlyArray<string> }) =>
                      InvalidBoost.make({ violations: [...rejection.violations] }),
                    SpendingOff,
                    HeldElsewhere,
                    CeilingExceeded: ceilingExceeded,
                    BoostExists: IdempotencyKeyReused,
                    LimitReached: managedAdsLimit,
                  }),
                );
            }

            const updated = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                updateOp({
                  ...reach,
                  adSetId: params.adSetId,
                  name: payload.name,
                  budget: payload.budget,
                  bidAmount: payload.bidAmount,
                  endsAt: payload.endsAt,
                  targeting: payload.targeting,
                  beneficiary: payload.beneficiary,
                  payer: payload.payer,
                }),
              )
              .pipe(
                Effect.tapError(() =>
                  reservedId === null ? Effect.void : releaseCommitment(adAccountId, reservedId),
                ),
                Effect.mapError(mapNetworkError(adAccountId, "adSet", params.adSetId)),
              );
            return toAdSet(adAccountId, account.currency, updated);
          }),
        )
        .handle(
          "deleteAdSet",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "adSet", params.adSetId);
            const deleteOp = yield* requireManagementOp(adapter, "deleteAdSet");
            yield* gate
              .serial(
                networkAccountOf(adAccountId),
                deleteOp({ ...reach, adSetId: params.adSetId }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "adSet", params.adSetId)));
          }),
        )
        .handle(
          "setAdSetStatus",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            const activating = payload.status === "active";
            yield* requirePermission(
              actor,
              workspaceId,
              activating ? canSpendAds : canPauseOrDeleteAds,
              { forbidImpersonation: activating },
            );
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const account = activating
              ? yield* verifyActivationAllowed({
                  adAccountId,
                  workspaceId,
                  headers: request.headers,
                  answers,
                  managed,
                })
              : yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "adSet", params.adSetId);
            const setStatusOp = yield* requireManagementOp(adapter, "setAdSetStatus");
            const result = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                setStatusOp({ ...reach, adSetId: params.adSetId, status: payload.status }),
              )
              .pipe(Effect.result);
            if (result._tag === "Failure") {
              if (
                activating &&
                (result.failure._tag === "OutcomeUnknown" || result.failure._tag === "Lost")
              ) {
                const status = yield* settleActivationOutcome(adapter, reach, params.adSetId);
                return {
                  id: params.adSetId,
                  adAccountId,
                  campaignId: "",
                  name: params.adSetId,
                  status,
                  optimizationGoal: null,
                  billingEvent: null,
                  bidStrategy: null,
                  bidAmount: null,
                  dailyBudget: null,
                  lifetimeBudget: null,
                  currency: account.currency,
                  startsAt: null,
                  endsAt: null,
                  targeting: null,
                };
              }
              return yield* mapNetworkError(adAccountId, "adSet", params.adSetId)(result.failure);
            }
            return toAdSet(adAccountId, account.currency, result.success);
          }),
        )
        .handle(
          "duplicateAdSet",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const activating = payload.status === "active";
            if (activating) {
              yield* verifyActivationAllowed({
                adAccountId,
                workspaceId,
                headers: request.headers,
                answers,
                managed,
              });
            } else {
              yield* connectedAccount(adAccountId, request.headers);
            }
            const { adapter, reach } = yield* reachFor(adAccountId, "adSet", params.adSetId);
            const dupOp = yield* requireManagementOp(adapter, "duplicateAdSet");
            const copied = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                dupOp({
                  ...reach,
                  objectId: params.adSetId,
                  name: payload.name,
                  parentId: payload.parentId,
                  deepCopy: payload.deepCopy,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "adSet", params.adSetId)));
            let status: AdEntityStatus = copied.status;
            if (activating) {
              const setStatusOp = yield* requireManagementOp(adapter, "setAdSetStatus");
              const turned = yield* gate
                .serial(
                  networkAccountOf(adAccountId),
                  setStatusOp({ ...reach, adSetId: copied.copiedId, status: "active" }),
                )
                .pipe(Effect.result);
              if (turned._tag === "Success") {
                status = turned.success.status;
              } else if (
                turned.failure._tag === "OutcomeUnknown" ||
                turned.failure._tag === "Lost"
              ) {
                status = yield* settleActivationOutcome(adapter, reach, copied.copiedId);
              } else {
                return yield* mapNetworkError(
                  adAccountId,
                  "adSet",
                  copied.copiedId,
                )(turned.failure);
              }
            }
            return { sourceId: params.adSetId, copiedId: copied.copiedId, status };
          }),
        )
        .handle(
          "listAlerts",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const filterAccountId =
              query.adAccountId === undefined
                ? null
                : yield* accountIdIn(query.adAccountId, workspaceId);
            const asCaller = { headers: atSurface("api", request.headers) };
            const accountsPage = yield* ads
              .Accounts({}, { ...asCaller, take: 200 })
              .pipe(answer({}));
            const boostsPage = yield* ads
              .Boosts(filterAccountId === null ? {} : { adAccountId: filterAccountId }, {
                ...asCaller,
                take: 100,
              })
              .pipe(answer({}));
            const dismissed = yield* alertDismissals.list(workspaceId);
            const now = yield* DateTime.now;
            const items: Array<AdAlert> = [];

            for (const acct of accountsPage.entries) {
              if (filterAccountId !== null && acct.adAccountId !== filterAccountId) continue;
              if (acct.status !== "active") {
                const id = `account-unusable:${acct.adAccountId}:${acct.status}`;
                const isDismissed = dismissed.has(id);
                if (query.includeDismissed === "true" || !isDismissed) {
                  items.push({
                    id,
                    adAccountId: acct.adAccountId,
                    kind: "accountUnusable",
                    severity: "critical",
                    objectKind: "account",
                    objectId: acct.adAccountId,
                    code: acct.status,
                    dismissed: isDismissed,
                    detectedAt: acct.readAt ?? now,
                  });
                }
              }
              if (
                acct.spendCap !== null &&
                acct.amountSpent !== null &&
                acct.spendCap > 0 &&
                acct.amountSpent / acct.spendCap >= 0.85
              ) {
                const id = `spend-cap:${acct.adAccountId}`;
                const isDismissed = dismissed.has(id);
                if (query.includeDismissed === "true" || !isDismissed) {
                  items.push({
                    id,
                    adAccountId: acct.adAccountId,
                    kind: "spendCapNearing",
                    severity: "warning",
                    objectKind: "account",
                    objectId: acct.adAccountId,
                    code: "spend_cap_85_pct",
                    dismissed: isDismissed,
                    detectedAt: acct.readAt ?? now,
                  });
                }
              }
            }

            for (const row of boostsPage.entries) {
              if (row.status === "Unconfirmed") {
                const id = `unconfirmed-boost:${row.boostId}`;
                const isDismissed = dismissed.has(id);
                if (query.includeDismissed === "true" || !isDismissed) {
                  items.push({
                    id,
                    adAccountId: row.adAccountId,
                    kind: "unconfirmedBoost",
                    severity: "critical",
                    objectKind: "boost",
                    objectId: row.boostId,
                    code: "activation_unconfirmed",
                    dismissed: isDismissed,
                    detectedAt: row.requestedAt,
                  });
                }
              }
            }

            return { items };
          }),
        )
        .handle(
          "dismissAlert",
          Effect.fn(function* ({ headers, params, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            if (params.alertId.trim() === "") {
              return yield* AdObjectNotFound.make({
                objectKind: "alert",
                objectId: params.alertId,
              });
            }
            yield* alertDismissals.dismiss(workspaceId, params.alertId, yield* nowDate);
          }),
        )
        .handle(
          "listAds",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
            if (decoded !== undefined && Option.isNone(decoded)) {
              return yield* InvalidCursor.make({});
            }
            const cursor =
              decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
            const { adapter, reach } = yield* reachFor(adAccountId, "ad");
            const listOp = yield* requireManagementOp(adapter, "listAds");
            const page = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                listOp({
                  ...reach,
                  ...(query.campaignId === undefined ? {} : { campaignId: query.campaignId }),
                  ...(query.adSetId === undefined ? {} : { adSetId: query.adSetId }),
                  limit: query.limit ?? defaultAdPageSize,
                  ...(cursor === undefined ? {} : { cursor }),
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "ad")));
            return {
              items: page.items.map((row) => toAd(adAccountId, row)),
              nextCursor: page.nextCursor === null ? null : yield* encodeCursor(page.nextCursor),
            };
          }),
        )
        .handle(
          "getAd",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "ad", params.adId);
            const getOp = yield* requireManagementOp(adapter, "getAd");
            const found = yield* gate
              .serial(networkAccountOf(adAccountId), getOp({ ...reach, adId: params.adId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", params.adId)));
            if (found === null) {
              return yield* AdObjectNotFound.make({ objectKind: "ad", objectId: params.adId });
            }
            return toAd(adAccountId, found);
          }),
        )
        .handle(
          "updateAd",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "ad", params.adId);
            const updateOp = yield* requireManagementOp(adapter, "updateAd");
            const updated = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                updateOp({
                  ...reach,
                  adId: params.adId,
                  name: payload.name,
                  creative: payload.creative,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", params.adId)));
            return toAd(adAccountId, updated);
          }),
        )
        .handle(
          "deleteAd",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "ad", params.adId);
            const deleteOp = yield* requireManagementOp(adapter, "deleteAd");
            yield* gate
              .serial(networkAccountOf(adAccountId), deleteOp({ ...reach, adId: params.adId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", params.adId)));
          }),
        )
        .handle(
          "setAdStatus",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            const activating = payload.status === "active";
            yield* requirePermission(
              actor,
              workspaceId,
              activating ? canSpendAds : canPauseOrDeleteAds,
              { forbidImpersonation: activating },
            );
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            if (activating) {
              yield* verifyActivationAllowed({
                adAccountId,
                workspaceId,
                headers: request.headers,
                answers,
                managed,
              });
            } else {
              yield* connectedAccount(adAccountId, request.headers);
            }
            const { adapter, reach } = yield* reachFor(adAccountId, "ad", params.adId);
            const setStatusOp = yield* requireManagementOp(adapter, "setAdStatus");
            const result = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                setStatusOp({ ...reach, adId: params.adId, status: payload.status }),
              )
              .pipe(Effect.result);
            if (result._tag === "Failure") {
              if (
                activating &&
                (result.failure._tag === "OutcomeUnknown" || result.failure._tag === "Lost")
              ) {
                const status = yield* settleActivationOutcome(adapter, reach, params.adId);
                return {
                  id: params.adId,
                  adAccountId,
                  campaignId: null,
                  adSetId: "",
                  creativeId: null,
                  name: params.adId,
                  status,
                  effectiveStatus: status.toUpperCase(),
                  createdAt: null,
                };
              }
              return yield* mapNetworkError(adAccountId, "ad", params.adId)(result.failure);
            }
            if (result.success.status === "active" || result.success.status === "inReview") {
              yield* managed.count(adAccountId, [result.success.id], yield* nowDate);
            }
            return toAd(adAccountId, result.success);
          }),
        )
        .handle(
          "duplicateAd",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const activating = payload.status === "active";
            if (activating) {
              yield* verifyActivationAllowed({
                adAccountId,
                workspaceId,
                headers: request.headers,
                answers,
                managed,
              });
            } else {
              yield* connectedAccount(adAccountId, request.headers);
            }
            const { adapter, reach } = yield* reachFor(adAccountId, "ad", params.adId);
            const dupOp = yield* requireManagementOp(adapter, "duplicateAd");
            const copied = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                dupOp({
                  ...reach,
                  objectId: params.adId,
                  name: payload.name,
                  parentId: payload.parentId,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", params.adId)));
            let status: AdEntityStatus = copied.status;
            if (activating) {
              const setStatusOp = yield* requireManagementOp(adapter, "setAdStatus");
              const turned = yield* gate
                .serial(
                  networkAccountOf(adAccountId),
                  setStatusOp({ ...reach, adId: copied.copiedId, status: "active" }),
                )
                .pipe(Effect.result);
              if (turned._tag === "Success") {
                status = turned.success.status;
                yield* managed.count(adAccountId, [copied.copiedId], yield* nowDate);
              } else if (
                turned.failure._tag === "OutcomeUnknown" ||
                turned.failure._tag === "Lost"
              ) {
                status = yield* settleActivationOutcome(adapter, reach, copied.copiedId);
              } else {
                return yield* mapNetworkError(adAccountId, "ad", copied.copiedId)(turned.failure);
              }
            }
            return { sourceId: params.adId, copiedId: copied.copiedId, status };
          }),
        )
        .handle(
          "getAdReview",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "ad", params.adId);
            const reviewOp = yield* requireManagementOp(adapter, "getAdReview");
            const review = yield* gate
              .serial(networkAccountOf(adAccountId), reviewOp({ ...reach, adId: params.adId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", params.adId)));
            if (review === null) {
              return yield* AdObjectNotFound.make({ objectKind: "ad", objectId: params.adId });
            }
            return {
              adId: review.adId,
              adAccountId,
              reviewStatus: review.reviewStatus,
              effectiveStatus: review.effectiveStatus,
              issues: review.issues.map((issue) => ({
                code: issue.code,
                level: issue.level,
                field: issue.field,
              })),
            };
          }),
        )
    );
  }),
);
