import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import {
  AdTrackingTagListSchema,
  AdTrackingTagSchema,
  CreateTrackingTagSchema,
  TrackingTagDiagnosticsSchema,
  TrackingTagEventsSchema,
  TrackingTagStatsSchema,
  UpdateTrackingTagSchema,
} from "./AdsSchemasC2.ts";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AdAccountNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdObjectNotFound,
  AdOperationUnsupported,
  AdReconnectNeeded,
  commandHeaders,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { adNetworkWrites } from "./Replay.ts";

const socialAccountIdParam = {
  socialAccountId: Schema.String.annotate({
    description: "The connected social account id associated with the ad account.",
  }),
};

const tagIdParam = {
  tagId: Schema.String.annotate({ description: "The pixel / tracking tag id." }),
};

const adAccountQuery = {
  adAccountId: Schema.String.annotate({
    description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
};

const networkErrors = [
  AdAccountNotFound,
  AdObjectNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdReconnectNeeded,
  AdOperationUnsupported,
] as const;

const docs = OpenApi.annotations({
  description:
    "Tracking pixels and tags on connected ad accounts, including diagnostics, stats, and recent events.",
  externalDocs: docsLink("/peal-api/ads#pixels-and-conversions", "Tracking Tags & Pixels"),
  override: tagLabel("Tracking tags"),
});

/**
 * Pixels / tracking tags and their diagnostics, stats, and events
 * (`/api/v1/social-accounts/:socialAccountId/tracking-tags/*`).
 */
export class TrackingTagsGroup extends HttpApiGroup.make("trackingTags")
  .add(
    HttpApiEndpoint.get("listTrackingTags", "/:socialAccountId/tracking-tags", {
      headers: workspaceHeaders,
      params: socialAccountIdParam,
      query: adAccountQuery,
      success: AdTrackingTagListSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List tracking tags for a social account",
        description:
          "Lists pixels / conversion tracking tags available on the ad account tied to a social account. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createTrackingTag", "/:socialAccountId/tracking-tags", {
      headers: commandHeaders,
      params: socialAccountIdParam,
      payload: CreateTrackingTagSchema,
      success: AdTrackingTagSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a tracking tag",
        description:
          "Creates a new pixel or conversion tracking tag on the connected ad account. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateTrackingTag", "/:socialAccountId/tracking-tags/:tagId", {
      headers: commandHeaders,
      params: { ...socialAccountIdParam, ...tagIdParam },
      payload: UpdateTrackingTagSchema,
      success: AdTrackingTagSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a tracking tag",
        description:
          "Updates a pixel / tracking tag's name or automatic matching settings. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "getTrackingTagDiagnostics",
      "/:socialAccountId/tracking-tags/:tagId/diagnostics",
      {
        headers: workspaceHeaders,
        params: { ...socialAccountIdParam, ...tagIdParam },
        query: adAccountQuery,
        success: TrackingTagDiagnosticsSchema,
        error: [...workspaceErrors, ...networkErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Get tracking tag diagnostics",
        description:
          "Reads health checks and delivery diagnostics for a tracking tag / pixel. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getTrackingTagStats", "/:socialAccountId/tracking-tags/:tagId/stats", {
      headers: workspaceHeaders,
      params: { ...socialAccountIdParam, ...tagIdParam },
      query: adAccountQuery,
      success: TrackingTagStatsSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get tracking tag stats",
        description: "Reads aggregated conversion event counts for a tracking tag. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getTrackingTagEvents", "/:socialAccountId/tracking-tags/:tagId/events", {
      headers: workspaceHeaders,
      params: { ...socialAccountIdParam, ...tagIdParam },
      query: adAccountQuery,
      success: TrackingTagEventsSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get recent events on a tracking tag",
        description:
          "Lists distinct conversion events recently observed on a tracking tag. Needs ads:read.",
      }),
    ),
  )
  .annotateMerge(docs)
  .annotateMerge(adNetworkWrites)
  .prefix("/api/v1/social-accounts") {}
