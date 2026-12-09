import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import {
  AdAudienceCompaniesResultSchema,
  AdAudiencePageSchema,
  AdAudienceSchema,
  AdAudienceUsersResultSchema,
  AdBidPricingSchema,
  AdReachEstimateSchema,
  AdSavedAudiencePageSchema,
  AdTargetingOptionTypeSchema,
  AdTargetingSearchResultSchema,
  CreateAdAudienceSchema,
  defaultAudiencePageSize,
  EstimateAdBidPricingSchema,
  EstimateAdReachSchema,
  maxAudiencePageSize,
  ModifyAdAudienceUsersSchema,
  UpdateAdAudienceSchema,
  UploadAdAudienceCompaniesSchema,
} from "./AdsSchemasC1.ts";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AdAccountNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdObjectNotFound,
  AdOperationUnsupported,
  AdReconnectNeeded,
  commandHeaders,
  InvalidCursor,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageQuery } from "./Page.ts";
import { adNetworkWrites } from "./Replay.ts";

const adAccountQuery = {
  adAccountId: Schema.String.annotate({
    description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
};

const audienceIdParam = {
  audienceId: Schema.String.annotate({ description: "The custom audience id at the ad network." }),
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
    "Targeting discovery (interests, locations, reach estimates, bid pricing) and custom or lookalike audiences.",
  externalDocs: docsLink("/peal-api/ads#targeting-and-audiences", "Ads Targeting & Audiences"),
  override: tagLabel("Ad targeting"),
});

/**
 * Targeting discovery (interests, search, browse, reach estimate, bid pricing) and
 * custom & saved audiences (`/api/v1/ads/*`). Customer-list PII is normalized and
 * SHA-256 hashed server-side before leaving Peal and never persisted.
 */
export class AdsTargetingGroup extends HttpApiGroup.make("adsTargeting")
  .add(
    HttpApiEndpoint.get("searchInterests", "/interests", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        q: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
        limit: Schema.optionalKey(
          Schema.FiniteFromString.check(
            Schema.isInt(),
            Schema.isBetween({ minimum: 1, maximum: 100 }),
          ),
        ),
      },
      success: AdTargetingSearchResultSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Search targeting interests",
        description:
          "Searches available interest targeting options for a connected ad account. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("searchTargeting", "/targeting/search", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        q: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
        type: Schema.optionalKey(AdTargetingOptionTypeSchema),
        limit: Schema.optionalKey(
          Schema.FiniteFromString.check(
            Schema.isInt(),
            Schema.isBetween({ minimum: 1, maximum: 100 }),
          ),
        ),
      },
      success: AdTargetingSearchResultSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Search targeting options",
        description:
          "Searches interests, behaviors, demographics, employers, job titles, locations, or keywords on a connected ad account. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("browseTargeting", "/targeting/browse", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        type: Schema.optionalKey(AdTargetingOptionTypeSchema),
        limit: Schema.optionalKey(
          Schema.FiniteFromString.check(
            Schema.isInt(),
            Schema.isBetween({ minimum: 1, maximum: 200 }),
          ),
        ),
      },
      success: AdTargetingSearchResultSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Browse targeting taxonomy",
        description:
          "Browses the ad network's hierarchical targeting categories for a connected ad account. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("estimateReach", "/targeting/reach-estimate", {
      headers: commandHeaders,
      payload: EstimateAdReachSchema,
      success: AdReachEstimateSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Estimate audience reach",
        description:
          "Estimates the reachable audience size for a targeting specification before spending. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("estimateBidPricing", "/targeting/bid-pricing", {
      headers: commandHeaders,
      payload: EstimateAdBidPricingSchema,
      success: AdBidPricingSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Estimate suggested bid pricing",
        description:
          "Estimates suggested bid ranges (in integer minor units) and daily reach bounds for a targeting spec and optimization goal. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAudiences", "/audiences", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        ...pageQuery(maxAudiencePageSize),
      },
      success: AdAudiencePageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List custom audiences",
        description: `Lists custom and lookalike audiences on a connected ad account, ${defaultAudiencePageSize} a page unless \`limit\` says otherwise. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createAudience", "/audiences", {
      headers: commandHeaders,
      payload: CreateAdAudienceSchema,
      success: AdAudienceSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a custom audience",
        description:
          "Creates a custom or lookalike audience. Customer-list audiences require explicit `customerFileSource` and `consentConfirmed: true`. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAudience", "/audiences/:audienceId", {
      headers: workspaceHeaders,
      params: audienceIdParam,
      query: adAccountQuery,
      success: AdAudienceSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a custom audience",
        description: "Reads one custom audience from its ad network. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("updateAudience", "/audiences/:audienceId", {
      headers: commandHeaders,
      params: audienceIdParam,
      payload: UpdateAdAudienceSchema,
      success: AdAudienceSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a custom audience",
        description:
          "Updates a custom audience's name or description. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteAudience", "/audiences/:audienceId", {
      headers: commandHeaders,
      params: audienceIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a custom audience",
        description: "Deletes a custom audience at its ad network. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("addAudienceUsers", "/audiences/:audienceId/users", {
      headers: commandHeaders,
      params: audienceIdParam,
      payload: ModifyAdAudienceUsersSchema,
      success: AdAudienceUsersResultSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Add users to a custom audience",
        description:
          "Normalizes and SHA-256 hashes user identifiers server-side before forwarding to the ad network. Raw PII is never stored or logged. Requires `consentConfirmed: true` and `customerFileSource`. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("removeAudienceUsers", "/audiences/:audienceId/users", {
      headers: commandHeaders,
      params: audienceIdParam,
      payload: ModifyAdAudienceUsersSchema,
      success: AdAudienceUsersResultSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Remove users from a custom audience",
        description:
          "Normalizes and SHA-256 hashes user identifiers server-side and removes matching members from the custom audience. Raw PII is never stored or logged. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("addAudienceCompanies", "/audiences/:audienceId/companies", {
      headers: commandHeaders,
      params: audienceIdParam,
      payload: UploadAdAudienceCompaniesSchema,
      success: AdAudienceCompaniesResultSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Upload companies to a matched company audience",
        description:
          "Uploads B2B company identifiers (name, domain, LinkedIn org URN, stock symbol, country) into a matched company audience. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listSavedAudiences", "/saved-audiences", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        ...pageQuery(maxAudiencePageSize),
      },
      success: AdSavedAudiencePageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List saved audiences",
        description:
          "Lists reusable saved targeting audiences on a connected ad account. Needs ads:read.",
      }),
    ),
  )
  .annotateMerge(docs)
  .annotateMerge(adNetworkWrites)
  .prefix("/api/v1/ads") {}
