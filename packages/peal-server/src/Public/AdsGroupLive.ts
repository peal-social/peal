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
  AccountUnusable,
  AdAccountNotFound,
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
import { planOf } from "peal-domain-ads/Boost/Plan";
import { SpecialAdCategory, Targeting } from "peal-domain-ads/Boost/Targeting";
import { admit } from "peal-domain-ads/Ceiling/Admission";
import type { CeilingState } from "peal-domain-ads/Ceiling/CeilingState";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Currency, Money } from "peal-domain-ads/Money";
import { networkOf, traits } from "peal-domain-ads/Network";
import { spendAds } from "peal-domain-ads/Permissions";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { ManagedAds } from "../Ads/ManagedAds.ts";
import { promotableOf } from "../Ads/PostsLive.ts";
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
    const answers = yield* AdsAnswers;
    const managed = yield* ManagedAds;
    const publishingInternal = yield* PublishingInternalApi.Client;
    const socialAccountsInternal = yield* SocialAccountsInternalApi.Client;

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

    return handlers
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
          const after = decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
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
          const targeting = yield* decodeWith(Targeting, ["body", "targeting"])(payload.targeting);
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
              return yield* CurrencyMismatch.make({ expected: account.currency, given: currency });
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
          const after = decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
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
      );
  }),
);
