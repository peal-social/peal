import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AdBidStrategySchema,
  AdBudgetInputSchema,
  AdCreativeSpecSchema,
  AdObjectiveSchema,
  AdOptimizationGoalSchema,
  AdTargetingSpecSchema,
  AdWritableStatusSchema,
} from "peal-contract/AdsSchemas";
import {
  type AdBreakdownDimension,
  AdBreakdownDimensionSchema,
  type AdCreative,
  type AdImage,
  type AdVideo,
  defaultCreativePageSize,
  type StagedChange,
} from "peal-contract/AdsSchemasB2";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdNetworkRefused,
  AdObjectNotFound,
  CeilingExceeded,
  CurrencyMismatch,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  InvalidDateRange,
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
import { startOf } from "peal-domain-ads/Boost/Plan";
import { SpecialAdCategory, Targeting } from "peal-domain-ads/Boost/Targeting";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Currency } from "peal-domain-ads/Money";
import { Gate } from "peal-domain-ads/Placement/Gate";
import { Insights, retentionDays } from "peal-domain-ads/Reads/Insights";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ManagedAds } from "../Ads/ManagedAds.ts";
import type { ManagedCreative, ManagedImage, ManagedVideo } from "../Ads/ManagementTypes.ts";
import { Reaching } from "../Ads/NetworkLive.ts";
import { type StagedChangeRow, StagedChanges } from "../Ads/StagedChanges.ts";
import { randomUuid } from "../RandomIds.ts";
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
  sumTreeMetrics,
  treeMetricsOf,
  verifyActivationAllowed,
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

const validateDayRange = (
  since: string,
  until: string,
): Effect.Effect<{ readonly since: string; readonly until: string }, InvalidDateRange> => {
  const start = DateTime.make(since);
  const end = DateTime.make(until);
  if (Option.isNone(start) || Option.isNone(end)) {
    return Effect.fail(InvalidDateRange.make({ message: "Invalid calendar date range." }));
  }
  const diffDays = Math.floor(
    (DateTime.toEpochMillis(end.value) - DateTime.toEpochMillis(start.value)) / 86_400_000,
  );
  if (diffDays < 0 || diffDays > retentionDays) {
    return Effect.fail(
      InvalidDateRange.make({
        message: `The range of days must run forwards and cover ${retentionDays} days at most.`,
      }),
    );
  }
  return Effect.succeed({ since, until });
};

const parseBreakdowns = (raw: string | undefined): ReadonlyArray<AdBreakdownDimension> => {
  if (raw === undefined || raw.trim() === "") return [];
  const decode = Schema.decodeUnknownOption(AdBreakdownDimensionSchema);
  const out: Array<AdBreakdownDimension> = [];
  for (const part of raw.split(",")) {
    const parsed = decode(part.trim());
    if (Option.isSome(parsed) && !out.includes(parsed.value)) {
      out.push(parsed.value);
    }
  }
  return out;
};

const bucketFor = (day: string, granularity: "day" | "week" | "month"): string => {
  if (granularity === "day") return day;
  if (granularity === "month") return day.slice(0, 7);
  // ISO week Monday anchor in UTC.
  const dt = DateTime.make(day);
  if (Option.isNone(dt)) return day;
  const parts = DateTime.toPartsUtc(dt.value);
  const offset = (parts.weekDay + 6) % 7;
  const monday = DateTime.subtract(dt.value, { days: offset });
  return DateTime.formatIsoDateUtc(monday);
};

const domainBudgetOf = (budget: {
  readonly type: "daily" | "lifetime";
  readonly amount: number;
}): Budget =>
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

const toCreative = (adAccountId: AdAccountId, row: ManagedCreative): AdCreative => ({
  id: row.id,
  adAccountId,
  name: row.name,
  title: row.title,
  body: row.body,
  callToAction: row.callToAction,
  destinationUrl: row.destinationUrl,
  imageHash: row.imageHash,
  imageUrl: row.imageUrl,
  videoId: row.videoId,
  thumbnailUrl: row.thumbnailUrl,
  status: row.status,
});

const toImage = (adAccountId: AdAccountId, row: ManagedImage): AdImage => ({
  hash: row.hash,
  adAccountId,
  name: row.name,
  url: row.url,
  width: row.width,
  height: row.height,
  createdAt: row.createdAt,
});

const toVideo = (adAccountId: AdAccountId, row: ManagedVideo): AdVideo => ({
  id: row.id,
  adAccountId,
  title: row.title,
  description: row.description,
  lengthSeconds: row.lengthSeconds,
  thumbnailUrl: row.thumbnailUrl,
  status: row.status,
  createdAt: row.createdAt,
});

const toStagedChange = (row: StagedChangeRow): StagedChange => ({
  id: row.id,
  adAccountId: row.adAccountId,
  kind: row.kind,
  targetId: row.targetId,
  summary: row.summary,
  payload: { ...row.payload },
  estimatedSpend: row.estimatedSpend,
  currency: row.currency,
  status: row.status,
  resultObjectId: row.resultObjectId,
  failureCode: row.failureCode,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  confirmedAt: row.confirmedAt,
});

const StagedStandalonePayloadSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  objective: AdObjectiveSchema,
  optimizationGoal: Schema.optionalKey(AdOptimizationGoalSchema),
  bidStrategy: Schema.optionalKey(AdBidStrategySchema),
  bidAmount: Schema.optionalKey(Schema.Int),
  budget: AdBudgetInputSchema,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  startsAt: Schema.DateTimeUtcFromString.pipe(Schema.NullOr, Schema.optionalKey),
  endsAt: Schema.DateTimeUtcFromString,
  targeting: AdTargetingSpecSchema,
  creative: AdCreativeSpecSchema,
  specialAdCategory: Schema.optionalKey(Schema.String),
  beneficiary: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  payer: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  activate: Schema.optionalKey(Schema.Boolean),
});

const StagedCampaignPayloadSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  objective: AdObjectiveSchema,
  budget: Schema.optionalKey(AdBudgetInputSchema),
  spendCap: Schema.optionalKey(Schema.Int),
  currency: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
  endsAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  specialAdCategory: Schema.optionalKey(Schema.String),
  activate: Schema.optionalKey(Schema.Boolean),
});

const StagedStatusPayloadSchema = Schema.Struct({
  status: AdWritableStatusSchema,
});

const StagedUpdateCampaignPayloadSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  budget: Schema.optionalKey(AdBudgetInputSchema),
  spendCap: Schema.Int.pipe(Schema.NullOr, Schema.optionalKey),
});

const StagedAdSetPayloadSchema = Schema.Struct({
  campaignId: Schema.String.check(Schema.isMinLength(1)),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  objective: Schema.optionalKey(AdObjectiveSchema),
  optimizationGoal: Schema.optionalKey(AdOptimizationGoalSchema),
  bidStrategy: Schema.optionalKey(AdBidStrategySchema),
  bidAmount: Schema.optionalKey(Schema.Int),
  budget: AdBudgetInputSchema,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  startsAt: Schema.DateTimeUtcFromString.pipe(Schema.NullOr, Schema.optionalKey),
  endsAt: Schema.DateTimeUtcFromString,
  targeting: AdTargetingSpecSchema,
  specialAdCategory: Schema.optionalKey(Schema.String),
  beneficiary: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  payer: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  activate: Schema.optionalKey(Schema.Boolean),
});

const StagedUpdateAdSetPayloadSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  budget: Schema.optionalKey(AdBudgetInputSchema),
  bidAmount: Schema.optionalKey(Schema.Int),
  endsAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  targeting: Schema.optionalKey(AdTargetingSpecSchema),
  beneficiary: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  payer: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});

const StagedUpdateAdPayloadSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  creative: Schema.optionalKey(AdCreativeSpecSchema),
});

/**
 * Handlers for creatives, ad media library (images/videos), placement previews,
 * granular breakdown analytics, performance summaries, chronological timelines,
 * live insights queries, asynchronous reports, and staged changes (`/api/v1/ads/*`).
 */
export const AdsCreativesGroupLive = HttpApiBuilder.group(PublicApi, "adsCreatives", (handlers) =>
  Effect.gen(function* () {
    const ads = yield* AdsApi.Client;
    const adsInternal = yield* AdsInternalApi.Client;
    const answers = yield* AdsAnswers;
    const managed = yield* ManagedAds;
    const reaching = yield* Reaching;
    const gate = yield* Gate;
    const insightsStore = yield* Insights;
    const stagedStore = yield* StagedChanges;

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

    return (
      handlers
        // --- Granular Campaign & Ad Analytics ---------------------------------
        .handle(
          "getCampaignAnalytics",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const range = yield* validateDayRange(query.since, query.until);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "campaign", params.campaignId);
            const op = yield* requireManagementOp(adapter, "queryInsights");
            const breakdowns = parseBreakdowns(query.breakdowns);
            const rows = yield* op({
              ...reach,
              level: "campaign",
              objectId: params.campaignId,
              since: range.since,
              until: range.until,
              breakdowns,
              timeIncrement: query.timeIncrement,
              currency: account.currency,
            }).pipe(Effect.mapError(mapNetworkError(adAccountId, "campaign", params.campaignId)));

            const totals = sumTreeMetrics(rows.map((row) => treeMetricsOf(row)));
            return {
              adAccountId,
              objectKind: "campaign" as const,
              objectId: params.campaignId,
              currency: account.currency,
              since: range.since,
              until: range.until,
              breakdowns: [...breakdowns],
              totals,
              rows: [...rows],
            };
          }),
        )
        .handle(
          "getAdAnalytics",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const range = yield* validateDayRange(query.since, query.until);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "ad", params.adId);
            const op = yield* requireManagementOp(adapter, "queryInsights");
            const breakdowns = parseBreakdowns(query.breakdowns);
            const rows = yield* op({
              ...reach,
              level: "ad",
              objectId: params.adId,
              since: range.since,
              until: range.until,
              breakdowns,
              timeIncrement: query.timeIncrement,
              currency: account.currency,
            }).pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", params.adId)));

            const totals = sumTreeMetrics(rows.map((row) => treeMetricsOf(row)));
            return {
              adAccountId,
              objectKind: "ad" as const,
              objectId: params.adId,
              currency: account.currency,
              since: range.since,
              until: range.until,
              breakdowns: [...breakdowns],
              totals,
              rows: [...rows],
            };
          }),
        )
        // --- Creatives CRUD ---------------------------------------------------
        .handle(
          "listCreatives",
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
            const op = yield* requireManagementOp(adapter, "listCreatives");
            const page = yield* op({
              ...reach,
              limit: query.limit ?? defaultCreativePageSize,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

            return {
              items: page.items.map((row) => toCreative(adAccountId, row)),
              nextCursor: page.nextCursor,
            };
          }),
        )
        .handle(
          "createCreative",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "creative");
            const op = yield* requireManagementOp(adapter, "createCreative");
            const created = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                op({ ...reach, name: payload.name, creative: payload.creative }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "creative")));

            return toCreative(adAccountId, created);
          }),
        )
        .handle(
          "getCreative",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "creative", params.creativeId);
            const op = yield* requireManagementOp(adapter, "getCreative");
            const found = yield* op({ ...reach, creativeId: params.creativeId }).pipe(
              Effect.mapError(mapNetworkError(adAccountId, "creative", params.creativeId)),
            );
            if (found === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "creative",
                objectId: params.creativeId,
              });
            }

            return toCreative(adAccountId, found);
          }),
        )
        .handle(
          "updateCreative",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "creative", params.creativeId);
            const op = yield* requireManagementOp(adapter, "updateCreative");
            const updated = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                op({
                  ...reach,
                  creativeId: params.creativeId,
                  name: payload.name,
                  status: payload.status,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "creative", params.creativeId)));

            return toCreative(adAccountId, updated);
          }),
        )
        .handle(
          "deleteCreative",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "creative", params.creativeId);
            const op = yield* requireManagementOp(adapter, "deleteCreative");
            yield* gate
              .serial(
                networkAccountOf(adAccountId),
                op({ ...reach, creativeId: params.creativeId }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "creative", params.creativeId)));
          }),
        )
        // --- Ad Images & Videos -----------------------------------------------
        .handle(
          "listAdImages",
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
            const op = yield* requireManagementOp(adapter, "listImages");
            const page = yield* op({
              ...reach,
              limit: query.limit ?? defaultCreativePageSize,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

            return {
              items: page.items.map((row) => toImage(adAccountId, row)),
              nextCursor: page.nextCursor,
            };
          }),
        )
        .handle(
          "uploadAdImage",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "image");
            const op = yield* requireManagementOp(adapter, "uploadImage");
            const uploaded = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                op({
                  ...reach,
                  name: payload.name,
                  bytesBase64: payload.bytesBase64,
                  sourceUrl: payload.sourceUrl,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "image")));

            return toImage(adAccountId, uploaded);
          }),
        )
        .handle(
          "listAdVideos",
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
            const op = yield* requireManagementOp(adapter, "listVideos");
            const page = yield* op({
              ...reach,
              limit: query.limit ?? defaultCreativePageSize,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

            return {
              items: page.items.map((row) => toVideo(adAccountId, row)),
              nextCursor: page.nextCursor,
            };
          }),
        )
        .handle(
          "uploadAdVideo",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "video");
            const op = yield* requireManagementOp(adapter, "uploadVideo");
            const uploaded = yield* gate
              .serial(
                networkAccountOf(adAccountId),
                op({
                  ...reach,
                  fileUrl: payload.fileUrl,
                  title: payload.title,
                  description: payload.description,
                }),
              )
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "video")));

            return toVideo(adAccountId, uploaded);
          }),
        )
        .handle(
          "deleteAdVideo",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "video", params.videoId);
            const op = yield* requireManagementOp(adapter, "deleteVideo");
            yield* gate
              .serial(networkAccountOf(adAccountId), op({ ...reach, videoId: params.videoId }))
              .pipe(Effect.mapError(mapNetworkError(adAccountId, "video", params.videoId)));
          }),
        )
        // --- Ad Previews ------------------------------------------------------
        .handle(
          "generateAdPreview",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "preview");
            const op = yield* requireManagementOp(adapter, "generatePreview");
            return yield* op({
              ...reach,
              format: payload.format,
              creative: payload.creative,
            }).pipe(Effect.mapError(mapNetworkError(adAccountId, "preview")));
          }),
        )
        .handle(
          "getAdPreview",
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
            const op = yield* requireManagementOp(adapter, "getAdPreview");
            return yield* op({
              ...reach,
              adId: params.adId,
              format: query.format ?? "DESKTOP_FEED_STANDARD",
            }).pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", params.adId)));
          }),
        )
        // --- Performance, Timeline, Live Insights & Async Reports -------------
        .handle(
          "getAdsPerformance",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const range = yield* validateDayRange(query.since, query.until);
            const compareRange =
              query.compareSince !== undefined && query.compareUntil !== undefined
                ? yield* validateDayRange(query.compareSince, query.compareUntil)
                : null;
            const account = yield* connectedAccount(adAccountId, request.headers);

            const campaignsPage = yield* insightsStore.campaigns(adAccountId, {
              after: null,
              take: 500,
            });
            const days = yield* insightsStore.days(adAccountId, range, { _tag: "Campaigns" });

            const byCampaign = new Map<
              string,
              { spend: number; impressions: number; clicks: number; results: number | null }
            >();
            for (const d of days) {
              const cur = byCampaign.get(d.objectId) ?? {
                spend: 0,
                impressions: 0,
                clicks: 0,
                results: null,
              };
              cur.spend += d.spend;
              cur.impressions += d.impressions;
              cur.clicks += d.clicks;
              if (d.results !== null) cur.results = (cur.results ?? 0) + d.results;
              byCampaign.set(d.objectId, cur);
            }

            const totals = sumTreeMetrics(days.map((d) => treeMetricsOf(d)));
            const comparison =
              compareRange === null
                ? null
                : sumTreeMetrics(
                    (yield* insightsStore.days(adAccountId, compareRange, {
                      _tag: "Campaigns",
                    })).map((d) => treeMetricsOf(d)),
                  );

            const activeCampaigns = campaignsPage.entries.filter(
              (c) => c.status === "active",
            ).length;

            const topCampaigns = campaignsPage.entries
              .map((c) => {
                const raw = byCampaign.get(c.campaignId) ?? {
                  spend: 0,
                  impressions: 0,
                  clicks: 0,
                  results: null,
                };
                return {
                  campaignId: c.campaignId,
                  name: c.name,
                  status: c.status,
                  metrics: treeMetricsOf(raw),
                };
              })
              .toSorted((a, b) => b.metrics.spend - a.metrics.spend)
              .slice(0, 10);

            return {
              adAccountId,
              currency: account.currency,
              since: range.since,
              until: range.until,
              compareSince: compareRange?.since ?? null,
              compareUntil: compareRange?.until ?? null,
              totals,
              comparison,
              activeCampaigns,
              topCampaigns,
            };
          }),
        )
        .handle(
          "getAdsTimeline",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const range = yield* validateDayRange(query.since, query.until);
            const granularity = query.granularity ?? "day";
            const account = yield* connectedAccount(adAccountId, request.headers);

            const days = yield* insightsStore.days(
              adAccountId,
              range,
              query.objectId === undefined
                ? { _tag: "Campaigns" }
                : { _tag: "Objects", objectIds: [query.objectId] },
            );

            const buckets = new Map<
              string,
              { spend: number; impressions: number; clicks: number; results: number | null }
            >();
            for (const d of days) {
              const key = bucketFor(d.day, granularity);
              const cur = buckets.get(key) ?? {
                spend: 0,
                impressions: 0,
                clicks: 0,
                results: null,
              };
              cur.spend += d.spend;
              cur.impressions += d.impressions;
              cur.clicks += d.clicks;
              if (d.results !== null) cur.results = (cur.results ?? 0) + d.results;
              buckets.set(key, cur);
            }

            const points = [...buckets.entries()]
              .toSorted(([a], [b]) => a.localeCompare(b))
              .map(([period, raw]) => ({ period, metrics: treeMetricsOf(raw) }));

            return {
              adAccountId,
              currency: account.currency,
              since: range.since,
              until: range.until,
              granularity,
              points,
              totals: sumTreeMetrics(points.map((p) => p.metrics)),
            };
          }),
        )
        .handle(
          "queryAdsInsights",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const range = yield* validateDayRange(query.since, query.until);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId);
            const op = yield* requireManagementOp(adapter, "queryInsights");
            const level = query.level ?? "campaign";
            const breakdowns = parseBreakdowns(query.breakdowns);
            const rows = yield* op({
              ...reach,
              level,
              since: range.since,
              until: range.until,
              breakdowns,
              timeIncrement: query.timeIncrement,
              limit: query.limit,
              currency: account.currency,
            }).pipe(Effect.mapError(mapNetworkError(adAccountId)));

            return {
              adAccountId,
              level,
              currency: account.currency,
              since: range.since,
              until: range.until,
              breakdowns: [...breakdowns],
              rows: [...rows],
            };
          }),
        )
        .handle(
          "createAdsReport",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            const range = yield* validateDayRange(payload.since, payload.until);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "report");
            const op = yield* requireManagementOp(adapter, "createReport");
            const report = yield* op({
              ...reach,
              level: payload.level,
              since: range.since,
              until: range.until,
              breakdowns: payload.breakdowns ?? [],
              timeIncrement: payload.timeIncrement,
              currency: account.currency,
            }).pipe(Effect.mapError(mapNetworkError(adAccountId, "report")));

            return {
              reportId: report.reportId,
              adAccountId,
              status: report.status,
              percentComplete: report.percentComplete,
              rows: [...report.rows],
            };
          }),
        )
        .handle(
          "getAdsReport",
          Effect.fn(function* ({ headers, params, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(query.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId, "report", params.reportId);
            const op = yield* requireManagementOp(adapter, "getReport");
            const report = yield* op({
              ...reach,
              reportId: params.reportId,
              currency: account.currency,
            }).pipe(Effect.mapError(mapNetworkError(adAccountId, "report", params.reportId)));
            if (report === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "report",
                objectId: params.reportId,
              });
            }

            return {
              reportId: report.reportId,
              adAccountId,
              status: report.status,
              percentComplete: report.percentComplete,
              rows: [...report.rows],
            };
          }),
        )
        // --- Staged Changes (Human-in-the-Loop Review) ------------------------
        .handle(
          "listStagedChanges",
          Effect.fn(function* ({ headers, query, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId =
              query.adAccountId === undefined
                ? undefined
                : yield* accountIdIn(query.adAccountId, workspaceId);
            const rows = yield* stagedStore.list(workspaceId, {
              ...(adAccountId === undefined ? {} : { adAccountId }),
              ...(query.status === undefined ? {} : { status: query.status }),
            });

            return { items: rows.map(toStagedChange) };
          }),
        )
        .handle(
          "createStagedChange",
          Effect.fn(function* ({ headers, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            // Even an AI agent with ads:read may propose a staged change for human review;
            // confirming and committing spend still requires ads:spend with no impersonation.
            yield* requirePermission(actor, workspaceId, canReadAds);
            const adAccountId = yield* accountIdIn(payload.adAccountId, workspaceId);
            yield* connectedAccount(adAccountId, request.headers);
            const now = yield* DateTime.now;
            const row: StagedChangeRow = {
              id: `chg_${(yield* randomUuid).replaceAll("-", "").slice(0, 16)}`,
              workspaceId,
              adAccountId,
              kind: payload.kind,
              targetId: payload.targetId ?? null,
              summary: payload.summary,
              payload: { ...payload.payload },
              estimatedSpend: payload.estimatedSpend ?? null,
              currency: payload.currency ?? null,
              status: "pending",
              resultObjectId: null,
              failureCode: null,
              createdBy: actor._tag === "Member" ? actor.userId : "system",
              createdAt: now,
              updatedAt: now,
              confirmedAt: null,
            };
            yield* stagedStore.put(row);

            return toStagedChange(row);
          }),
        )
        .handle(
          "getStagedChange",
          Effect.fn(function* ({ headers, params, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: false },
            );
            yield* requirePermission(actor, workspaceId, canReadAds);
            const found = yield* stagedStore.get(workspaceId, params.changeId);
            if (found === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "stagedChange",
                objectId: params.changeId,
              });
            }

            return toStagedChange(found);
          }),
        )
        .handle(
          "updateStagedChange",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const existing = yield* stagedStore.get(workspaceId, params.changeId);
            if (existing === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "stagedChange",
                objectId: params.changeId,
              });
            }
            const now = yield* DateTime.now;
            const updated = yield* stagedStore.update(workspaceId, params.changeId, {
              ...(payload.summary === undefined ? {} : { summary: payload.summary }),
              ...(payload.payload === undefined ? {} : { payload: { ...payload.payload } }),
              ...(payload.estimatedSpend === undefined
                ? {}
                : { estimatedSpend: payload.estimatedSpend }),
              updatedAt: now,
            });
            if (updated === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "stagedChange",
                objectId: params.changeId,
              });
            }

            return toStagedChange(updated);
          }),
        )
        .handle(
          "deleteStagedChange",
          Effect.fn(function* ({ headers, params, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const removed = yield* stagedStore.remove(workspaceId, params.changeId);
            if (!removed) {
              return yield* AdObjectNotFound.make({
                objectKind: "stagedChange",
                objectId: params.changeId,
              });
            }
          }),
        )
        .handle(
          "restageChange",
          Effect.fn(function* ({ headers, params, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canPauseOrDeleteAds);
            const existing = yield* stagedStore.get(workspaceId, params.changeId);
            if (existing === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "stagedChange",
                objectId: params.changeId,
              });
            }
            const now = yield* DateTime.now;
            const cloned: StagedChangeRow = {
              id: `chg_${(yield* randomUuid).replaceAll("-", "").slice(0, 16)}`,
              workspaceId,
              adAccountId: existing.adAccountId,
              kind: existing.kind,
              targetId: existing.targetId,
              summary: existing.summary,
              payload: { ...existing.payload },
              estimatedSpend: existing.estimatedSpend,
              currency: existing.currency,
              status: "pending",
              resultObjectId: null,
              failureCode: null,
              createdBy: actor._tag === "Member" ? actor.userId : existing.createdBy,
              createdAt: now,
              updatedAt: now,
              confirmedAt: null,
            };
            yield* stagedStore.put(cloned);

            return toStagedChange(cloned);
          }),
        )
        .handle(
          "confirmStagedChange",
          Effect.fn(function* ({ headers, params, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            yield* requirePermission(actor, workspaceId, canSpendAds, {
              forbidImpersonation: true,
            });
            const change = yield* stagedStore.get(workspaceId, params.changeId);
            if (change === null) {
              return yield* AdObjectNotFound.make({
                objectKind: "stagedChange",
                objectId: params.changeId,
              });
            }
            if (change.status !== "pending") {
              return yield* AdNetworkRefused.make({
                kind: "invalidInput",
                networkCode: "staged_change_not_pending",
              });
            }

            const adAccountId = yield* accountIdIn(change.adAccountId, workspaceId);
            const account = yield* connectedAccount(adAccountId, request.headers);
            const { adapter, reach } = yield* reachFor(adAccountId);
            const networkAccountId = networkAccountOf(adAccountId);
            const now = yield* DateTime.now;

            const keys = yield* idempotency(
              workspaceId,
              "ads.confirmStagedChange",
              headers["idempotency-key"],
              { changeId: change.id },
              change.id,
            );

            const reserveOnCeiling = (input: {
              readonly budget: Budget;
              readonly currency: Currency;
              readonly startsAt: DateTime.Utc | null;
              readonly endsAt: DateTime.Utc;
              readonly targeting: Targeting;
              readonly specialAdCategory: SpecialAdCategory;
              readonly beneficiary: string | null;
              readonly payer: string | null;
            }) =>
              Effect.flatMap(keys.idOf(`staged-${change.id}`), (id) => {
                const commitmentId = BoostId.make(id);
                return ads
                  .ReserveSpend(
                    {
                      commitmentId,
                      adAccountId,
                      budget: input.budget,
                      currency: input.currency,
                      startsAt: input.startsAt,
                      endsAt: input.endsAt,
                      targeting: input.targeting,
                      specialAdCategory: input.specialAdCategory,
                      beneficiary: input.beneficiary,
                      payer: input.payer,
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
                    Effect.as(commitmentId),
                  );
              });

            const settleToConfirmed = (objectId: string, expected: string) => () =>
              settleActivationOutcome(adapter, reach, objectId).pipe(
                Effect.map((s): "confirmed" | "unconfirmed" =>
                  s === expected ? "confirmed" : "unconfirmed",
                ),
              );

            const markOutcome = (
              status: "confirmed" | "unconfirmed" | "failed",
              resultObjectId: string | null,
              failureCode: string | null,
            ) =>
              Effect.gen(function* () {
                const at = yield* DateTime.now;
                const updated = yield* stagedStore.update(workspaceId, change.id, {
                  status,
                  resultObjectId,
                  failureCode,
                  updatedAt: at,
                  confirmedAt: status === "confirmed" || status === "unconfirmed" ? at : null,
                });

                return toStagedChange(
                  updated ?? {
                    ...change,
                    status,
                    resultObjectId,
                    failureCode,
                    updatedAt: at,
                    confirmedAt: at,
                  },
                );
              });

            const execute = Match.value(change.kind).pipe(
              Match.literalsExhaustive({
                createStandaloneAd: () =>
                  Effect.gen(function* () {
                    const parsed = yield* decodeWith(StagedStandalonePayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    const currency = yield* decodeWith(Currency, ["body", "currency"])(
                      parsed.currency,
                    );
                    const targeting = yield* decodeWith(Targeting, ["body", "targeting"])(
                      domainTargetingOf(parsed.targeting),
                    );
                    const specialAdCategory = yield* decodeWith(SpecialAdCategory, [
                      "body",
                      "specialAdCategory",
                    ])(parsed.specialAdCategory ?? "none");
                    const createCampaignOp = yield* requireManagementOp(adapter, "createCampaign");
                    const createAdSetOp = yield* requireManagementOp(adapter, "createAdSet");
                    const createAdOp = yield* requireManagementOp(adapter, "createAd");
                    const setAdStatusOp = yield* requireManagementOp(adapter, "setAdStatus");
                    const setAdSetStatusOp = yield* requireManagementOp(adapter, "setAdSetStatus");
                    const setCampaignStatusOp = yield* requireManagementOp(
                      adapter,
                      "setCampaignStatus",
                    );

                    const commitmentId = yield* reserveOnCeiling({
                      budget: domainBudgetOf(parsed.budget),
                      currency,
                      startsAt: parsed.startsAt ?? null,
                      endsAt: parsed.endsAt,
                      targeting,
                      specialAdCategory,
                      beneficiary: parsed.beneficiary ?? null,
                      payer: parsed.payer ?? null,
                    });

                    const effectiveStartsAt = startOf({ startsAt: parsed.startsAt ?? null }, now);
                    const created = yield* gate
                      .serial(
                        networkAccountId,
                        Effect.gen(function* () {
                          const campaign = yield* createCampaignOp({
                            ...reach,
                            name: parsed.name,
                            objective: parsed.objective,
                            specialAdCategory,
                          });
                          const adSet = yield* createAdSetOp({
                            ...reach,
                            campaignId: campaign.id,
                            name: parsed.name,
                            objective: parsed.objective,
                            optimizationGoal: parsed.optimizationGoal,
                            bidStrategy: parsed.bidStrategy,
                            bidAmount: parsed.bidAmount,
                            budget: parsed.budget,
                            startsAt: effectiveStartsAt,
                            endsAt: parsed.endsAt,
                            targeting: parsed.targeting,
                            beneficiary: parsed.beneficiary ?? null,
                            payer: parsed.payer ?? null,
                          });
                          const ad = yield* createAdOp({
                            ...reach,
                            adSetId: adSet.id,
                            name: parsed.name,
                            creative: parsed.creative,
                          });

                          return { campaign, adSet, ad };
                        }),
                      )
                      .pipe(
                        Effect.tapError(() => releaseCommitment(adAccountId, commitmentId)),
                        Effect.mapError(mapNetworkError(adAccountId, "ad")),
                      );

                    let finalStatus: "confirmed" | "unconfirmed" = "confirmed";
                    if (parsed.activate === true) {
                      // Innermost-out activation: ad -> adSet -> campaign.
                      const activated = yield* gate
                        .serial(
                          networkAccountId,
                          Effect.gen(function* () {
                            yield* setAdStatusOp({
                              ...reach,
                              adId: created.ad.id,
                              status: "active",
                            });
                            yield* setAdSetStatusOp({
                              ...reach,
                              adSetId: created.adSet.id,
                              status: "active",
                            });
                            yield* setCampaignStatusOp({
                              ...reach,
                              campaignId: created.campaign.id,
                              status: "active",
                            });
                          }),
                        )
                        .pipe(
                          Effect.as<"confirmed">("confirmed"),
                          Effect.catchTags({
                            OutcomeUnknown: settleToConfirmed(created.ad.id, "active"),
                            Lost: settleToConfirmed(created.ad.id, "active"),
                          }),
                          Effect.mapError(mapNetworkError(adAccountId, "ad", created.ad.id)),
                        );
                      finalStatus = activated;
                    }
                    return yield* markOutcome(finalStatus, created.ad.id, null);
                  }),

                createCampaign: () =>
                  Effect.gen(function* () {
                    const parsed = yield* decodeWith(StagedCampaignPayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    const createCampaignOp = yield* requireManagementOp(adapter, "createCampaign");
                    const setCampaignStatusOp = yield* requireManagementOp(
                      adapter,
                      "setCampaignStatus",
                    );
                    const specialAdCategory = yield* decodeWith(SpecialAdCategory, [
                      "body",
                      "specialAdCategory",
                    ])(parsed.specialAdCategory ?? "none");

                    let commitmentId: BoostId | null = null;
                    if (parsed.budget !== undefined) {
                      const currency = yield* decodeWith(Currency, ["body", "currency"])(
                        parsed.currency ?? account.currency,
                      );
                      commitmentId = yield* reserveOnCeiling({
                        budget: domainBudgetOf(parsed.budget),
                        currency,
                        startsAt: null,
                        endsAt: parsed.endsAt ?? defaultEndDate(now),
                        targeting: fallbackTargeting,
                        specialAdCategory,
                        beneficiary: null,
                        payer: null,
                      });
                    }

                    const created = yield* gate
                      .serial(
                        networkAccountId,
                        createCampaignOp({
                          ...reach,
                          name: parsed.name,
                          objective: parsed.objective,
                          budget: parsed.budget,
                          spendCap: parsed.spendCap,
                          specialAdCategory,
                        }),
                      )
                      .pipe(
                        Effect.tapError(() =>
                          commitmentId === null
                            ? Effect.void
                            : releaseCommitment(adAccountId, commitmentId),
                        ),
                        Effect.mapError(mapNetworkError(adAccountId, "campaign")),
                      );

                    let finalStatus: "confirmed" | "unconfirmed" = "confirmed";
                    if (parsed.activate === true) {
                      yield* verifyActivationAllowed({
                        adAccountId,
                        workspaceId,
                        headers: request.headers,
                        answers,
                        managed,
                      });
                      finalStatus = yield* gate
                        .serial(
                          networkAccountId,
                          setCampaignStatusOp({
                            ...reach,
                            campaignId: created.id,
                            status: "active",
                          }),
                        )
                        .pipe(
                          Effect.as<"confirmed">("confirmed"),
                          Effect.catchTags({
                            OutcomeUnknown: settleToConfirmed(created.id, "active"),
                            Lost: settleToConfirmed(created.id, "active"),
                          }),
                          Effect.mapError(mapNetworkError(adAccountId, "campaign", created.id)),
                        );
                    }
                    return yield* markOutcome(finalStatus, created.id, null);
                  }),

                updateCampaign: () =>
                  Effect.gen(function* () {
                    const targetId = change.targetId;
                    if (targetId === null) {
                      return yield* AdObjectNotFound.make({ objectKind: "campaign" });
                    }
                    const parsed = yield* decodeWith(StagedUpdateCampaignPayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    const op = yield* requireManagementOp(adapter, "updateCampaign");
                    const updated = yield* gate
                      .serial(
                        networkAccountId,
                        op({
                          ...reach,
                          campaignId: targetId,
                          name: parsed.name,
                          budget: parsed.budget,
                          spendCap: parsed.spendCap,
                        }),
                      )
                      .pipe(Effect.mapError(mapNetworkError(adAccountId, "campaign", targetId)));
                    return yield* markOutcome("confirmed", updated.id, null);
                  }),

                setCampaignStatus: () =>
                  Effect.gen(function* () {
                    const targetId = change.targetId;
                    if (targetId === null) {
                      return yield* AdObjectNotFound.make({ objectKind: "campaign" });
                    }
                    const parsed = yield* decodeWith(StagedStatusPayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    if (parsed.status === "active") {
                      yield* verifyActivationAllowed({
                        adAccountId,
                        workspaceId,
                        headers: request.headers,
                        answers,
                        managed,
                      });
                    }
                    const op = yield* requireManagementOp(adapter, "setCampaignStatus");
                    const finalStatus = yield* gate
                      .serial(
                        networkAccountId,
                        op({ ...reach, campaignId: targetId, status: parsed.status }),
                      )
                      .pipe(
                        Effect.as<"confirmed">("confirmed"),
                        Effect.catchTags({
                          OutcomeUnknown: settleToConfirmed(targetId, parsed.status),
                          Lost: settleToConfirmed(targetId, parsed.status),
                        }),
                        Effect.mapError(mapNetworkError(adAccountId, "campaign", targetId)),
                      );
                    return yield* markOutcome(finalStatus, targetId, null);
                  }),

                createAdSet: () =>
                  Effect.gen(function* () {
                    const parsed = yield* decodeWith(StagedAdSetPayloadSchema, ["body", "payload"])(
                      change.payload,
                    );
                    const currency = yield* decodeWith(Currency, ["body", "currency"])(
                      parsed.currency,
                    );
                    const targeting = yield* decodeWith(Targeting, ["body", "targeting"])(
                      domainTargetingOf(parsed.targeting),
                    );
                    const specialAdCategory = yield* decodeWith(SpecialAdCategory, [
                      "body",
                      "specialAdCategory",
                    ])(parsed.specialAdCategory ?? "none");
                    const createAdSetOp = yield* requireManagementOp(adapter, "createAdSet");
                    const setAdSetStatusOp = yield* requireManagementOp(adapter, "setAdSetStatus");

                    const commitmentId = yield* reserveOnCeiling({
                      budget: domainBudgetOf(parsed.budget),
                      currency,
                      startsAt: parsed.startsAt ?? null,
                      endsAt: parsed.endsAt,
                      targeting,
                      specialAdCategory,
                      beneficiary: parsed.beneficiary ?? null,
                      payer: parsed.payer ?? null,
                    });

                    const effectiveStartsAt = startOf({ startsAt: parsed.startsAt ?? null }, now);
                    const created = yield* gate
                      .serial(
                        networkAccountId,
                        createAdSetOp({
                          ...reach,
                          campaignId: parsed.campaignId,
                          name: parsed.name,
                          objective: parsed.objective,
                          optimizationGoal: parsed.optimizationGoal,
                          bidStrategy: parsed.bidStrategy,
                          bidAmount: parsed.bidAmount,
                          budget: parsed.budget,
                          startsAt: effectiveStartsAt,
                          endsAt: parsed.endsAt,
                          targeting: parsed.targeting,
                          beneficiary: parsed.beneficiary ?? null,
                          payer: parsed.payer ?? null,
                        }),
                      )
                      .pipe(
                        Effect.tapError(() => releaseCommitment(adAccountId, commitmentId)),
                        Effect.mapError(mapNetworkError(adAccountId, "adSet")),
                      );

                    let finalStatus: "confirmed" | "unconfirmed" = "confirmed";
                    if (parsed.activate === true) {
                      finalStatus = yield* gate
                        .serial(
                          networkAccountId,
                          setAdSetStatusOp({ ...reach, adSetId: created.id, status: "active" }),
                        )
                        .pipe(
                          Effect.as<"confirmed">("confirmed"),
                          Effect.catchTags({
                            OutcomeUnknown: settleToConfirmed(created.id, "active"),
                            Lost: settleToConfirmed(created.id, "active"),
                          }),
                          Effect.mapError(mapNetworkError(adAccountId, "adSet", created.id)),
                        );
                    }
                    return yield* markOutcome(finalStatus, created.id, null);
                  }),

                updateAdSet: () =>
                  Effect.gen(function* () {
                    const targetId = change.targetId;
                    if (targetId === null) {
                      return yield* AdObjectNotFound.make({ objectKind: "adSet" });
                    }
                    const parsed = yield* decodeWith(StagedUpdateAdSetPayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    const op = yield* requireManagementOp(adapter, "updateAdSet");
                    const updated = yield* gate
                      .serial(
                        networkAccountId,
                        op({
                          ...reach,
                          adSetId: targetId,
                          name: parsed.name,
                          budget: parsed.budget,
                          bidAmount: parsed.bidAmount,
                          endsAt: parsed.endsAt,
                          targeting: parsed.targeting,
                          beneficiary: parsed.beneficiary,
                          payer: parsed.payer,
                        }),
                      )
                      .pipe(Effect.mapError(mapNetworkError(adAccountId, "adSet", targetId)));
                    return yield* markOutcome("confirmed", updated.id, null);
                  }),

                setAdSetStatus: () =>
                  Effect.gen(function* () {
                    const targetId = change.targetId;
                    if (targetId === null) {
                      return yield* AdObjectNotFound.make({ objectKind: "adSet" });
                    }
                    const parsed = yield* decodeWith(StagedStatusPayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    if (parsed.status === "active") {
                      yield* verifyActivationAllowed({
                        adAccountId,
                        workspaceId,
                        headers: request.headers,
                        answers,
                        managed,
                      });
                    }
                    const op = yield* requireManagementOp(adapter, "setAdSetStatus");
                    const finalStatus = yield* gate
                      .serial(
                        networkAccountId,
                        op({ ...reach, adSetId: targetId, status: parsed.status }),
                      )
                      .pipe(
                        Effect.as<"confirmed">("confirmed"),
                        Effect.catchTags({
                          OutcomeUnknown: settleToConfirmed(targetId, parsed.status),
                          Lost: settleToConfirmed(targetId, parsed.status),
                        }),
                        Effect.mapError(mapNetworkError(adAccountId, "adSet", targetId)),
                      );
                    return yield* markOutcome(finalStatus, targetId, null);
                  }),

                updateAd: () =>
                  Effect.gen(function* () {
                    const targetId = change.targetId;
                    if (targetId === null) {
                      return yield* AdObjectNotFound.make({ objectKind: "ad" });
                    }
                    const parsed = yield* decodeWith(StagedUpdateAdPayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    const op = yield* requireManagementOp(adapter, "updateAd");
                    const updated = yield* gate
                      .serial(
                        networkAccountId,
                        op({
                          ...reach,
                          adId: targetId,
                          name: parsed.name,
                          creative: parsed.creative,
                        }),
                      )
                      .pipe(Effect.mapError(mapNetworkError(adAccountId, "ad", targetId)));
                    return yield* markOutcome("confirmed", updated.id, null);
                  }),

                setAdStatus: () =>
                  Effect.gen(function* () {
                    const targetId = change.targetId;
                    if (targetId === null) {
                      return yield* AdObjectNotFound.make({ objectKind: "ad" });
                    }
                    const parsed = yield* decodeWith(StagedStatusPayloadSchema, [
                      "body",
                      "payload",
                    ])(change.payload);
                    if (parsed.status === "active") {
                      yield* verifyActivationAllowed({
                        adAccountId,
                        workspaceId,
                        headers: request.headers,
                        answers,
                        managed,
                      });
                    }
                    const op = yield* requireManagementOp(adapter, "setAdStatus");
                    const finalStatus = yield* gate
                      .serial(
                        networkAccountId,
                        op({ ...reach, adId: targetId, status: parsed.status }),
                      )
                      .pipe(
                        Effect.as<"confirmed">("confirmed"),
                        Effect.catchTags({
                          OutcomeUnknown: settleToConfirmed(targetId, parsed.status),
                          Lost: settleToConfirmed(targetId, parsed.status),
                        }),
                        Effect.mapError(mapNetworkError(adAccountId, "ad", targetId)),
                      );
                    return yield* markOutcome(finalStatus, targetId, null);
                  }),
              }),
            );
            return yield* execute;
          }),
        )
    );
  }),
);
