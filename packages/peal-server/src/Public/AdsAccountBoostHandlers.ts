import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import {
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
  CurrencyMismatch,
  Forbidden,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  InvalidCursor,
  PostNotPromotable,
  SpendingOff,
  SpendingUnavailable,
} from "peal-contract/Errors";
import { AdAccountId, networkAccountOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { planOf } from "peal-domain-ads/Boost/Plan";
import { SpecialAdCategory, Targeting } from "peal-domain-ads/Boost/Targeting";
import { admit } from "peal-domain-ads/Ceiling/Admission";
import { Currency, Money } from "peal-domain-ads/Money";
import { networkOf, traits } from "peal-domain-ads/Network";
import { spendAds } from "peal-domain-ads/Permissions";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { networkCapabilities } from "../Ads/NetworkCapabilities.ts";
import { promotableOf } from "../Ads/PostsLive.ts";
import { randomUuid } from "../RandomIds.ts";
import {
  type AdsGroupHandlers,
  type AdsGroupContext,
  encodeCursor,
  decodeCursor,
  boostStatuses,
  domainBudgetOf,
  accountIdIn,
  boostIdOf,
  ceilingExceeded,
  managedAdsLimit,
  invalidRange,
} from "./AdsGroupContext.ts";
import { answer, atSurface, callerOf, decodeWith, idempotency, workspaceOf } from "./Domain.ts";

export const withAccountBoostHandlers = (handlers: AdsGroupHandlers, ctx: AdsGroupContext) => {
  const {
    ads,
    answers,
    managed,
    publishingInternal,
    socialAccountsInternal,
    readSpending,
    readBoost,
    commandOptions,
  } = ctx;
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
        const options = yield* commandOptions(
          workspaceId,
          "ads.disconnectAccount",
          headers,
          request.headers,
          params,
        );
        yield* ads
          .DisconnectAdAccount({ adAccountId }, options)
          .pipe(answer({ AdAccountNotFound, BoostsRunning }));
      }),
    )
    .handle(
      "allowSpending",
      Effect.fn(function* ({ headers, params, payload, request }) {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
        const ceiling = yield* decodeWith(Money, ["body", "ceiling"])(payload.ceiling);
        const options = yield* commandOptions(
          workspaceId,
          "ads.allowSpending",
          headers,
          request.headers,
          {
            params,
            payload,
          },
        );
        yield* ads.AllowSpending({ adAccountId, ceiling }, options).pipe(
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
        const options = yield* commandOptions(
          workspaceId,
          "ads.stopSpending",
          headers,
          request.headers,
          params,
        );
        yield* ads
          .StopSpending({ adAccountId }, options)
          .pipe(answer({ AdAccountNotFound, BoostsRunning }));
      }),
    )
    .handle(
      "boost",
      Effect.fn(function* ({ headers, payload, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
          let dryRunBoostId: BoostId;
          if (payload.boostId === undefined) {
            const generatedBoostId = yield* randomUuid;
            dryRunBoostId = BoostId.make(generatedBoostId);
          } else {
            dryRunBoostId = yield* decodeWith(BoostId, ["body", "boostId"])(payload.boostId);
          }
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
            return yield* Match.valueTags(admitted, {
              BoostExists: (a) => Effect.fail(BoostExists.make({ boostId: a.boostId })),
              SpendingOff: () => Effect.fail(SpendingOff.make({})),
              HeldElsewhere: () => Effect.fail(HeldElsewhere.make({})),
              CurrencyMismatch: (a) =>
                Effect.fail(
                  CurrencyMismatch.make({
                    expected: a.expected,
                    given: a.given,
                  }),
                ),
              CeilingExceeded: (a) => Effect.fail(ceilingExceeded(a)),
            });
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
        const keys = yield* idempotency(
          workspaceId,
          "ads.boost",
          headers["idempotency-key"],
          canonicalBody,
        );
        const callerBoostId = payload.boostId !== undefined;
        let boostId: BoostId;
        if (payload.boostId !== undefined) {
          boostId = yield* decodeWith(BoostId, ["body", "boostId"])(payload.boostId);
        } else {
          const generatedBoostId = yield* keys.idOf("boost");
          boostId = BoostId.make(generatedBoostId);
        }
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
        const options = yield* commandOptions(
          workspaceId,
          "ads.pauseBoost",
          headers,
          request.headers,
          params,
        );
        yield* ads.PauseBoost({ boostId }, options).pipe(answer({ BoostNotFound, CallInFlight }));
        return yield* readBoost(boostId, request.headers, answers);
      }),
    )
    .handle(
      "resumeBoost",
      Effect.fn(function* ({ headers, params, request }) {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const boostId = yield* boostIdOf(params.boostId);
        const options = yield* commandOptions(
          workspaceId,
          "ads.resumeBoost",
          headers,
          request.headers,
          params,
        );
        yield* ads.ResumeBoost({ boostId }, options).pipe(answer({ BoostNotFound, CallInFlight }));
        return yield* readBoost(boostId, request.headers, answers);
      }),
    )
    .handle(
      "stopBoost",
      Effect.fn(function* ({ headers, params, request }) {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const boostId = yield* boostIdOf(params.boostId);
        const options = yield* commandOptions(
          workspaceId,
          "ads.stopBoost",
          headers,
          request.headers,
          params,
        );
        yield* ads.StopBoost({ boostId }, options).pipe(answer({ BoostNotFound, CallInFlight }));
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
  // --- Phase B1: Standalone Ads & Full Hierarchy CRUD ------------------
};
