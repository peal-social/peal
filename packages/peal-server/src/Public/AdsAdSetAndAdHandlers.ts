import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type AdAlert,
  type AdEntityStatus,
  defaultAdPageSize,
  defaultAdSetPageSize,
} from "peal-contract/AdsSchemas";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdObjectNotFound,
  CurrencyMismatch,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  InvalidCursor,
  SpendingOff,
  SpendingUnavailable,
} from "peal-contract/Errors";
import { networkAccountOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { startOf } from "peal-domain-ads/Boost/Plan";
import { SpecialAdCategory, Targeting } from "peal-domain-ads/Boost/Targeting";
import { Currency } from "peal-domain-ads/Money";
import type { withCampaignHandlers } from "./AdsCampaignHandlers.ts";
import {
  type AdsGroupContext,
  encodeCursor,
  decodeCursor,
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
  fallbackTargeting,
  mapNetworkError,
  requireManagementOp,
  requirePermission,
  settleActivationOutcome,
  verifyActivationAllowed,
} from "./AdsManagementHelpers.ts";
import { answer, atSurface, callerOf, decodeWith, idempotency } from "./Domain.ts";

export const withAdSetAndAdHandlers = (
  handlers: ReturnType<typeof withCampaignHandlers>,
  ctx: AdsGroupContext,
) => {
  const {
    ads,
    answers,
    managed,
    gate,
    alertDismissals,
    toAdSet,
    toAd,
    connectedAccount,
    nowDate,
    reachFor,
    releaseCommitment,
    pauseCommitment,
  } = ctx;
  return handlers
    .handle(
      "listAdSets",
      Effect.fn(function* ({ headers, query, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
        yield* requirePermission(actor, workspaceId, canReadAds);
        const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
        const account = yield* connectedAccount(adAccountId, request.headers);
        const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
        if (decoded !== undefined && Option.isNone(decoded)) {
          return yield* InvalidCursor.make({});
        }
        const cursor = decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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

        const keys = yield* idempotency(
          workspaceId,
          "ads.createAdSet",
          headers["idempotency-key"],
          payload,
        );
        const rawCommitmentId = yield* keys.idOf("adset");
        const commitmentId = BoostId.make(rawCommitmentId);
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

        const now = yield* DateTime.now;
        const effectiveStartsAt = startOf({ startsAt: payload.startsAt ?? null }, now);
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
          const keys = yield* idempotency(
            workspaceId,
            "ads.updateAdSet",
            headers["idempotency-key"],
            {
              params,
              payload,
            },
            params.adSetId,
          );
          const rawReservedId = yield* keys.idOf("adset-update");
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
        yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
        const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
        yield* connectedAccount(adAccountId, request.headers);
        const { adapter, reach } = yield* reachFor(adAccountId, "adSet", params.adSetId);
        const deleteOp = yield* requireManagementOp(adapter, "deleteAdSet");
        yield* gate
          .serial(networkAccountOf(adAccountId), deleteOp({ ...reach, adSetId: params.adSetId }))
          .pipe(Effect.mapError(mapNetworkError(adAccountId, "adSet", params.adSetId)));
      }),
    )
    .handle(
      "setAdSetStatus",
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
          } else if (turned.failure._tag === "OutcomeUnknown" || turned.failure._tag === "Lost") {
            status = yield* settleActivationOutcome(adapter, reach, copied.copiedId);
          } else {
            return yield* mapNetworkError(adAccountId, "adSet", copied.copiedId)(turned.failure);
          }
        }

        return { sourceId: params.adSetId, copiedId: copied.copiedId, status };
      }),
    )
    .handle(
      "listAlerts",
      Effect.fn(function* ({ headers, query, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
        yield* requirePermission(actor, workspaceId, canReadAds);
        const filterAccountId =
          query.adAccountId === undefined
            ? null
            : yield* accountIdIn(query.adAccountId, workspaceId);
        const asCaller = { headers: atSurface("api", request.headers) };
        const accountsPage = yield* ads.Accounts({}, { ...asCaller, take: 200 }).pipe(answer({}));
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
        yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
        if (params.alertId.trim() === "") {
          return yield* AdObjectNotFound.make({
            objectKind: "alert",
            objectId: params.alertId,
          });
        }
        const dismissedAt = yield* nowDate;
        yield* alertDismissals.dismiss(workspaceId, params.alertId, dismissedAt);
      }),
    )
    .handle(
      "listAds",
      Effect.fn(function* ({ headers, query, request }) {
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
        yield* requirePermission(actor, workspaceId, canReadAds);
        const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
        yield* connectedAccount(adAccountId, request.headers);
        const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
        if (decoded !== undefined && Option.isNone(decoded)) {
          return yield* InvalidCursor.make({});
        }
        const cursor = decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: true,
        });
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
          const countedAt = yield* nowDate;
          yield* managed.count(adAccountId, [result.success.id], countedAt);
        }

        return toAd(adAccountId, result.success);
      }),
    )
    .handle(
      "duplicateAd",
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
            const countedAt = yield* nowDate;
            yield* managed.count(adAccountId, [copied.copiedId], countedAt);
          } else if (turned.failure._tag === "OutcomeUnknown" || turned.failure._tag === "Lost") {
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
        const { actor, workspaceId } = yield* callerOf(request.headers, headers["peal-workspace"], {
          write: false,
        });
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
    );
};
