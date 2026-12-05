import * as Schema from "effect/Schema";
import {
  ConditionOperator,
  EventTriggerName,
  NotifyChannel,
  ScheduleInterval,
} from "./RuleSpec.ts";

/** One trigger entry in the automations catalog. */
export const CatalogTrigger = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["event", "schedule"]),
  description: Schema.String,
  facts: Schema.Array(Schema.String),
});
export type CatalogTrigger = typeof CatalogTrigger.Type;

/** One condition operator entry in the automations catalog. */
export const CatalogOperator = Schema.Struct({
  id: ConditionOperator,
  description: Schema.String,
  takesValue: Schema.Boolean,
  valueTypes: Schema.Array(Schema.Literals(["string", "number", "boolean", "array"])),
});
export type CatalogOperator = typeof CatalogOperator.Type;

/** One fact entry in the automations catalog. */
export const CatalogFact = Schema.Struct({
  path: Schema.String,
  valueType: Schema.Literals(["string", "number", "boolean", "array", "datetime"]),
  description: Schema.String,
  triggers: Schema.Array(Schema.String),
});
export type CatalogFact = typeof CatalogFact.Type;

/** One step definition in the automations catalog. */
export const CatalogStep = Schema.Struct({
  type: Schema.String,
  description: Schema.String,
  mutatesExternal: Schema.Boolean,
  requiredFields: Schema.Array(Schema.String),
  optionalFields: Schema.Array(Schema.String),
});
export type CatalogStep = typeof CatalogStep.Type;

/** Full catalog returned by `GET /api/v1/automations/catalog`. */
export const AutomationCatalog = Schema.Struct({
  triggers: Schema.Array(CatalogTrigger),
  scheduleIntervals: Schema.Array(ScheduleInterval),
  notifyChannels: Schema.Array(NotifyChannel),
  operators: Schema.Array(CatalogOperator),
  facts: Schema.Array(CatalogFact),
  steps: Schema.Array(CatalogStep),
});
export type AutomationCatalog = typeof AutomationCatalog.Type;

/** Authoritative catalog of Peal's automations engine capabilities. */
export const automationCatalog: AutomationCatalog = {
  triggers: [
    {
      id: "post.failed",
      kind: "event",
      description: "Fires when a scheduled or published post fails on a social account.",
      facts: ["post.id", "post.platform", "post.socialAccountId", "post.reason", "post.round"],
    },
    {
      id: "post.published",
      kind: "event",
      description: "Fires when a post goes live on a social account.",
      facts: ["post.id", "post.platform", "post.socialAccountId", "post.permalink", "post.round"],
    },
    {
      id: "social_account.reconnect_needed",
      kind: "event",
      description: "Fires when a connected social account requires re-authentication.",
      facts: ["social_account.id", "social_account.platform"],
    },
    {
      id: "comment.received",
      kind: "event",
      description: "Fires when a new comment is received on a tracked post or thread.",
      facts: ["comment.id", "comment.threadId", "comment.postId", "comment.socialAccountId"],
    },
    {
      id: "message.received",
      kind: "event",
      description: "Fires when an inbound direct message is received (never for automated sends).",
      facts: ["message.id", "message.conversationId", "message.socialAccountId"],
    },
    {
      id: "review.received",
      kind: "event",
      description: "Fires when a new review arrives on a connected location account.",
      facts: ["review.id", "review.threadId", "review.socialAccountId"],
    },
    {
      id: "boost.budget_reached",
      kind: "event",
      description: "Fires when a boosted post reaches its configured budget.",
      facts: ["boost.id", "boost.postId", "boost.adAccountId", "boost.committed", "boost.currency"],
    },
    {
      id: "schedule.post",
      kind: "schedule",
      description:
        "Runs on a fixed interval over posts published within a rolling window and evaluates performance metrics.",
      facts: [
        "post.id",
        "post.platform",
        "post.socialAccountId",
        "metrics.likes",
        "metrics.comments",
        "metrics.shares",
        "metrics.impressions",
        "metrics.reach",
        "metrics.engagementRate",
      ],
    },
  ],
  scheduleIntervals: [...ScheduleInterval.literals],
  notifyChannels: [...NotifyChannel.literals],
  operators: [
    {
      id: "eq",
      description: "Equals the target value.",
      takesValue: true,
      valueTypes: ["string", "number", "boolean"],
    },
    {
      id: "neq",
      description: "Does not equal the target value.",
      takesValue: true,
      valueTypes: ["string", "number", "boolean"],
    },
    {
      id: "gt",
      description: "Greater than a numeric threshold.",
      takesValue: true,
      valueTypes: ["number"],
    },
    {
      id: "gte",
      description: "Greater than or equal to a numeric threshold.",
      takesValue: true,
      valueTypes: ["number"],
    },
    {
      id: "lt",
      description: "Less than a numeric threshold.",
      takesValue: true,
      valueTypes: ["number"],
    },
    {
      id: "lte",
      description: "Less than or equal to a numeric threshold.",
      takesValue: true,
      valueTypes: ["number"],
    },
    {
      id: "in",
      description: "Value is contained in the target list.",
      takesValue: true,
      valueTypes: ["array"],
    },
    {
      id: "not_in",
      description: "Value is not contained in the target list.",
      takesValue: true,
      valueTypes: ["array"],
    },
    {
      id: "contains",
      description: "Case-insensitive substring or array membership check.",
      takesValue: true,
      valueTypes: ["string"],
    },
    {
      id: "not_contains",
      description: "Negated case-insensitive substring check.",
      takesValue: true,
      valueTypes: ["string"],
    },
    {
      id: "starts_with",
      description: "Case-insensitive prefix match.",
      takesValue: true,
      valueTypes: ["string"],
    },
    {
      id: "matches",
      description: "Bounded regular expression match (max 128 chars).",
      takesValue: true,
      valueTypes: ["string"],
    },
    {
      id: "exists",
      description: "Fact path resolves to a non-null value.",
      takesValue: false,
      valueTypes: [],
    },
    {
      id: "not_exists",
      description: "Fact path is missing or null.",
      takesValue: false,
      valueTypes: [],
    },
    {
      id: "has_tag",
      description: "Target array includes the tag value.",
      takesValue: true,
      valueTypes: ["string"],
    },
    {
      id: "not_has_tag",
      description: "Target array does not include the tag value.",
      takesValue: true,
      valueTypes: ["string"],
    },
  ],
  facts: [
    {
      path: "post.id",
      valueType: "string",
      description: "Peal post identifier.",
      triggers: ["post.failed", "post.published", "schedule.post"],
    },
    {
      path: "post.platform",
      valueType: "string",
      description: "Social platform name.",
      triggers: ["post.failed", "post.published", "schedule.post"],
    },
    {
      path: "post.socialAccountId",
      valueType: "string",
      description: "Connected social account identifier.",
      triggers: ["post.failed", "post.published", "schedule.post"],
    },
    {
      path: "post.reason",
      valueType: "string",
      description: "Failure reason code for a failed post.",
      triggers: ["post.failed"],
    },
    {
      path: "post.permalink",
      valueType: "string",
      description: "Published post URL when available.",
      triggers: ["post.published"],
    },
    {
      path: "post.round",
      valueType: "number",
      description: "Publishing attempt round number.",
      triggers: ["post.failed", "post.published"],
    },
    {
      path: "social_account.id",
      valueType: "string",
      description: "Social account identifier.",
      triggers: ["social_account.reconnect_needed"],
    },
    {
      path: "social_account.platform",
      valueType: "string",
      description: "Platform of the social account.",
      triggers: ["social_account.reconnect_needed"],
    },
    {
      path: "comment.id",
      valueType: "string",
      description: "Comment identifier.",
      triggers: ["comment.received"],
    },
    {
      path: "comment.threadId",
      valueType: "string",
      description: "Inbox thread identifier.",
      triggers: ["comment.received"],
    },
    {
      path: "comment.postId",
      valueType: "string",
      description: "Post identifier if tracked by Peal.",
      triggers: ["comment.received"],
    },
    {
      path: "comment.socialAccountId",
      valueType: "string",
      description: "Social account identifier.",
      triggers: ["comment.received"],
    },
    {
      path: "message.id",
      valueType: "string",
      description: "Direct message identifier.",
      triggers: ["message.received"],
    },
    {
      path: "message.conversationId",
      valueType: "string",
      description: "Conversation identifier.",
      triggers: ["message.received"],
    },
    {
      path: "message.socialAccountId",
      valueType: "string",
      description: "Social account identifier.",
      triggers: ["message.received"],
    },
    {
      path: "review.id",
      valueType: "string",
      description: "Review identifier.",
      triggers: ["review.received"],
    },
    {
      path: "review.threadId",
      valueType: "string",
      description: "Review thread identifier.",
      triggers: ["review.received"],
    },
    {
      path: "review.socialAccountId",
      valueType: "string",
      description: "Social account identifier.",
      triggers: ["review.received"],
    },
    {
      path: "boost.id",
      valueType: "string",
      description: "Boost identifier.",
      triggers: ["boost.budget_reached"],
    },
    {
      path: "boost.postId",
      valueType: "string",
      description: "Boosted post identifier.",
      triggers: ["boost.budget_reached"],
    },
    {
      path: "boost.adAccountId",
      valueType: "string",
      description: "Ad account identifier.",
      triggers: ["boost.budget_reached"],
    },
    {
      path: "boost.committed",
      valueType: "number",
      description: "Committed spend in minor units.",
      triggers: ["boost.budget_reached"],
    },
    {
      path: "boost.currency",
      valueType: "string",
      description: "ISO 4217 currency code.",
      triggers: ["boost.budget_reached"],
    },
    {
      path: "metrics.likes",
      valueType: "number",
      description: "Post likes count.",
      triggers: ["schedule.post"],
    },
    {
      path: "metrics.comments",
      valueType: "number",
      description: "Post comments count.",
      triggers: ["schedule.post"],
    },
    {
      path: "metrics.shares",
      valueType: "number",
      description: "Post shares count.",
      triggers: ["schedule.post"],
    },
    {
      path: "metrics.impressions",
      valueType: "number",
      description: "Post impressions count.",
      triggers: ["schedule.post"],
    },
    {
      path: "metrics.reach",
      valueType: "number",
      description: "Post unique reach count.",
      triggers: ["schedule.post"],
    },
    {
      path: "metrics.engagementRate",
      valueType: "number",
      description: "Post engagement rate percentage (0-100).",
      triggers: ["schedule.post"],
    },
  ],
  steps: [
    {
      type: "notify.send",
      description: "Send a notification to Slack, email, or a webhook endpoint.",
      mutatesExternal: true,
      requiredFields: ["channel", "target", "message"],
      optionalFields: ["title"],
    },
    {
      type: "webhook.call",
      description:
        "Send an HTTP POST or PUT request to a public HTTPS URL via Peal's SSRF-guarded client.",
      mutatesExternal: true,
      requiredFields: ["url"],
      optionalFields: ["method", "headers", "body"],
    },
    {
      type: "ads.boost_post",
      description:
        "Boost the matching published post through Peal's ads ceiling, respecting workspace and per-ad-account kill switches.",
      mutatesExternal: true,
      requiredFields: ["adAccountId", "budgetAmount", "budgetKind", "currency", "durationDays"],
      optionalFields: [],
    },
    {
      type: "enroll_sequence",
      description:
        "Enroll the matching contact into an active timed drip sequence (idempotent per active contact).",
      mutatesExternal: false,
      requiredFields: ["sequenceId"],
      optionalFields: ["contactIdPath"],
    },
    {
      type: "approval.request",
      description:
        "Pause the automation run and wait for human approval (`automations:approve`) before continuing remaining steps, with automatic expiration.",
      mutatesExternal: false,
      requiredFields: ["title"],
      optionalFields: ["summary", "expiresIn"],
    },
  ],
};

/** Guaranteed list of supported event trigger names. */
export const supportedEventTriggers: ReadonlyArray<EventTriggerName> = EventTriggerName.literals;
