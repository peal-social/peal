import * as Schema from "effect/Schema";
import {
  AdBidStrategySchema,
  AdBudgetInputSchema,
  AdCreativeSpecSchema,
  AdTargetingSpecSchema,
} from "./AdsSchemas.ts";
import { pageOf } from "./Page.ts";

export const maxLeadPageSize = 200;
export const defaultLeadPageSize = 50;

// --- Lead Forms & Leads ----------------------------------------------------

export const AdLeadFormQuestionSchema = Schema.Struct({
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  type: Schema.Literals([
    "EMAIL",
    "FULL_NAME",
    "FIRST_NAME",
    "LAST_NAME",
    "PHONE",
    "CITY",
    "COUNTRY",
    "COMPANY_NAME",
    "JOB_TITLE",
    "CUSTOM",
  ]),
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(255))),
  options: Schema.String.pipe(Schema.Array, Schema.optionalKey),
}).annotate({
  identifier: "AdLeadFormQuestion",
  description: "One field or question on a lead generation form.",
});
export type AdLeadFormQuestion = typeof AdLeadFormQuestionSchema.Type;

export const AdLeadFormSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  pageId: Schema.NullOr(Schema.String),
  name: Schema.String,
  status: Schema.NullOr(Schema.String),
  locale: Schema.NullOr(Schema.String),
  privacyPolicyUrl: Schema.NullOr(Schema.String),
  leadsCount: Schema.NullOr(Schema.Int),
  questions: Schema.Array(AdLeadFormQuestionSchema),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdLeadForm",
  description: "A native lead generation form (Meta or LinkedIn).",
});
export type AdLeadForm = typeof AdLeadFormSchema.Type;

export const AdLeadFormPageSchema = pageOf(AdLeadFormSchema, "AdLeadFormPage");

export const CreateAdLeadFormSchema = Schema.Struct({
  adAccountId: Schema.String,
  pageId: Schema.String.check(Schema.isMinLength(1)),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  locale: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
  privacyPolicyUrl: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
  followUpActionUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  questions: Schema.Array(AdLeadFormQuestionSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(30),
  ),
}).annotate({
  identifier: "CreateAdLeadForm",
  description: "Create a native lead generation form on a page or organization.",
});
export type CreateAdLeadForm = typeof CreateAdLeadFormSchema.Type;

export const AdLeadFieldSchema = Schema.Struct({
  name: Schema.String,
  values: Schema.Array(Schema.String),
}).annotate({
  identifier: "AdLeadField",
  description: "One submitted question answer on a lead.",
});
export type AdLeadField = typeof AdLeadFieldSchema.Type;

export const AdLeadStatusSchema = Schema.Literals([
  "new",
  "contacted",
  "qualified",
  "converted",
  "disqualified",
  "archived",
]).annotate({
  identifier: "AdLeadStatus",
  description: "Workspace CRM workflow status for a lead.",
});
export type AdLeadStatus = typeof AdLeadStatusSchema.Type;

export const AdLeadSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  formId: Schema.String,
  adId: Schema.NullOr(Schema.String),
  campaignId: Schema.NullOr(Schema.String),
  isTest: Schema.Boolean,
  status: AdLeadStatusSchema,
  notes: Schema.NullOr(Schema.String),
  fields: Schema.Array(AdLeadFieldSchema),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdLead",
  description:
    "A lead fetched from an ad network with workspace CRM status metadata (lead answers are never persisted in Peal event history).",
});
export type AdLead = typeof AdLeadSchema.Type;

export const AdLeadPageSchema = pageOf(AdLeadSchema, "AdLeadPage");

export const CreateTestLeadSchema = Schema.Struct({
  adAccountId: Schema.String,
  fields: AdLeadFieldSchema.pipe(Schema.Array, Schema.optionalKey),
}).annotate({
  identifier: "CreateTestLead",
  description: "Create a synthetic test lead on a lead generation form.",
});
export type CreateTestLead = typeof CreateTestLeadSchema.Type;

export const UpdateAdLeadSchema = Schema.Struct({
  adAccountId: Schema.String,
  formId: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(AdLeadStatusSchema),
  notes: Schema.String.check(Schema.isMaxLength(2000)).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({
  identifier: "UpdateAdLead",
  description: "Update workspace CRM status or notes for a lead.",
});
export type UpdateAdLead = typeof UpdateAdLeadSchema.Type;

// --- Messaging & Call Ads --------------------------------------------------

export const AdMessagingChannelSchema = Schema.Literals([
  "whatsapp",
  "messenger",
  "instagramDirect",
]).annotate({
  identifier: "AdMessagingChannel",
  description: "Messaging destination channel (`whatsapp`, `messenger`, or `instagramDirect`).",
});
export type AdMessagingChannel = typeof AdMessagingChannelSchema.Type;

export const CreateMessagingAdSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  channel: AdMessagingChannelSchema,
  pageId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  whatsappPhoneNumber: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  welcomeMessage: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  budget: AdBudgetInputSchema,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  startsAt: Schema.DateTimeUtc.pipe(Schema.NullOr, Schema.optionalKey),
  endsAt: Schema.DateTimeUtc,
  targeting: AdTargetingSpecSchema,
  creative: AdCreativeSpecSchema,
  bidStrategy: Schema.optionalKey(AdBidStrategySchema),
  bidAmount: Schema.optionalKey(Schema.Int),
  specialAdCategory: Schema.optionalKey(Schema.String),
  beneficiary: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  payer: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  commitmentId: Schema.optionalKey(Schema.String),
  activate: Schema.optionalKey(Schema.Boolean),
  validateOnly: Schema.optionalKey(Schema.Boolean),
}).annotate({
  identifier: "CreateMessagingAd",
  description:
    "Create a Click-to-WhatsApp, Click-to-Messenger, or Click-to-Instagram-Direct messaging ad atomically under the account's spending ceiling (created PAUSED by default).",
});
export type CreateMessagingAd = typeof CreateMessagingAdSchema.Type;

export const CreateCallAdSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  phoneNumber: Schema.String.check(Schema.isMinLength(5), Schema.isMaxLength(64)),
  countryCode: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u))),
  pageId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  budget: AdBudgetInputSchema,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  startsAt: Schema.DateTimeUtc.pipe(Schema.NullOr, Schema.optionalKey),
  endsAt: Schema.DateTimeUtc,
  targeting: AdTargetingSpecSchema,
  creative: AdCreativeSpecSchema,
  bidStrategy: Schema.optionalKey(AdBidStrategySchema),
  bidAmount: Schema.optionalKey(Schema.Int),
  specialAdCategory: Schema.optionalKey(Schema.String),
  beneficiary: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  payer: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  commitmentId: Schema.optionalKey(Schema.String),
  activate: Schema.optionalKey(Schema.Boolean),
  validateOnly: Schema.optionalKey(Schema.Boolean),
}).annotate({
  identifier: "CreateCallAd",
  description:
    "Create a Click-to-Call ad atomically under the account's spending ceiling (created PAUSED by default).",
});
export type CreateCallAd = typeof CreateCallAdSchema.Type;

// --- Pixels / Tracking Tags & Conversions API ------------------------------

export const AdTrackingTagSchema = Schema.Struct({
  id: Schema.String,
  adAccountId: Schema.String,
  name: Schema.String,
  platform: Schema.String,
  status: Schema.NullOr(Schema.String),
  snippet: Schema.NullOr(Schema.String),
  automaticMatchingEnabled: Schema.NullOr(Schema.Boolean),
  lastFiredAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({
  identifier: "AdTrackingTag",
  description: "A pixel, conversion tag, or UET tag belonging to a connected ad account.",
});
export type AdTrackingTag = typeof AdTrackingTagSchema.Type;

export const AdTrackingTagListSchema = Schema.Struct({
  items: Schema.Array(AdTrackingTagSchema),
}).annotate({
  identifier: "AdTrackingTagList",
  description: "Tracking tags associated with an ad or social account.",
});

export const AdAssignedTrackingTagsSchema = Schema.Struct({
  adId: Schema.String,
  adAccountId: Schema.String,
  tagIds: Schema.Array(Schema.String),
}).annotate({
  identifier: "AdAssignedTrackingTags",
  description: "Tracking tag ids attached to an ad for conversion attribution.",
});

export const UpdateAdTrackingTagsSchema = Schema.Struct({
  adAccountId: Schema.String,
  tagIds: Schema.Array(Schema.String.check(Schema.isMinLength(1))),
}).annotate({
  identifier: "UpdateAdTrackingTags",
  description: "Attach or replace tracking tags assigned to an ad.",
});

export const CreateTrackingTagSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
}).annotate({
  identifier: "CreateTrackingTag",
  description: "Create a pixel or conversion tracking tag on the connected ad account.",
});

export const UpdateTrackingTagSchema = Schema.Struct({
  adAccountId: Schema.String,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255))),
  automaticMatchingEnabled: Schema.optionalKey(Schema.Boolean),
}).annotate({
  identifier: "UpdateTrackingTag",
  description: "Update a tracking tag's name or automatic matching settings.",
});

export const TrackingTagDiagnosticSchema = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  result: Schema.String,
  description: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "TrackingTagDiagnostic",
  description: "One diagnostic health check on a tracking tag / pixel.",
});

export const TrackingTagDiagnosticsSchema = Schema.Struct({
  tagId: Schema.String,
  adAccountId: Schema.String,
  checks: Schema.Array(TrackingTagDiagnosticSchema),
}).annotate({
  identifier: "TrackingTagDiagnostics",
  description: "Diagnostic checks for a tracking tag.",
});

export const TrackingTagStatSchema = Schema.Struct({
  event: Schema.String,
  count: Schema.Int,
  period: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "TrackingTagStat",
  description: "Aggregated event count for a tracking tag.",
});

export const TrackingTagStatsSchema = Schema.Struct({
  tagId: Schema.String,
  adAccountId: Schema.String,
  stats: Schema.Array(TrackingTagStatSchema),
}).annotate({
  identifier: "TrackingTagStats",
  description: "Aggregated stats for a tracking tag.",
});

export const TrackingTagEventsSchema = Schema.Struct({
  tagId: Schema.String,
  adAccountId: Schema.String,
  events: Schema.Array(
    Schema.Struct({
      eventName: Schema.String,
      count: Schema.Int,
      lastSeenAt: Schema.NullOr(Schema.DateTimeUtc),
    }),
  ),
}).annotate({
  identifier: "TrackingTagEvents",
  description: "Distinct conversion event types recently observed on a tracking tag.",
});

export const ConversionUserDataSchema = Schema.Struct({
  email: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(320))),
  phone: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))),
  firstName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  lastName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  city: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  state: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  country: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  postalCode: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  externalId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  clientIpAddress: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  clientUserAgent: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  clickId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  browserId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
}).annotate({
  identifier: "ConversionUserData",
  description:
    "Customer matching parameters for server-side Conversions API. PII fields are normalized and SHA-256 hashed server-side before leaving Peal and never stored.",
});
export type ConversionUserData = typeof ConversionUserDataSchema.Type;

export const ConversionEventInputSchema = Schema.Struct({
  eventId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  eventName: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  eventTime: Schema.DateTimeUtc,
  actionSource: Schema.optionalKey(
    Schema.Literals(["website", "app", "email", "phoneCall", "chat", "physicalStore", "other"]),
  ),
  eventSourceUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  value: Schema.optionalKey(Schema.Number),
  currency: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
  orderId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  userData: ConversionUserDataSchema,
  customData: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({
  identifier: "ConversionEventInput",
  description: "One deduplicated server-side conversion event.",
});
export type ConversionEventInput = typeof ConversionEventInputSchema.Type;

export const SendConversionEventsSchema = Schema.Struct({
  adAccountId: Schema.String,
  tagId: Schema.String.check(Schema.isMinLength(1)),
  testEventCode: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  events: Schema.Array(ConversionEventInputSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(1000),
  ),
}).annotate({
  identifier: "SendConversionEvents",
  description:
    "Forward deduplicated server-side conversion events to the connected ad network (Meta CAPI, Google, LinkedIn, TikTok, etc.).",
});
export type SendConversionEvents = typeof SendConversionEventsSchema.Type;

export const SendConversionEventsResultSchema = Schema.Struct({
  adAccountId: Schema.String,
  tagId: Schema.String,
  forwardedCount: Schema.Int,
  deduplicatedCount: Schema.Int,
  hashedServerSide: Schema.Literal(true),
  testMode: Schema.Boolean,
  eventMatchQualityScore: Schema.Number,
  eventMatchQualityHints: Schema.Array(Schema.String),
}).annotate({
  identifier: "SendConversionEventsResult",
  description:
    "Outcome of forwarding server-side conversion events, including deduplication counts and Event Match Quality feedback.",
});
export type SendConversionEventsResult = typeof SendConversionEventsResultSchema.Type;
