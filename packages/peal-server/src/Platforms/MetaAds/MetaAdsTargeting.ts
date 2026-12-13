import {
  createAdAccountCustomaudiences,
  createCustomAudienceUsers,
  deleteCustomAudience,
  deleteCustomAudienceUsers,
  getCustomAudience,
  listAdAccountCustomaudiences,
  listAdAccountDeliveryEstimate,
  listAdAccountReachestimate,
  listAdAccountSavedAudiences,
  listAdAccountTargetingbrowse,
  listAdAccountTargetingsearch,
  updateCustomAudience,
} from "@distilled.cloud/meta-business/meta-business";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { AdOptimizationGoal, AdTargetingSpec } from "peal-contract/AdsSchemas";
import type {
  AdAudienceSubtype,
  AdTargetingOption,
  AdTargetingOptionType,
} from "peal-contract/AdsSchemasC1";
import type { HashedAudienceUser } from "../../Ads/AudienceHashing.ts";
import type {
  ManagedAudience,
  ManagedSavedAudience,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { Reach } from "../../Ads/NetworkAdapter.ts";
import { decoded, type Failed, IdText, Made, nextCursor, Paging } from "../Meta/Graph.ts";
import type { MetaRunner } from "./MetaAdsManagement.ts";

const idOf = (value: string | number): string => String(value);

const actOf = (reach: Reach): string => `act_${reach.networkAccountId.split(":")[1] ?? ""}`;

const parseUtc = (raw: string | undefined): DateTime.Utc | null => {
  if (raw === undefined || raw === "") return null;
  const parsed = DateTime.make(raw);
  return Option.isSome(parsed) ? parsed.value : null;
};

const toMetaOptimizationGoal = (goal: AdOptimizationGoal | undefined): string => {
  switch (goal) {
    case "impressions":
      return "IMPRESSIONS";
    case "reach":
      return "REACH";
    case "landingPageViews":
      return "LANDING_PAGE_VIEWS";
    case "conversions":
      return "OFFSITE_CONVERSIONS";
    case "leadGeneration":
      return "LEAD_GENERATION";
    case "qualityCall":
      return "QUALITY_CALL";
    case "videoViews":
      return "THRUPLAY";
    case "postEngagement":
      return "POST_ENGAGEMENT";
    case "appInstalls":
      return "APP_INSTALLS";
    case "conversations":
      return "CONVERSATIONS";
    default:
      return "LINK_CLICKS";
  }
};

const toMetaTargetingSpec = (targeting: AdTargetingSpec) => {
  const genders =
    targeting.genders === undefined
      ? []
      : targeting.genders.flatMap((g) => {
          if (g === "male") return [1];
          if (g === "female") return [2];
          return [];
        });
  return {
    geo_locations: { countries: [...targeting.countries] },
    ...(targeting.ageMin === undefined ? {} : { age_min: targeting.ageMin }),
    ...(targeting.ageMax === undefined ? {} : { age_max: targeting.ageMax }),
    ...(genders.length > 0 ? { genders } : {}),
    ...(targeting.interestIds !== undefined && targeting.interestIds.length > 0
      ? { interests: targeting.interestIds.map((id) => ({ id, name: id })) }
      : {}),
    ...(targeting.customAudienceIds !== undefined && targeting.customAudienceIds.length > 0
      ? { custom_audiences: targeting.customAudienceIds.map((id) => ({ id })) }
      : {}),
  };
};

const mapOptionType = (raw: string | undefined): AdTargetingOptionType => {
  switch ((raw ?? "").toLowerCase()) {
    case "interests":
    case "interest":
      return "interest";
    case "behaviors":
    case "behavior":
      return "behavior";
    case "work_employers":
    case "employers":
      return "employer";
    case "work_positions":
    case "job_titles":
      return "jobTitle";
    case "industries":
      return "industry";
    case "locations":
    case "adgeolocation":
      return "location";
    case "locales":
      return "locale";
    case "demographics":
    case "life_events":
    case "family_statuses":
      return "demographic";
    default:
      return "other";
  }
};

const toMetaLimitType = (type: AdTargetingOptionType | undefined): string | undefined => {
  switch (type) {
    case "interest":
      return "interests";
    case "behavior":
      return "behaviors";
    case "employer":
      return "work_employers";
    case "jobTitle":
      return "work_positions";
    case "industry":
      return "industries";
    case "locale":
      return "locales";
    default:
      return undefined;
  }
};

const mapSubtype = (raw: string | undefined): AdAudienceSubtype => {
  switch ((raw ?? "").toUpperCase()) {
    case "CUSTOM":
      return "custom";
    case "WEBSITE":
      return "website";
    case "APP":
      return "app";
    case "ENGAGEMENT":
      return "engagement";
    case "LOOKALIKE":
      return "lookalike";
    default:
      return "other";
  }
};

const toMetaSubtype = (subtype: AdAudienceSubtype): string => {
  switch (subtype) {
    case "website":
      return "WEBSITE";
    case "app":
      return "APP";
    case "engagement":
      return "ENGAGEMENT";
    case "lookalike":
      return "LOOKALIKE";
    default:
      return "CUSTOM";
  }
};

const TargetingNode = Schema.Struct({
  id: Schema.optional(IdText),
  key: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  type: Schema.optional(Schema.String),
  path: Schema.String.pipe(Schema.Array, Schema.optional),
  description: Schema.optional(Schema.String),
  audience_size_lower_bound: Schema.optional(Schema.Finite),
  audience_size_upper_bound: Schema.optional(Schema.Finite),
});
const TargetingPage = Schema.Struct({ data: Schema.Array(TargetingNode) });

const ReachEstimateRow = Schema.Struct({
  estimate_ready: Schema.optional(Schema.Boolean),
  users_lower_bound: Schema.optional(Schema.Finite),
  users_upper_bound: Schema.optional(Schema.Finite),
});
const ReachEstimatePage = Schema.Struct({ data: Schema.Array(ReachEstimateRow) });

const DeliveryEstimateRow = Schema.Struct({
  estimate_ready: Schema.optional(Schema.Boolean),
  estimate_dau: Schema.optional(Schema.Finite),
  estimate_mau_lower_bound: Schema.optional(Schema.Finite),
  estimate_mau_upper_bound: Schema.optional(Schema.Finite),
});
const DeliveryEstimatePage = Schema.Struct({ data: Schema.Array(DeliveryEstimateRow) });

const AudienceDetail = Schema.Struct({
  id: IdText,
  name: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  subtype: Schema.optional(Schema.String),
  approximate_count_lower_bound: Schema.optional(Schema.Finite),
  approximate_count_upper_bound: Schema.optional(Schema.Finite),
  customer_file_source: Schema.optional(Schema.String),
  time_created: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  time_updated: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
});
const AudiencePage = Schema.Struct({ data: Schema.Array(AudienceDetail), paging: Paging });

const SavedAudienceDetail = Schema.Struct({
  id: IdText,
  name: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  approximate_count_lower_bound: Schema.optional(Schema.Finite),
  approximate_count_upper_bound: Schema.optional(Schema.Finite),
  time_created: Schema.optional(Schema.String),
  time_updated: Schema.optional(Schema.String),
});
const SavedAudiencePage = Schema.Struct({
  data: Schema.Array(SavedAudienceDetail),
  paging: Paging,
});

const UsersMutationReply = Schema.Struct({
  num_received: Schema.optional(Schema.Finite),
  session_id: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
});

const parseMetaTimestamp = (raw: string | number | undefined): DateTime.Utc | null => {
  if (raw === undefined) return null;
  if (Predicate.isNumber(raw)) {
    const dt = DateTime.make(raw * 1000);
    return Option.isSome(dt) ? dt.value : null;
  }
  return parseUtc(raw);
};

const toManagedAudience = (row: typeof AudienceDetail.Type): ManagedAudience => ({
  id: idOf(row.id),
  name: row.name ?? idOf(row.id),
  description: row.description ?? null,
  subtype: mapSubtype(row.subtype),
  approximateCountLowerBound:
    row.approximate_count_lower_bound === undefined
      ? null
      : Math.round(row.approximate_count_lower_bound),
  approximateCountUpperBound:
    row.approximate_count_upper_bound === undefined
      ? null
      : Math.round(row.approximate_count_upper_bound),
  customerFileSource: row.customer_file_source ?? null,
  status: null,
  createdAt: parseMetaTimestamp(row.time_created),
  updatedAt: parseMetaTimestamp(row.time_updated),
});

const toTargetingOption = (row: typeof TargetingNode.Type): AdTargetingOption => ({
  id: row.id !== undefined ? idOf(row.id) : (row.key ?? row.name ?? "unknown"),
  name: row.name ?? row.key ?? "Unknown",
  type: mapOptionType(row.type),
  path: row.path === undefined ? [] : [...row.path],
  description: row.description ?? null,
  audienceSizeLowerBound:
    row.audience_size_lower_bound === undefined ? null : Math.round(row.audience_size_lower_bound),
  audienceSizeUpperBound:
    row.audience_size_upper_bound === undefined ? null : Math.round(row.audience_size_upper_bound),
});

/**
 * Encodes already-hashed SHA-256 user records into Meta's multi-key Custom Audience payload.
 * Never touches raw PII.
 */
const toMetaHashedUsersPayload = (
  users: ReadonlyArray<HashedAudienceUser>,
  customerFileSource: string,
) => ({
  schema: ["EMAIL", "PHONE", "FN", "LN", "CT", "ST", "COUNTRY", "ZIP", "EXTERN_ID"],
  data: users.map((u) => [
    u.emailHash ?? "",
    u.phoneHash ?? "",
    u.firstNameHash ?? "",
    u.lastNameHash ?? "",
    u.cityHash ?? "",
    u.stateHash ?? "",
    u.countryHash ?? "",
    u.postalCodeHash ?? "",
    u.externalIdHash ?? "",
  ]),
  data_source: {
    type: "FILE_IMPORTED",
    sub_type: customerFileSource,
  },
});

const audienceFields = [
  "id",
  "name",
  "description",
  "subtype",
  "approximate_count_lower_bound",
  "approximate_count_upper_bound",
  "customer_file_source",
  "time_created",
  "time_updated",
];

/**
 * Meta Marketing API Phase C1 handlers: targeting discovery (search, browse,
 * reach estimate, delivery/bid estimate) and custom & saved audiences.
 */
export const makeMetaAdsTargeting = (
  on: MetaRunner,
  readFailure: (error: Failed) => ManagementReads,
  writeFailure: (error: Failed) => ManagementWrites,
): Pick<
  NetworkManagementAdapter,
  | "searchTargeting"
  | "browseTargeting"
  | "estimateReach"
  | "estimateBidPricing"
  | "listAudiences"
  | "getAudience"
  | "createAudience"
  | "updateAudience"
  | "deleteAudience"
  | "addAudienceUsers"
  | "removeAudienceUsers"
  | "listSavedAudiences"
> => ({
  searchTargeting: (reach) => {
    const limitType = toMetaLimitType(reach.type);
    return on(
      reach.token,
      listAdAccountTargetingsearch({
        ad_account_id: actOf(reach),
        q: reach.q,
        ...(limitType === undefined ? {} : { limit_type: limitType }),
        limit: reach.limit ?? 25,
      }),
    ).pipe(
      Effect.flatMap(decoded(TargetingPage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => page.data.map(toTargetingOption),
      }),
    );
  },

  browseTargeting: (reach) => {
    const limitType = toMetaLimitType(reach.type);
    return on(
      reach.token,
      listAdAccountTargetingbrowse({
        ad_account_id: actOf(reach),
        ...(limitType === undefined ? {} : { limit_type: limitType }),
        limit: reach.limit ?? 50,
      }),
    ).pipe(
      Effect.flatMap(decoded(TargetingPage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => page.data.map(toTargetingOption),
      }),
    );
  },

  estimateReach: (reach) =>
    on(
      reach.token,
      listAdAccountReachestimate({
        ad_account_id: actOf(reach),
        targeting_spec: toMetaTargetingSpec(reach.targeting),
      }),
    ).pipe(
      Effect.flatMap(decoded(ReachEstimatePage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => {
          const first = page.data[0];
          return {
            estimateReady: first?.estimate_ready ?? false,
            usersLowerBound:
              first?.users_lower_bound === undefined ? null : Math.round(first.users_lower_bound),
            usersUpperBound:
              first?.users_upper_bound === undefined ? null : Math.round(first.users_upper_bound),
          };
        },
      }),
    ),

  estimateBidPricing: (reach) =>
    on(
      reach.token,
      listAdAccountDeliveryEstimate({
        ad_account_id: actOf(reach),
        optimization_goal: toMetaOptimizationGoal(reach.optimizationGoal),
        targeting_spec: toMetaTargetingSpec(reach.targeting),
      }),
    ).pipe(
      Effect.flatMap(decoded(DeliveryEstimatePage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => {
          const first = page.data[0];
          const lower =
            first?.estimate_mau_lower_bound === undefined
              ? null
              : Math.round(first.estimate_mau_lower_bound);
          const upper =
            first?.estimate_mau_upper_bound === undefined
              ? null
              : Math.round(first.estimate_mau_upper_bound);
          return {
            estimateReady: first?.estimate_ready ?? false,
            suggestedBidMin: null,
            suggestedBidMedian: null,
            suggestedBidMax: null,
            estimatedDailyReachLowerBound:
              first?.estimate_dau === undefined ? lower : Math.round(first.estimate_dau),
            estimatedDailyReachUpperBound: upper,
          };
        },
      }),
    ),

  listAudiences: (reach) =>
    on(
      reach.token,
      listAdAccountCustomaudiences({
        ad_account_id: actOf(reach),
        fields: audienceFields,
        limit: reach.limit ?? 50,
        ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
      }),
    ).pipe(
      Effect.flatMap(decoded(AudiencePage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => ({
          items: page.data.map(toManagedAudience),
          nextCursor: nextCursor(page.paging),
        }),
      }),
    ),

  getAudience: (reach) =>
    on(
      reach.token,
      getCustomAudience({
        custom_audience_id: reach.audienceId,
        fields: audienceFields,
      }),
    ).pipe(
      Effect.flatMap(decoded(AudienceDetail)),
      Effect.mapBoth({ onFailure: readFailure, onSuccess: toManagedAudience }),
    ),

  createAudience: (reach) =>
    on(
      reach.token,
      createAdAccountCustomaudiences({
        ad_account_id: actOf(reach),
        name: reach.name,
        subtype: toMetaSubtype(reach.subtype),
        ...(reach.description === undefined ? {} : { description: reach.description }),
        ...(reach.customerFileSource === undefined
          ? {}
          : { customer_file_source: reach.customerFileSource }),
        ...(reach.retentionDays === undefined ? {} : { retention_days: reach.retentionDays }),
        ...(reach.pixelId === undefined ? {} : { pixel_id: reach.pixelId }),
        ...(reach.lookalikeOriginAudienceId === undefined
          ? {}
          : { origin_audience_id: reach.lookalikeOriginAudienceId }),
        ...(reach.lookalikeCountry !== undefined || reach.lookalikeRatio !== undefined
          ? {
              lookalike_spec: JSON.stringify({
                ...(reach.lookalikeCountry === undefined
                  ? {}
                  : { country: reach.lookalikeCountry }),
                ...(reach.lookalikeRatio === undefined ? {} : { ratio: reach.lookalikeRatio }),
              }),
            }
          : {}),
      }),
    ).pipe(
      Effect.flatMap(decoded(Made)),
      Effect.mapBoth({
        onFailure: writeFailure,
        onSuccess: (made): ManagedAudience => ({
          id: idOf(made.id),
          name: reach.name,
          description: reach.description ?? null,
          subtype: reach.subtype,
          approximateCountLowerBound: 0,
          approximateCountUpperBound: 0,
          customerFileSource: reach.customerFileSource ?? null,
          status: "ready",
          createdAt: null,
          updatedAt: null,
        }),
      }),
    ),

  updateAudience: (reach) =>
    on(
      reach.token,
      updateCustomAudience({
        custom_audience_id: reach.audienceId,
        ...(reach.name === undefined ? {} : { name: reach.name }),
        ...(reach.description === undefined ? {} : { description: reach.description }),
      }),
    ).pipe(
      Effect.flatMap(() =>
        on(
          reach.token,
          getCustomAudience({
            custom_audience_id: reach.audienceId,
            fields: audienceFields,
          }),
        ),
      ),
      Effect.flatMap(decoded(AudienceDetail)),
      Effect.mapBoth({ onFailure: writeFailure, onSuccess: toManagedAudience }),
    ),

  deleteAudience: (reach) =>
    on(reach.token, deleteCustomAudience({ custom_audience_id: reach.audienceId })).pipe(
      Effect.asVoid,
      Effect.mapError(writeFailure),
    ),

  addAudienceUsers: (reach) =>
    on(
      reach.token,
      createCustomAudienceUsers({
        custom_audience_id: reach.audienceId,
        payload: toMetaHashedUsersPayload(reach.users, reach.customerFileSource),
      }),
    ).pipe(
      Effect.flatMap(decoded(UsersMutationReply)),
      Effect.mapBoth({
        onFailure: writeFailure,
        onSuccess: (reply) => ({
          receivedCount: reply.num_received ?? reach.users.length,
          sessionId: reply.session_id === undefined ? null : String(reply.session_id),
        }),
      }),
    ),

  removeAudienceUsers: (reach) =>
    on(
      reach.token,
      deleteCustomAudienceUsers({
        custom_audience_id: reach.audienceId,
        payload: toMetaHashedUsersPayload(reach.users, reach.customerFileSource),
      }),
    ).pipe(
      Effect.flatMap(decoded(UsersMutationReply)),
      Effect.mapBoth({
        onFailure: writeFailure,
        onSuccess: (reply) => ({
          receivedCount: reply.num_received ?? reach.users.length,
          sessionId: reply.session_id === undefined ? null : String(reply.session_id),
        }),
      }),
    ),

  listSavedAudiences: (reach) =>
    on(
      reach.token,
      listAdAccountSavedAudiences({
        ad_account_id: actOf(reach),
        fields: [
          "id",
          "name",
          "description",
          "approximate_count_lower_bound",
          "approximate_count_upper_bound",
          "time_created",
          "time_updated",
        ],
        limit: reach.limit ?? 50,
        ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
      }),
    ).pipe(
      Effect.flatMap(decoded(SavedAudiencePage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => ({
          items: page.data.map((row): ManagedSavedAudience => ({
            id: idOf(row.id),
            name: row.name ?? idOf(row.id),
            description: row.description ?? null,
            approximateCountLowerBound:
              row.approximate_count_lower_bound === undefined
                ? null
                : Math.round(row.approximate_count_lower_bound),
            approximateCountUpperBound:
              row.approximate_count_upper_bound === undefined
                ? null
                : Math.round(row.approximate_count_upper_bound),
            targeting: null,
            createdAt: parseUtc(row.time_created),
            updatedAt: parseUtc(row.time_updated),
          })),
          nextCursor: nextCursor(page.paging),
        }),
      }),
    ),
});
