import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { type AdEntityStatus } from "peal-contract/AdsSchemas";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdObjectNotFound,
  BoostExists,
  CurrencyMismatch,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  InvalidDateRange,
  SpendingOff,
  SpendingUnavailable,
} from "peal-contract/Errors";
import { networkAccountOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { planOf, startOf } from "peal-domain-ads/Boost/Plan";
import { SpecialAdCategory, Targeting } from "peal-domain-ads/Boost/Targeting";
import { admit } from "peal-domain-ads/Ceiling/Admission";
import { Currency } from "peal-domain-ads/Money";
import { networkOf, traits } from "peal-domain-ads/Network";
import type { ManagedAd, ManagedAdSet } from "../Ads/ManagementTypes.ts";
import { randomUuid } from "../RandomIds.ts";
import type { withAccountBoostHandlers } from "./AdsAccountBoostHandlers.ts";
import {
  type AdsGroupContext,
  domainBudgetOf,
  accountIdIn,
  ceilingExceeded,
  managedAdsLimit,
} from "./AdsGroupContext.ts";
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
import { answer, atSurface, callerOf, decodeWith, idempotency } from "./Domain.ts";

export const withCampaignHandlers = (
  handlers: ReturnType<typeof withAccountBoostHandlers>,
  ctx: AdsGroupContext,
) => {
  const {
    ads,
    answers,
    managed,
    gate,
    insightsStore,
    toCampaignDetails,
    connectedAccount,
    nowDate,
    reachFor,
    releaseCommitment,
    pauseCommitment,
  } = ctx;
  return handlers
    .handle(
      "createStandaloneAd",
      Effect.fn(function* ({ headers, payload, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
          let dryId: BoostId;
          if (payload.commitmentId === undefined) {
            const rawDryId = yield* randomUuid;
            dryId = BoostId.make(rawDryId);
          } else {
            dryId = yield* decodeWith(BoostId, ["body", "commitmentId"])(payload.commitmentId);
          }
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
            return yield* Match.valueTags(admitted, {
              BoostExists: (e) => BoostExists.make({ boostId: e.boostId }),
              SpendingOff: () => SpendingOff.make({}),
              HeldElsewhere: () => HeldElsewhere.make({}),
              CurrencyMismatch: (e) =>
                CurrencyMismatch.make({ expected: e.expected, given: e.given }),
              CeilingExceeded: (e) => ceilingExceeded(e),
            });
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
        const keys = yield* idempotency(
          workspaceId,
          "ads.createStandaloneAd",
          headers["idempotency-key"],
          canonicalBody,
        );
        const callerId = payload.commitmentId !== undefined;
        let commitmentId: BoostId;
        if (callerId) {
          commitmentId = yield* decodeWith(BoostId, ["body", "commitmentId"])(payload.commitmentId);
        } else {
          const rawCommitmentId = yield* keys.idOf("standalone");
          commitmentId = BoostId.make(rawCommitmentId);
        }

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
          if (activation.failure._tag === "OutcomeUnknown" || activation.failure._tag === "Lost") {
            const settled = yield* settleActivationOutcome(adapter, reach, created.campaign.id);
            if (settled === "active") {
              finalStatus = "active";
            } else if (settled === "paused") {
              finalStatus = "paused";
            } else {
              finalStatus = "unconfirmed";
            }
            if (finalStatus === "paused") {
              yield* pauseCommitment(adAccountId, commitmentId, reserved.committed);
            }
          } else {
            yield* releaseCommitment(adAccountId, commitmentId);
            return yield* mapNetworkError(adAccountId)(activation.failure);
          }
        }

        if (finalStatus === "active") {
          const countedAt = yield* nowDate;
          yield* managed.count(adAccountId, [created.ad.id], countedAt);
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
          const keys = yield* idempotency(
            workspaceId,
            "ads.createCampaign",
            headers["idempotency-key"],
            payload,
          );
          const rawReservedId = yield* keys.idOf("campaign");
          reservedId = BoostId.make(rawReservedId);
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
            if (activated.failure._tag === "OutcomeUnknown" || activated.failure._tag === "Lost") {
              const status = yield* settleActivationOutcome(adapter, reach, created.id);
              return toCampaignDetails(adAccountId, account.currency, { ...created, status });
            }
            if (reservedId !== null) yield* releaseCommitment(adAccountId, reservedId);
            return yield* mapNetworkError(adAccountId, "campaign", created.id)(activated.failure);
          }
          const countedAt = yield* nowDate;
          yield* managed.count(adAccountId, [created.id], countedAt);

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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
            .serial(networkAccountId, setStatusOp({ ...reach, campaignId, status: payload.status }))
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
          const countedAt = yield* nowDate;
          yield* managed.count(adAccountId, activatedIds, countedAt);
        }

        return { results };
      }),
    )
    .handle(
      "getCampaign",
      Effect.fn(function* ({ headers, params, query, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
        yield* requirePermission(actor, workspaceId, canReadAds);
        const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
        const account = yield* connectedAccount(adAccountId, request.headers);
        const { adapter, reach } = yield* reachFor(adAccountId, "campaign", params.campaignId);
        const getOp = yield* requireManagementOp(adapter, "getCampaign");
        const found = yield* gate
          .serial(networkAccountOf(adAccountId), getOp({ ...reach, campaignId: params.campaignId }))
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
          const keys = yield* idempotency(
            workspaceId,
            "ads.updateCampaign",
            headers["idempotency-key"],
            { params, payload },
            params.campaignId,
          );
          const rawReservedId = yield* keys.idOf("campaign-update");
          reservedId = BoostId.make(rawReservedId);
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
          return yield* mapNetworkError(adAccountId, "campaign", params.campaignId)(result.failure);
        }
        if (result.success.status === "active" || result.success.status === "inReview") {
          const countedAt = yield* nowDate;
          yield* managed.count(adAccountId, [result.success.id], countedAt);
        }

        return toCampaignDetails(adAccountId, account.currency, result.success);
      }),
    )
    .handle(
      "duplicateCampaign",
      Effect.fn(function* ({ headers, params, payload, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
            const countedAt = yield* nowDate;
            yield* managed.count(adAccountId, [copied.copiedId], countedAt);
          } else if (turned.failure._tag === "OutcomeUnknown" || turned.failure._tag === "Lost") {
            status = yield* settleActivationOutcome(adapter, reach, copied.copiedId);
          } else {
            return yield* mapNetworkError(adAccountId, "campaign", copied.copiedId)(turned.failure);
          }
        }

        return { sourceId: params.campaignId, copiedId: copied.copiedId, status };
      }),
    )
    .handle(
      "getAdsTree",
      Effect.fn(function* ({ headers, query, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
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
          (query.since !== undefined && query.until !== undefined && query.since > query.until) ||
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
          let campaignCompare: ReturnType<typeof sumTreeMetrics> | null = null;
          if (compareMap !== null) {
            campaignCompare = compareMap.has(campaign.id)
              ? metricsFor(compareMap, campaign.id)
              : sumTreeMetrics(childSets.map((s) => s.comparison ?? emptyTreeMetrics));
          }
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
    );
};
