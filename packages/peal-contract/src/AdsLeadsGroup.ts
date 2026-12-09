import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { StandaloneAdResultSchema } from "./AdsSchemas.ts";
import {
  AdAssignedTrackingTagsSchema,
  AdLeadFormPageSchema,
  AdLeadFormSchema,
  AdLeadPageSchema,
  AdLeadSchema,
  CreateAdLeadFormSchema,
  CreateCallAdSchema,
  CreateMessagingAdSchema,
  CreateTestLeadSchema,
  defaultLeadPageSize,
  maxLeadPageSize,
  UpdateAdLeadSchema,
  UpdateAdTrackingTagsSchema,
} from "./AdsSchemasC2.ts";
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
  ManagedAdsLimitReached,
  SpendingOff,
  SpendingUnavailable,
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

const formIdParam = {
  formId: Schema.String.annotate({ description: "The lead generation form id." }),
};

const leadIdParam = {
  leadId: Schema.String.annotate({ description: "The lead id." }),
};

const adIdParam = {
  adId: Schema.String.annotate({ description: "The ad id at the ad network." }),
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
    "Lead generation forms, captured leads, click-to-message and click-to-call ads, and product catalogues.",
  externalDocs: docsLink("/peal-api/ads#targeting-and-audiences", "Ads Leads, Messaging & Calls"),
  override: tagLabel("Ad leads"),
});

/**
 * Lead generation forms & leads, Click-to-Message / Click-to-Call ads,
 * and ad-level tracking tag assignments (`/api/v1/ads/*`).
 */
export class AdsLeadsGroup extends HttpApiGroup.make("adsLeads")
  .add(
    HttpApiEndpoint.get("listLeadForms", "/lead-forms", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        pageId: Schema.optionalKey(Schema.String),
        ...pageQuery(maxLeadPageSize),
      },
      success: AdLeadFormPageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List lead generation forms",
        description: `Lists native lead forms on a connected ad account or page, ${defaultLeadPageSize} a page unless \`limit\` says otherwise. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createLeadForm", "/lead-forms", {
      headers: commandHeaders,
      payload: CreateAdLeadFormSchema,
      success: AdLeadFormSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a lead generation form",
        description:
          "Creates a native lead generation form on a page or organization. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getLeadForm", "/lead-forms/:formId", {
      headers: workspaceHeaders,
      params: formIdParam,
      query: adAccountQuery,
      success: AdLeadFormSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a lead generation form",
        description: "Reads one lead generation form from its ad network. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteLeadForm", "/lead-forms/:formId", {
      headers: commandHeaders,
      params: formIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete or archive a lead generation form",
        description:
          "Archives or deletes a lead generation form at its ad network. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listFormLeads", "/lead-forms/:formId/leads", {
      headers: workspaceHeaders,
      params: formIdParam,
      query: {
        ...adAccountQuery,
        ...pageQuery(maxLeadPageSize),
      },
      success: AdLeadPageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List leads for a form",
        description:
          "Reads submitted leads for one lead generation form live from the ad network, overlaid with workspace CRM status metadata. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createTestLead", "/lead-forms/:formId/test-leads", {
      headers: commandHeaders,
      params: formIdParam,
      payload: CreateTestLeadSchema,
      success: AdLeadSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a synthetic test lead",
        description:
          "Creates a test lead on a lead generation form and emits a PII-free `lead.received` webhook event. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteTestLead", "/lead-forms/:formId/test-leads/:leadId", {
      headers: commandHeaders,
      params: { ...formIdParam, ...leadIdParam },
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a test lead",
        description: "Deletes a test lead from its ad network. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listLeads", "/leads", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        formId: Schema.optionalKey(Schema.String),
        adId: Schema.optionalKey(Schema.String),
        ...pageQuery(maxLeadPageSize),
      },
      success: AdLeadPageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List leads",
        description:
          "Lists leads across a form or ad on a connected ad account, overlaid with workspace CRM status metadata. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateLead", "/leads/:leadId", {
      headers: commandHeaders,
      params: leadIdParam,
      payload: UpdateAdLeadSchema,
      success: AdLeadSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update lead CRM metadata",
        description:
          "Updates a lead's workspace CRM status or notes without storing lead PII in Peal event history. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteLead", "/leads/:leadId", {
      headers: commandHeaders,
      params: leadIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a lead",
        description:
          "Deletes a lead at the ad network and removes its workspace CRM metadata. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createMessagingAd", "/messaging", {
      headers: commandHeaders,
      payload: CreateMessagingAdSchema,
      success: StandaloneAdResultSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a Click-to-Message ad",
        description:
          "Creates a Click-to-WhatsApp, Click-to-Messenger, or Click-to-Instagram-Direct campaign, ad set, and ad atomically under the account's spending ceiling (created PAUSED by default). Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createCallAd", "/call", {
      headers: commandHeaders,
      payload: CreateCallAdSchema,
      success: StandaloneAdResultSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a Click-to-Call ad",
        description:
          "Creates a Click-to-Call campaign, ad set, and ad atomically under the account's spending ceiling (created PAUSED by default). Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdTrackingTags", "/:adId/tracking-tags", {
      headers: workspaceHeaders,
      params: adIdParam,
      query: adAccountQuery,
      success: AdAssignedTrackingTagsSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get tracking tags assigned to an ad",
        description:
          "Reads the conversion pixels / tracking tag ids assigned to an ad. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateAdTrackingTags", "/:adId/tracking-tags", {
      headers: commandHeaders,
      params: adIdParam,
      payload: UpdateAdTrackingTagsSchema,
      success: AdAssignedTrackingTagsSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Assign tracking tags to an ad",
        description:
          "Sets the conversion pixels / tracking tags attached to an ad. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .annotateMerge(docs)
  .annotateMerge(adNetworkWrites)
  .prefix("/api/v1/ads") {}
