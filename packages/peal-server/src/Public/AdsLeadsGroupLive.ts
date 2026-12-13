import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type {
  AdBidStrategy,
  AdBudgetInput,
  AdCreativeSpec,
  AdObjective,
  AdOptimizationGoal,
  AdTargetingSpec,
} from "peal-contract/AdsSchemas";
import { type AdLead, type AdLeadForm, defaultLeadPageSize } from "peal-contract/AdsSchemasC2";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdObjectNotFound,
  BoostExists,
  CeilingExceeded,
  CurrencyMismatch,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  ManagedAdsLimitReached,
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
import type { Budget } from "peal-domain-ads/Boost/Budget";
import { planOf, startOf } from "peal-domain-ads/Boost/Plan";
import { SpecialAdCategory, Targeting } from "peal-domain-ads/Boost/Targeting";
import { admit } from "peal-domain-ads/Ceiling/Admission";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Currency } from "peal-domain-ads/Money";
import { networkOf, traits } from "peal-domain-ads/Network";
import { Gate } from "peal-domain-ads/Placement/Gate";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConversionDedup } from "../Ads/ConversionDedup.ts";
import { LeadMetadata, type LeadMetadataRow } from "../Ads/LeadMetadata.ts";
import { ManagedAds } from "../Ads/ManagedAds.ts";
import type { ManagedLead, ManagedLeadForm } from "../Ads/ManagementTypes.ts";
import { Reaching } from "../Ads/NetworkLive.ts";
import { randomUuid } from "../RandomIds.ts";
import { publishEvent } from "../Webhooks/Publish.ts";
import {
  canPauseOrDeleteAds,
  canReadAds,
  canSpendAds,
  domainTargetingOf,
  mapNetworkError,
  requireManagementOp,
  requirePermission,
  settleActivationOutcome,
} from "./AdsManagementHelpers.ts";
import { AdsAnswers } from "./Answering.ts";
import { answer, atSurface, callerOf, decodeWith, idempotency } from "./Domain.ts";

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

const domainBudgetOf = (budget: AdBudgetInput): Budget =>
  budget.type === "daily"
    ? { _tag: "Daily", amount: budget.amount }
    : { _tag: "Lifetime", amount: budget.amount };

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

const toLeadForm = (adAccountId: AdAccountId, row: ManagedLeadForm): AdLeadForm => ({
  id: row.id,
  adAccountId,
  pageId: row.pageId,
  name: row.name,
  status: row.status,
  locale: row.locale,
  privacyPolicyUrl: row.privacyPolicyUrl,
  leadsCount: row.leadsCount,
  questions: [...row.questions],
  createdAt: row.createdAt,
});

const toLead = (
  adAccountId: AdAccountId,
  row: ManagedLead,
  meta: LeadMetadataRow | undefined,
): AdLead => ({
  id: row.id,
  adAccountId,
  formId: row.formId,
  adId: row.adId,
  campaignId: row.campaignId,
  isTest: row.isTest,
  status: meta?.status ?? "new",
  notes: meta?.notes ?? null,
  fields: [...row.fields],
  createdAt: row.createdAt,
});

/**
 * Handlers for Lead Gen forms & leads (with `lead.received` webhook emission),
 * Click-to-Message & Click-to-Call ads (under atomic `Ceiling` & `managedAds` invariants),
 * and ad-level tracking tag assignments (`/api/v1/ads/*`).
 */
export const AdsLeadsGroupLive = HttpApiBuilder.group(PublicApi, "adsLeads", (handlers) =>
  Effect.gen(function* () {
    const ads = yield* AdsApi.Client;
    const adsInternal = yield* AdsInternalApi.Client;
    const answers = yield* AdsAnswers;
    const managed = yield* ManagedAds;
    const reaching = yield* Reaching;
    const gate = yield* Gate;
    const leadMeta = yield* LeadMetadata;
    const conversionDedup = yield* ConversionDedup;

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
        .pipe(Effect.asVoid, Effect.ignore);

    const createSpecializedAd = Effect.fn(function* (options: {
      readonly action: "ads.createMessagingAd" | "ads.createCallAd";
      readonly objective: AdObjective;
      readonly optimizationGoal: AdOptimizationGoal;
      readonly headers: {
        readonly "peal-workspace"?: string | undefined;
        readonly "idempotency-key"?: string | undefined;
      };
      readonly requestHeaders: Parameters<typeof atSurface>[1];
      readonly payload: {
        readonly adAccountId: string;
        readonly name: string;
        readonly budget: AdBudgetInput;
        readonly currency: string;
        readonly startsAt?: DateTime.Utc | null | undefined;
        readonly endsAt: DateTime.Utc;
        readonly targeting: AdTargetingSpec;
        readonly creative: AdCreativeSpec;
        readonly bidStrategy?: AdBidStrategy | undefined;
        readonly bidAmount?: number | undefined;
        readonly specialAdCategory?: string | undefined;
        readonly beneficiary?: string | null | undefined;
        readonly payer?: string | null | undefined;
        readonly commitmentId?: string | undefined;
        readonly activate?: boolean | undefined;
        readonly validateOnly?: boolean | undefined;
      };
      readonly canonicalBody: unknown;
    }) {
      const { actor, workspaceId } = yield* callerOf(
        options.requestHeaders,
        options.headers["peal-workspace"],
        { write: true },
      );
      yield* requirePermission(actor, workspaceId, canSpendAds, { forbidImpersonation: true });
      const adAccountId = yield* accountIdIn(options.payload.adAccountId, workspaceId);
      const currency = yield* decodeWith(Currency, ["body", "currency"])(options.payload.currency);
      const targeting = yield* decodeWith(Targeting, ["body", "targeting"])(
        domainTargetingOf(options.payload.targeting),
      );
      const specialAdCategory = yield* decodeWith(SpecialAdCategory, ["body", "specialAdCategory"])(
        options.payload.specialAdCategory ?? "none",
      );
      const budget = domainBudgetOf(options.payload.budget);
      const startsAt = options.payload.startsAt ?? null;
      const beneficiary = options.payload.beneficiary ?? null;
      const payer = options.payload.payer ?? null;

      if (options.payload.validateOnly === true) {
        const account = yield* connectedAccount(adAccountId, options.requestHeaders);
        const networkAccountId = networkAccountOf(adAccountId);
        const network = networkOf(networkAccountId);
        const offers = yield* answers
          .Networks({}, { headers: atSurface("api", options.requestHeaders) })
          .pipe(answer({}));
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
        if (paused !== null) return yield* managedAdsLimit(paused);
        const now = yield* DateTime.now;
        const planned = planOf(
          {
            budget,
            startsAt,
            endsAt: options.payload.endsAt,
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
          options.payload.commitmentId === undefined
            ? BoostId.make(yield* randomUuid)
            : yield* decodeWith(BoostId, ["body", "commitmentId"])(options.payload.commitmentId);
        const ceilingState = yield* answers.Spending.get(networkAccountId, {
          headers: atSurface("api", options.requestHeaders),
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
          status: options.payload.activate === true ? ("active" as const) : ("paused" as const),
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

      const keys = yield* idempotency(
        workspaceId,
        options.action,
        options.headers["idempotency-key"],
        options.canonicalBody,
      );
      const callerId = options.payload.commitmentId !== undefined;
      const commitmentId = callerId
        ? yield* decodeWith(BoostId, ["body", "commitmentId"])(options.payload.commitmentId)
        : BoostId.make(yield* keys.idOf(options.objective));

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
            endsAt: options.payload.endsAt,
            targeting,
            specialAdCategory,
            beneficiary,
            payer,
          },
          {
            headers: atSurface("api", options.requestHeaders),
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
      const created = yield* gate
        .serial(
          networkAccountId,
          Effect.gen(function* () {
            const campaign = yield* createCampaignOp({
              ...reach,
              name: options.payload.name,
              objective: options.objective,
              specialAdCategory,
            });
            const adSet = yield* createAdSetOp({
              ...reach,
              campaignId: campaign.id,
              name: options.payload.name,
              objective: options.objective,
              optimizationGoal: options.optimizationGoal,
              bidStrategy: options.payload.bidStrategy,
              bidAmount: options.payload.bidAmount,
              budget: options.payload.budget,
              startsAt: effectiveStartsAt,
              endsAt: options.payload.endsAt,
              targeting: options.payload.targeting,
              beneficiary,
              payer,
            });
            const ad = yield* createAdOp({
              ...reach,
              adSetId: adSet.id,
              name: options.payload.name,
              creative: options.payload.creative,
            });

            return { campaign, adSet, ad };
          }),
        )
        .pipe(
          Effect.tapError(() => releaseCommitment(adAccountId, commitmentId)),
          Effect.mapError(mapNetworkError(adAccountId, "ad")),
        );

      let finalStatus: "active" | "paused" | "unconfirmed" | "failed" = "paused";
      if (options.payload.activate === true) {
        // Innermost-out activation: ad -> adSet -> campaign.
        const settle = () =>
          settleActivationOutcome(adapter, reach, created.ad.id).pipe(
            Effect.map((s): "active" | "paused" | "unconfirmed" => {
              if (s === "active") return "active";
              if (s === "paused") return "paused";
              return "unconfirmed";
            }),
          );
        finalStatus = yield* gate
          .serial(
            networkAccountId,
            Effect.gen(function* () {
              yield* setAdStatusOp({ ...reach, adId: created.ad.id, status: "active" });
              yield* setAdSetStatusOp({ ...reach, adSetId: created.adSet.id, status: "active" });
              yield* setCampaignStatusOp({
                ...reach,
                campaignId: created.campaign.id,
                status: "active",
              });
            }),
          )
          .pipe(
            Effect.as<"active" | "paused" | "unconfirmed">("active"),
            Effect.catchTags({ OutcomeUnknown: settle, Lost: settle }),
            Effect.mapError(mapNetworkError(adAccountId, "ad", created.ad.id)),
          );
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
        endsAt: options.payload.endsAt,
      };
    });

    return (
      handlers
        // --- Lead Forms & Leads -----------------------------------------------
        .handle(
          "listLeadForms",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId);
            const op = yield* requireManagementOp(adapter, "listLeadForms");
            const page = yield* op({
              ...reach,
              ...(query.pageId === undefined ? {} : { pageId: query.pageId }),
              limit: query.limit ?? defaultLeadPageSize,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

            return {
              items: page.items.map((row) => toLeadForm(adAccountId, row)),
              nextCursor: page.nextCursor,
            };
          }),
        )
        .handle(
          "createLeadForm",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "leadForm");
            const op = yield* requireManagementOp(adapter, "createLeadForm");
            const created = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                op({
                  ...reach,
                  pageId: payload.pageId,
                  name: payload.name,
                  locale: payload.locale,
                  privacyPolicyUrl: payload.privacyPolicyUrl,
                  followUpActionUrl: payload.followUpActionUrl,
                  questions: payload.questions,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "leadForm")));

            return toLeadForm(adAccountId, created);
          }),
        )
        .handle(
          "getLeadForm",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "leadForm", params.formId);
            const op = yield* requireManagementOp(adapter, "getLeadForm");
            const found = yield* op({ ...reach, formId: params.formId }).pipe(
              Effect.mapError(mapNetworkError(adAccountId, "leadForm", params.formId)),
            );
            if (found === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "leadForm",
                objectId: params.formId,
              });
            }

            return toLeadForm(adAccountId, found);
          }),
        )
        .handle(
          "deleteLeadForm",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "leadForm", params.formId);
            const op = yield* requireManagementOp(adapter, "deleteLeadForm");
            yield* gate
              .serial(networkAccountOf(adAccountId), op({ ...reach, formId: params.formId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "leadForm", params.formId)));
          }),
        )
        .handle(
          "listFormLeads",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "leadForm", params.formId);
            const op = yield* requireManagementOp(adapter, "listLeads");
            const page = yield* op({
              ...reach,
              formId: params.formId,
              limit: query.limit ?? defaultLeadPageSize,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            }).pipe(Effect.mapError(mapNetworkError(adAccountId, "leadForm", params.formId)));
            const metas = yield* leadMeta.getMany(
              workspaceId,
              page.items.map((l) => l.id),
            );

            return {
              items: page.items.map((row) => toLead(adAccountId, row, metas.get(row.id))),
              nextCursor: page.nextCursor,
            };
          }),
        )
        .handle(
          "createTestLead",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "leadForm", params.formId);
            const op = yield* requireManagementOp(adapter, "createTestLead");
            const created = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                op({
                  ...reach,
                  formId: params.formId,
                  ...(payload.fields === undefined ? {} : { fields: payload.fields }),
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "leadForm", params.formId)));

            // Emit PII-free `lead.received` webhook event (IDs & timestamps ONLY).
            const now = yield* DateTime.now;
            yield* publishEvent({
              eventId: `lead-received:${created.id}`,
              workspaceId,
              occurredAt: now,
              resourceId: created.id,
              socialAccountIds: null,
              type: "lead.received",
              data: {
                leadId: created.id,
                formId: created.formId,
                adAccountId,
                adId: created.adId,
                network: networkOf(networkAccountOf(adAccountId)),
                isTest: true,
                receivedAt: now,
              },
            });

            return toLead(adAccountId, created, undefined);
          }),
        )
        .handle(
          "deleteTestLead",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "lead", params.leadId);
            const op = yield* requireManagementOp(adapter, "deleteLead");
            yield* gate
              .serial(networkAccountOf(adAccountId), op({ ...reach, leadId: params.leadId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "lead", params.leadId)));
            yield* leadMeta.remove(workspaceId, params.leadId);
          }),
        )
        .handle(
          "listLeads",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId);
            const op = yield* requireManagementOp(adapter, "listLeads");
            const page = yield* op({
              ...reach,
              ...(query.formId === undefined ? {} : { formId: query.formId }),
              ...(query.adId === undefined ? {} : { adId: query.adId }),
              limit: query.limit ?? defaultLeadPageSize,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            }).pipe(Effect.mapError(mapNetworkError(adAccountId)));
            const metas = yield* leadMeta.getMany(
              workspaceId,
              page.items.map((l) => l.id),
            );

            return {
              items: page.items.map((row) => toLead(adAccountId, row, metas.get(row.id))),
              nextCursor: page.nextCursor,
            };
          }),
        )
        .handle(
          "updateLead",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const existing = yield* leadMeta.get(workspaceId, params.leadId);
            const now = yield* DateTime.now;
            const nextRow: LeadMetadataRow = {
              workspaceId,
              leadId: params.leadId,
              adAccountId,
              formId: payload.formId ?? existing?.formId ?? null,
              status: payload.status ?? existing?.status ?? "new",
              notes: payload.notes === undefined ? (existing?.notes ?? null) : payload.notes,
              updatedAt: now,
            };
            yield* leadMeta.upsert(nextRow);

            return {
              id: params.leadId,
              adAccountId,
              formId: nextRow.formId ?? "unknown",
              adId: null,
              campaignId: null,
              isTest: false,
              status: nextRow.status,
              notes: nextRow.notes,
              fields: [],
              createdAt: null,
            };
          }),
        )
        .handle(
          "deleteLead",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "lead", params.leadId);
            const op = yield* requireManagementOp(adapter, "deleteLead");
            yield* gate
              .serial(networkAccountOf(adAccountId), op({ ...reach, leadId: params.leadId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "lead", params.leadId)));
            yield* leadMeta.remove(workspaceId, params.leadId);
          }),
        )
        // --- Messaging & Call Ads ---------------------------------------------
        .handle(
          "createMessagingAd",
          Effect.fn(function* ({ headers, payload, request }) {
            const { validateOnly: _ignored, ...canonicalBody } = payload;
            let defaultCallToAction: "WHATSAPP_MESSAGE" | "INSTAGRAM_MESSAGE" | "SEND_MESSAGE" =
              "SEND_MESSAGE";
            if (payload.channel === "whatsapp") {
              defaultCallToAction = "WHATSAPP_MESSAGE";
            } else if (payload.channel === "instagramDirect") {
              defaultCallToAction = "INSTAGRAM_MESSAGE";
            }
            const creativeWithChannel: AdCreativeSpec = {
              ...payload.creative,
              callToAction: payload.creative.callToAction ?? defaultCallToAction,
              ...(payload.pageId === undefined ? {} : { pageId: payload.pageId }),
            };
            return yield* createSpecializedAd({
              action: "ads.createMessagingAd",
              objective: "messages",
              optimizationGoal: "conversations",
              headers,
              requestHeaders: request.headers,
              payload: { ...payload, creative: creativeWithChannel },
              canonicalBody,
            });
          }),
        )
        .handle(
          "createCallAd",
          Effect.fn(function* ({ headers, payload, request }) {
            const { validateOnly: _ignored, ...canonicalBody } = payload;
            const creativeWithCall: AdCreativeSpec = {
              ...payload.creative,
              callToAction: payload.creative.callToAction ?? "CALL_NOW",
              destinationUrl: payload.creative.destinationUrl ?? `tel:${payload.phoneNumber}`,
              ...(payload.pageId === undefined ? {} : { pageId: payload.pageId }),
            };
            return yield* createSpecializedAd({
              action: "ads.createCallAd",
              objective: "calls",
              optimizationGoal: "qualityCall",
              headers,
              requestHeaders: request.headers,
              payload: { ...payload, creative: creativeWithCall },
              canonicalBody,
            });
          }),
        )
        // --- Ad Tracking Tags -------------------------------------------------
        .handle(
          "getAdTrackingTags",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const tagIds = yield* conversionDedup.getAdTrackingTags(
              workspaceId,
              adAccountId,
              params.adId,
            );

            return { adId: params.adId, adAccountId, tagIds: [...tagIds] };
          }),
        )
        .handle(
          "updateAdTrackingTags",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const now = yield* DateTime.now;
            const uniqueTags = [...new Set(payload.tagIds)];
            yield* conversionDedup.setAdTrackingTags({
              workspaceId,
              adAccountId,
              adId: params.adId,
              tagIds: uniqueTags,
              updatedAt: now,
            });

            return { adId: params.adId, adAccountId, tagIds: uniqueTags };
          }),
        )
    );
  }),
);
