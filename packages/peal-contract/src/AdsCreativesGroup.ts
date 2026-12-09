import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { AdCalendarDaySchema } from "./AdsGroup.ts";
import {
  AdAnalyticsSchema,
  AdCreativePageSchema,
  AdCreativeSchema,
  AdImagePageSchema,
  AdImageSchema,
  AdPreviewFormatSchema,
  AdPreviewSchema,
  AdsInsightsQueryResultSchema,
  AdsPerformanceSchema,
  AdsReportSchema,
  AdsTimelineSchema,
  AdVideoPageSchema,
  AdVideoSchema,
  CreateAdCreativeSchema,
  CreateAdsReportSchema,
  CreateStagedChangeSchema,
  defaultCreativePageSize,
  GenerateAdPreviewSchema,
  maxCreativePageSize,
  StagedChangeListSchema,
  StagedChangeSchema,
  StagedChangeStatusSchema,
  UpdateAdCreativeSchema,
  UpdateStagedChangeSchema,
  UploadAdImageSchema,
  UploadAdVideoSchema,
} from "./AdsSchemasB2.ts";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdObjectNotFound,
  AdOperationUnsupported,
  AdReconnectNeeded,
  BoostExists,
  CeilingExceeded,
  commandHeaders,
  CurrencyMismatch,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  InvalidCursor,
  InvalidDateRange,
  ManagedAdsLimitReached,
  SpendingOff,
  SpendingUnavailable,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageQuery } from "./Page.ts";
import { notReplayed, adNetworkWrites } from "./Replay.ts";

const adAccountQuery = {
  adAccountId: Schema.String.annotate({
    description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
};

const campaignIdParam = {
  campaignId: Schema.String.annotate({ description: "The campaign id at the ad network." }),
};

const adIdParam = {
  adId: Schema.String.annotate({ description: "The ad id at the ad network." }),
};

const creativeIdParam = {
  creativeId: Schema.String.annotate({ description: "The creative id at the ad network." }),
};

const videoIdParam = {
  videoId: Schema.String.annotate({ description: "The video asset id at the ad network." }),
};

const reportIdParam = {
  reportId: Schema.String.annotate({ description: "The asynchronous report job id." }),
};

const changeIdParam = {
  changeId: Schema.String.annotate({ description: "The staged change id." }),
};

const networkErrors = [
  AdAccountNotFound,
  AdObjectNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdReconnectNeeded,
  AdOperationUnsupported,
] as const;

const spendErrors = [
  ...workspaceErrors,
  ...networkErrors,
  IdempotencyKeyReused,
  SpendingUnavailable,
  AccountUnusable,
  CurrencyMismatch,
  InvalidBoost,
  SpendingOff,
  HeldElsewhere,
  CeilingExceeded,
  BoostExists,
  ManagedAdsLimitReached,
] as const;

const docs = OpenApi.annotations({
  description:
    "Ad creatives, ad media uploads, previews, breakdown insights, async reports, and staged changes.",
  externalDocs: docsLink("/peal-api/ads#api", "Ads Creatives, Insights & Staged Changes"),
  override: tagLabel("Ad creatives"),
});

/**
 * Creatives, ad media library (images/videos), previews, granular breakdown analytics,
 * performance summaries, timelines, live insights, async reports, and staged changes
 * for human-in-the-loop review (`/api/v1/ads/*`).
 */
export class AdsCreativesGroup extends HttpApiGroup.make("adsCreatives")
  .add(
    HttpApiEndpoint.get("getCampaignAnalytics", "/campaigns/:campaignId/analytics", {
      headers: workspaceHeaders,
      params: campaignIdParam,
      query: {
        ...adAccountQuery,
        since: AdCalendarDaySchema,
        until: AdCalendarDaySchema,
        breakdowns: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "Comma-separated breakdown dimensions (`age,gender,country,publisher_platform,device_platform,region`).",
          }),
        ),
        timeIncrement: Schema.optionalKey(Schema.Literals(["1", "all_days", "monthly"])),
      },
      success: AdAnalyticsSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get campaign granular analytics",
        description:
          "Returns campaign performance metrics with optional demographic and placement breakdowns (`age`, `gender`, `country`, `publisher_platform`, `device_platform`, `region`). Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listCreatives", "/creatives", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        ...pageQuery(maxCreativePageSize),
      },
      success: AdCreativePageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List ad creatives",
        description: `Lists creatives on a connected ad account, ${defaultCreativePageSize} a page unless \`limit\` says otherwise. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createCreative", "/creatives", {
      headers: commandHeaders,
      payload: CreateAdCreativeSchema,
      success: AdCreativeSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create an ad creative",
        description:
          "Creates a reusable ad creative on a connected ad account. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getCreative", "/creatives/:creativeId", {
      headers: workspaceHeaders,
      params: creativeIdParam,
      query: adAccountQuery,
      success: AdCreativeSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an ad creative",
        description: "Reads one ad creative's details from its ad network. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("updateCreative", "/creatives/:creativeId", {
      headers: commandHeaders,
      params: creativeIdParam,
      payload: UpdateAdCreativeSchema,
      success: AdCreativeSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update an ad creative",
        description: "Updates mutable fields of an ad creative. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteCreative", "/creatives/:creativeId", {
      headers: commandHeaders,
      params: creativeIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete an ad creative",
        description: "Deletes an ad creative at its ad network. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAdImages", "/images", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        ...pageQuery(maxCreativePageSize),
      },
      success: AdImagePageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List ad images",
        description: "Lists uploaded image assets in the ad account's library. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("uploadAdImage", "/images", {
      headers: commandHeaders,
      payload: UploadAdImageSchema,
      success: AdImageSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Upload an ad image",
        description:
          "Uploads an image asset to the ad account's media library and returns its image hash. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAdVideos", "/videos", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        ...pageQuery(maxCreativePageSize),
      },
      success: AdVideoPageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List ad videos",
        description: "Lists uploaded video assets in the ad account's library. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("uploadAdVideo", "/videos", {
      headers: commandHeaders,
      payload: UploadAdVideoSchema,
      success: AdVideoSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Upload an ad video",
        description:
          "Uploads a video asset from a media URL to the ad account's library. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteAdVideo", "/videos/:videoId", {
      headers: commandHeaders,
      params: videoIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete an ad video",
        description:
          "Deletes a video asset from the ad account's library. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("generateAdPreview", "/preview", {
      headers: commandHeaders,
      payload: GenerateAdPreviewSchema,
      success: AdPreviewSchema,
      error: [...workspaceErrors, ...networkErrors],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Generate an ad preview",
          description:
            "Generates a placement preview for a creative specification before launching an ad. Needs ads:read.",
        }),
      )
      .annotateMerge(
        notReplayed(
          "runsAgain",
          "The ad network's preview address expires, and a preview changes nothing.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("getAdsPerformance", "/performance", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        since: AdCalendarDaySchema,
        until: AdCalendarDaySchema,
        compareSince: Schema.optionalKey(AdCalendarDaySchema),
        compareUntil: Schema.optionalKey(AdCalendarDaySchema),
      },
      success: AdsPerformanceSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get ad account performance summary",
        description:
          "Returns account-wide KPI totals, top campaigns by spend, and optional period comparison. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdsTimeline", "/timeline", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        since: AdCalendarDaySchema,
        until: AdCalendarDaySchema,
        granularity: Schema.optionalKey(Schema.Literals(["day", "week", "month"])),
        objectId: Schema.optionalKey(Schema.String),
      },
      success: AdsTimelineSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get ad performance timeline",
        description:
          "Returns chronological spend, impressions, clicks, results, CTR, CPC, and CPM bucketed by day, week, or month. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("queryAdsInsights", "/insights", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        level: Schema.optionalKey(Schema.Literals(["account", "campaign", "adSet", "ad"])),
        since: AdCalendarDaySchema,
        until: AdCalendarDaySchema,
        breakdowns: Schema.optionalKey(Schema.String),
        timeIncrement: Schema.optionalKey(Schema.Literals(["1", "all_days", "monthly"])),
        limit: Schema.optionalKey(
          Schema.FiniteFromString.check(
            Schema.isInt(),
            Schema.isBetween({ minimum: 1, maximum: 500 }),
          ),
        ),
      },
      success: AdsInsightsQueryResultSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Run a live ads insights query",
        description:
          "Queries the ad network live for granular insights at account, campaign, ad set, or ad level with optional breakdowns. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createAdsReport", "/reports", {
      headers: commandHeaders,
      payload: CreateAdsReportSchema,
      success: AdsReportSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create an asynchronous ads report",
        description:
          "Starts an asynchronous insights report job at the ad network for large date ranges or multi-dimensional breakdowns. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdsReport", "/reports/:reportId", {
      headers: workspaceHeaders,
      params: reportIdParam,
      query: adAccountQuery,
      success: AdsReportSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Poll an asynchronous ads report",
        description:
          "Reads the status and (once completed) rows of an asynchronous ads report job. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listStagedChanges", "/changes", {
      headers: workspaceHeaders,
      query: {
        adAccountId: Schema.optionalKey(Schema.String),
        status: Schema.optionalKey(StagedChangeStatusSchema),
      },
      success: StagedChangeListSchema,
      error: [...workspaceErrors, AdAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List staged ad changes",
        description:
          "Lists proposed ad mutations staged for human-in-the-loop review before committing spend. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createStagedChange", "/changes", {
      headers: commandHeaders,
      payload: CreateStagedChangeSchema,
      success: StagedChangeSchema,
      error: [...workspaceErrors, AdAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Stage an ad change for review",
        description:
          "Stages a proposed ad creation or mutation for human review without committing spend or calling the ad network. Needs ads:read or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getStagedChange", "/changes/:changeId", {
      headers: workspaceHeaders,
      params: changeIdParam,
      success: StagedChangeSchema,
      error: [...workspaceErrors, AdObjectNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a staged ad change",
        description:
          "Reads one staged ad change awaiting review or already confirmed. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateStagedChange", "/changes/:changeId", {
      headers: commandHeaders,
      params: changeIdParam,
      payload: UpdateStagedChangeSchema,
      success: StagedChangeSchema,
      error: [...workspaceErrors, AdObjectNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Edit a staged ad change",
        description:
          "Updates a pending staged change's summary, payload, or spend estimate before confirmation. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteStagedChange", "/changes/:changeId", {
      headers: commandHeaders,
      params: changeIdParam,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AdObjectNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a staged ad change",
        description: "Discards and removes a staged ad change. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("confirmStagedChange", "/changes/:changeId/confirm", {
      headers: commandHeaders,
      params: changeIdParam,
      success: StagedChangeSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Confirm and execute a staged ad change",
        description:
          "Executes a pending staged ad change under full money invariants (atomic ceiling reservation, `managedAds` allowance, serial gate, and innermost-out activation). Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("restageChange", "/changes/:changeId/restage", {
      headers: commandHeaders,
      params: changeIdParam,
      success: StagedChangeSchema,
      error: [...workspaceErrors, AdObjectNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Restage an ad change",
        description:
          "Clones an existing staged change (e.g. failed or confirmed) into a fresh `pending` staged change for re-review. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdPreview", "/:adId/preview", {
      headers: workspaceHeaders,
      params: adIdParam,
      query: {
        ...adAccountQuery,
        format: Schema.optionalKey(AdPreviewFormatSchema),
      },
      success: AdPreviewSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a preview of an existing ad",
        description:
          "Renders a placement preview for an existing ad at its ad network. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdAnalytics", "/:adId/analytics", {
      headers: workspaceHeaders,
      params: adIdParam,
      query: {
        ...adAccountQuery,
        since: AdCalendarDaySchema,
        until: AdCalendarDaySchema,
        breakdowns: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "Comma-separated breakdown dimensions (`age,gender,country,publisher_platform,device_platform,region`).",
          }),
        ),
        timeIncrement: Schema.optionalKey(Schema.Literals(["1", "all_days", "monthly"])),
      },
      success: AdAnalyticsSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get ad granular analytics",
        description:
          "Returns ad-level performance metrics with optional demographic and placement breakdowns (`age`, `gender`, `country`, `publisher_platform`, `device_platform`, `region`). Needs ads:read.",
      }),
    ),
  )
  .annotateMerge(docs)
  .annotateMerge(adNetworkWrites)
  .prefix("/api/v1/ads") {}
