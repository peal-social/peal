import * as DomainAi from "@alchemy.run/domain/Ai";
import type * as AiError from "effect/ai/AiError";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import type * as JsonSchema from "effect/JsonSchema";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

export type ToolTier = "core" | "extended";

export type ToolCategory =
  | "workspace"
  | "social-accounts"
  | "publishing"
  | "media"
  | "analytics"
  | "inbox"
  | "short-links"
  | "ads"
  | "automations"
  | "blogs"
  | "webhooks"
  | "audit-logs"
  | "billing";

export type WorkspaceBinding = "none" | "key" | "input.workspaceId";

/** Per-tool metadata required by Anthropic, OpenAI, Cursor, and MCP 2025-11-25 specifications. */
export interface ToolMeta {
  readonly title: string;
  readonly readOnly: boolean;
  readonly destructive: boolean;
  readonly idempotent: boolean;
  readonly openWorld: boolean;
  readonly tier: ToolTier;
  readonly category: ToolCategory;
  readonly workspaceBinding: WorkspaceBinding;
}

/** Resolved MCP caller identity bound to a workspace by OAuth 2.1 or an API key. */
export interface McpCaller {
  readonly workspaceId: string;
  readonly credential: string;
  readonly permissions: ReadonlyArray<string>;
}

/**
 * Request-scoped authenticated MCP caller, populated by `McpOriginGuard` so workspace-bound tool
 * handlers reuse the already-verified identity without re-running JWT/database checks.
 */
export const CurrentMcpCaller = Context.Reference<Option.Option<McpCaller>>(
  "Peal/Mcp/CurrentCaller",
  { defaultValue: () => Option.none<McpCaller>() },
);

/**
 * Resolves the authenticated caller's bound workspace from the incoming MCP request headers.
 * Provided by `peal-server` using `Authenticator`; defaults to `Option.none()` in standalone unit tests.
 */
export class McpCallerResolver extends Context.Service<
  McpCallerResolver,
  {
    readonly resolve: (headers: Headers.Input) => Effect.Effect<Option.Option<McpCaller>>;
  }
>()("Peal/Mcp/CallerResolver") {}

const coreRead = (
  title: string,
  category: ToolCategory,
  options: { readonly openWorld?: boolean; readonly workspaceBinding?: WorkspaceBinding } = {},
): ToolMeta => ({
  title,
  readOnly: true,
  destructive: false,
  idempotent: true,
  openWorld: options.openWorld ?? false,
  tier: "core",
  category,
  workspaceBinding: options.workspaceBinding ?? "none",
});

const extendedRead = (
  title: string,
  category: ToolCategory,
  options: { readonly openWorld?: boolean; readonly workspaceBinding?: WorkspaceBinding } = {},
): ToolMeta => ({
  title,
  readOnly: true,
  destructive: false,
  idempotent: true,
  openWorld: options.openWorld ?? false,
  tier: "extended",
  category,
  workspaceBinding: options.workspaceBinding ?? "none",
});

const writeMeta = (
  title: string,
  category: ToolCategory,
  tier: ToolTier,
  options: {
    readonly destructive: boolean;
    readonly idempotent: boolean;
    readonly openWorld: boolean;
    readonly workspaceBinding?: WorkspaceBinding;
  },
): ToolMeta => ({
  title,
  readOnly: false,
  destructive: options.destructive,
  idempotent: options.idempotent,
  openWorld: options.openWorld,
  tier,
  category,
  workspaceBinding: options.workspaceBinding ?? "none",
});

export interface ToolMetaCatalog {
  readonly [toolName: string]: ToolMeta;
}

/**
 * Authoritative metadata for every MCP tool registered by `PealMcp`.
 * Core tier stays strictly <= 35 tools so Claude, OpenAI, Cursor, and generic directory scanners
 * pass tool-count, token-frugality, annotation, and policy checks simultaneously.
 */
export const toolMeta: ToolMetaCatalog = {
  // Workspace (1 core)
  workspace_Current_get: coreRead("Get Current Workspace", "workspace"),

  // Social accounts (2 core)
  "social-accounts_Roster_get": coreRead("List Connected Social Accounts", "social-accounts", {
    workspaceBinding: "key",
  }),
  "social-accounts_Details_get": coreRead("Get Social Account Details", "social-accounts"),

  // Publishing (15 core + 19 extended)
  publishing_CreatePost_send: writeMeta("Create Draft Post", "publishing", "core", {
    destructive: false,
    idempotent: false,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_EditPost_send: writeMeta("Edit Draft Post", "publishing", "core", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  publishing_CopyPost_send: writeMeta("Copy Post as Draft", "publishing", "core", {
    destructive: false,
    idempotent: false,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_SchedulePost_send: writeMeta("Schedule Post", "publishing", "core", {
    destructive: true,
    idempotent: false,
    openWorld: true,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_SendPost_send: writeMeta("Create and Publish or Schedule Post", "publishing", "core", {
    destructive: true,
    idempotent: false,
    openWorld: true,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_RevisePost_send: writeMeta("Revise Scheduled Post", "publishing", "core", {
    destructive: true,
    idempotent: false,
    openWorld: true,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_UnschedulePost_send: writeMeta("Unschedule Post to Draft", "publishing", "core", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  publishing_CancelPost_send: writeMeta("Cancel Post", "publishing", "core", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  publishing_RetryTarget_send: writeMeta("Retry Failed Post Target", "publishing", "core", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  publishing_List_ask: coreRead("List Posts", "publishing"),
  publishing_Details_get: coreRead("Get Post Details", "publishing"),
  publishing_Validation_ask: coreRead("Validate Post Against Platform Rules", "publishing", {
    workspaceBinding: "input.workspaceId",
  }),
  publishing_Lookup_ask: coreRead("Fetch Platform Composer Options", "publishing", {
    openWorld: true,
  }),
  publishing_Abilities_ask: coreRead("Check Social Account Publishing Abilities", "publishing"),
  publishing_Shelf_get: coreRead("List Queues, Tags, Signatures, and Account Sets", "publishing", {
    workspaceBinding: "key",
  }),

  publishing_CreateQueue_send: writeMeta("Create Posting Queue", "publishing", "extended", {
    destructive: false,
    idempotent: false,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_ChangeQueue_send: writeMeta("Update Posting Queue", "publishing", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_ReshuffleQueue_send: writeMeta("Reshuffle Queue Posts", "publishing", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  publishing_CreateTag_send: writeMeta("Create Post Tag", "publishing", "extended", {
    destructive: false,
    idempotent: false,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_TagPost_send: writeMeta("Set Post Tags", "publishing", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_CreateSignature_send: writeMeta("Create Post Signature", "publishing", "extended", {
    destructive: false,
    idempotent: false,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_ChangeSignature_send: writeMeta("Update Post Signature", "publishing", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  publishing_CreateSocialAccountSet_send: writeMeta(
    "Create Social Account Set",
    "publishing",
    "extended",
    {
      destructive: false,
      idempotent: false,
      openWorld: false,
      workspaceBinding: "input.workspaceId",
    },
  ),
  publishing_ChangeSocialAccountSet_send: writeMeta(
    "Update Social Account Set",
    "publishing",
    "extended",
    {
      destructive: false,
      idempotent: true,
      openWorld: false,
      workspaceBinding: "input.workspaceId",
    },
  ),
  publishing_PostAttempts_get: extendedRead("Get Post Delivery Attempts", "publishing"),
  publishing_PostChanges_get: extendedRead("Get Live Post Change History", "publishing"),
  publishing_Approvals_get: extendedRead("List Posts Pending Approval", "publishing", {
    workspaceBinding: "key",
  }),
  publishing_Timetable_get: extendedRead("Get Queue Timetable", "publishing"),
  publishing_TagCard_get: extendedRead("Get Tag Details", "publishing"),
  publishing_PostTagList_get: extendedRead("List Tags on Post", "publishing"),
  publishing_SignatureCard_get: extendedRead("Get Signature Details", "publishing"),
  publishing_SetCard_get: extendedRead("Get Social Account Set Details", "publishing"),
  publishing_ApprovalHistory_get: extendedRead("Get Post Approval History", "publishing"),
  publishing_ReviewThreads_get: extendedRead("Get Post Review Threads", "publishing"),

  // Media (3 core + 1 extended)
  media_List_ask: coreRead("List Media Assets", "media"),
  media_Details_get: coreRead("Get Media Asset Details", "media"),
  media_DescribeAsset_send: writeMeta("Set Media Alt Text", "media", "core", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  media_Usage_get: extendedRead("Get Media Storage Usage", "media", { workspaceBinding: "key" }),

  // Analytics (6 core + 7 extended)
  analytics_Summary_ask: coreRead("Get Analytics Summary", "analytics"),
  analytics_Comparison_ask: coreRead("Compare Analytics Periods", "analytics"),
  analytics_Posts_ask: coreRead("List Post Analytics", "analytics"),
  analytics_Days_ask: coreRead("Get Daily Analytics Breakdown", "analytics"),
  analytics_BestTimes_ask: coreRead("Get Best Posting Times", "analytics"),
  analytics_CountedPlatforms_ask: coreRead("List Analytics-Supported Platforms", "analytics"),

  analytics_PostSnapshots_ask: extendedRead("Get Post Analytics Snapshots", "analytics"),
  analytics_PostTimeline_ask: extendedRead("Get Post Analytics Timeline", "analytics"),
  analytics_SocialAccountSnapshots_ask: extendedRead("Get Social Account Snapshots", "analytics"),
  analytics_Engagement_ask: extendedRead("Get Engagement Analytics", "analytics"),
  analytics_Delta_ask: extendedRead("Get Analytics Period Deltas", "analytics"),
  analytics_ContentDecay_ask: extendedRead("Get Content Decay Curve", "analytics"),
  analytics_PostingFrequency_ask: extendedRead("Get Posting Frequency Correlation", "analytics"),

  // Inbox (6 core + 17 extended; ReplyToReview and ModerateComment removed)
  inbox_Abilities_ask: coreRead("Check Inbox Account Abilities", "inbox"),
  inbox_Threads_ask: coreRead("List Comment Threads", "inbox"),
  inbox_Comments_ask: coreRead("List Thread Comments", "inbox"),
  inbox_ReplyToComment_send: writeMeta("Reply to Comment", "inbox", "core", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  inbox_ArchiveComment_send: writeMeta("Archive Comment", "inbox", "core", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  inbox_UnreadCount_ask: coreRead("Get Unread Inbox Count", "inbox"),

  inbox_CommentOnPost_send: writeMeta("Comment on Post", "inbox", "extended", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  inbox_OpenComment_send: writeMeta("Reopen Archived Comment", "inbox", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  inbox_ReplyPrivately_send: writeMeta(
    "Send Private Reply to Comment Author",
    "inbox",
    "extended",
    {
      destructive: true,
      idempotent: false,
      openWorld: true,
    },
  ),
  inbox_SendMessage_send: writeMeta("Send Direct Message", "inbox", "extended", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  inbox_MarkConversationRead_send: writeMeta("Mark Conversation Read", "inbox", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  inbox_ReactToComment_send: writeMeta("React to Comment", "inbox", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: true,
  }),
  inbox_ReactToPost_send: writeMeta("React to Post", "inbox", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: true,
  }),
  inbox_PinComment_send: writeMeta("Pin or Unpin Comment", "inbox", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: true,
  }),
  inbox_ArchiveReview_send: writeMeta("Archive Review", "inbox", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  inbox_OpenReview_send: writeMeta("Reopen Archived Review", "inbox", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  inbox_Handling_get: extendedRead("Get Comment Handling Details", "inbox"),
  inbox_ThreadHandling_get: extendedRead("Get Thread Handling Details", "inbox"),
  inbox_Details_get: extendedRead("Get Inbox Automation Details", "inbox"),
  inbox_Conversations_ask: extendedRead("List Direct Message Conversations", "inbox"),
  inbox_Messages_ask: extendedRead("List Conversation Messages", "inbox"),
  inbox_Automations_ask: extendedRead("List Inbox Comment Automations", "inbox"),
  inbox_Reviews_ask: extendedRead("List Business Reviews", "inbox"),

  // Short links (2 core + 2 extended)
  "short-links_Default_get": coreRead("Get Short Link Default Setting", "short-links", {
    workspaceBinding: "key",
  }),
  "short-links_List_ask": coreRead("List Short Links", "short-links"),
  "short-links_ChooseDefault_send": writeMeta(
    "Set Short Link Default Setting",
    "short-links",
    "extended",
    {
      destructive: false,
      idempotent: true,
      openWorld: false,
      workspaceBinding: "input.workspaceId",
    },
  ),
  "short-links_Clicks_get": extendedRead("Get Short Link Clicks", "short-links"),

  // Audit logs (extended)
  "audit-logs_List_ask": extendedRead("List Workspace Audit Logs", "audit-logs"),

  // Billing (extended, read-only)
  billing_Standing_get: extendedRead("Get Billing Standing", "billing", {
    workspaceBinding: "key",
  }),
  billing_Usage_get: extendedRead("Get Monthly Billing Usage", "billing"),

  // Ads (extended, read + pause/stop only; never starts spend)
  ads_PauseBoost_send: writeMeta("Pause Running Ad Boost", "ads", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: true,
  }),
  ads_StopBoost_send: writeMeta("Stop Ad Boost Permanently", "ads", "extended", {
    destructive: true,
    idempotent: true,
    openWorld: true,
  }),
  ads_Account_get: extendedRead("Get Ad Account Details", "ads"),
  ads_Spending_get: extendedRead("Get Ad Account Spend Ceiling", "ads"),
  ads_Details_get: extendedRead("Get Ad Boost Details", "ads"),
  ads_Campaigns_ask: extendedRead("List Ad Account Campaigns", "ads"),
  ads_Accounts_ask: extendedRead("List Connected Ad Accounts", "ads"),
  ads_Boosts_ask: extendedRead("List Ad Boosts", "ads"),
  ads_AccountInsights_ask: extendedRead("Get Ad Account Insights", "ads"),
  ads_CampaignInsights_ask: extendedRead("Get Ad Campaign Insights", "ads"),
  ads_PostInsights_ask: extendedRead("Get Post Paid Insights", "ads"),
  ads_Networks_ask: extendedRead("List Supported Ad Networks", "ads"),

  // Automations (extended, read + pause kill-switches only; creation/activation excluded from MCP)
  automations_PauseAutomation_send: writeMeta("Pause Automation Rule", "automations", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  automations_PauseSequence_send: writeMeta("Pause Drip Sequence", "automations", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  automations_PauseWorkflow_send: writeMeta("Pause Chat Workflow", "automations", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  automations_PauseAdRule_send: writeMeta("Pause Automated Ad Rule", "automations", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  automations_AutomationDetails_get: extendedRead("Get Automation Rule Details", "automations"),
  automations_SequenceDetails_get: extendedRead("Get Drip Sequence Details", "automations"),
  automations_WorkflowDetails_get: extendedRead("Get Chat Workflow Details", "automations"),
  automations_AdRuleDetails_get: extendedRead("Get Automated Ad Rule Details", "automations"),
  automations_ApprovalDetails_get: extendedRead("Get Automation Approval Details", "automations"),
  automations_RunDetails_get: extendedRead("Get Automation Run Details", "automations"),
  automations_WorkspaceControls_get: extendedRead(
    "Get Workspace Automation Controls",
    "automations",
    { workspaceBinding: "key" },
  ),
  automations_ListAutomations_ask: extendedRead("List Automation Rules", "automations"),
  automations_ListSequences_ask: extendedRead("List Drip Sequences", "automations"),
  automations_ListEnrollments_ask: extendedRead("List Sequence Enrollments", "automations"),
  automations_ListWorkflows_ask: extendedRead("List Chat Workflows", "automations"),
  automations_ListAdRules_ask: extendedRead("List Automated Ad Rules", "automations"),
  automations_ListApprovals_ask: extendedRead("List Automation Approvals", "automations"),
  automations_ListRuns_ask: extendedRead("List Automation Runs", "automations"),
  automations_ListChecks_ask: extendedRead("List Automation Check Evaluations", "automations"),
  automations_ListActions_ask: extendedRead("List Executed Automation Actions", "automations"),

  // Blogs (extended)
  blogs_CreateArticle_send: writeMeta("Create Draft Article", "blogs", "extended", {
    destructive: false,
    idempotent: false,
    openWorld: false,
    workspaceBinding: "input.workspaceId",
  }),
  blogs_EditArticle_send: writeMeta("Edit Draft Article", "blogs", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  blogs_ScheduleArticle_send: writeMeta("Schedule or Publish Article", "blogs", "extended", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  blogs_RetryArticle_send: writeMeta("Retry Failed Article", "blogs", "extended", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  blogs_UnscheduleArticle_send: writeMeta("Unschedule Article to Draft", "blogs", "extended", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  blogs_UpdateArticle_send: writeMeta("Update Published Article", "blogs", "extended", {
    destructive: true,
    idempotent: true,
    openWorld: true,
  }),
  blogs_Details_get: extendedRead("Get Article Details", "blogs"),
  blogs_List_ask: extendedRead("List Articles", "blogs"),

  // Webhooks (extended)
  webhooks_SendTest_send: writeMeta("Send Test Webhook Event", "webhooks", "extended", {
    destructive: false,
    idempotent: false,
    openWorld: true,
    workspaceBinding: "input.workspaceId",
  }),
  webhooks_ResendDelivery_send: writeMeta("Resend Webhook Delivery", "webhooks", "extended", {
    destructive: false,
    idempotent: false,
    openWorld: true,
    workspaceBinding: "input.workspaceId",
  }),
  webhooks_Endpoints_get: extendedRead("List Webhook Endpoints", "webhooks", {
    workspaceBinding: "key",
  }),
  webhooks_Standing_get: extendedRead("Get Webhook Endpoint Standing", "webhooks"),
  webhooks_List_ask: extendedRead("List Webhook Deliveries", "webhooks"),
};

export type JsonSchemaValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<JsonSchemaValue>
  | JsonSchemaObject;

export interface JsonSchemaObject {
  [key: string]: JsonSchemaValue;
}

const isRecord = (value: unknown): value is JsonSchemaObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isJsonSchemaObject = (value: JsonSchemaValue): value is JsonSchemaObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSchemaObject = <T>(value: T): value is T & JsonSchemaObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSpecialNumberUnionMember = (
  node: unknown,
): node is { readonly type: "string"; readonly enum: ReadonlyArray<string> } => {
  if (!isRecord(node) || node["type"] !== "string" || !Array.isArray(node["enum"])) {
    return false;
  }
  const values = node["enum"];
  return (
    values.length > 0 &&
    values.every((entry) => entry === "Infinity" || entry === "-Infinity" || entry === "NaN")
  );
};

const isEmptySchema = (node: unknown): node is Record<string, never> =>
  isRecord(node) && Object.keys(node).length === 0;

const sanitizeSchemaObject = (node: JsonSchemaObject, depth: number): JsonSchemaObject => {
  // Replace externalized `$ref`s (TargetOptions / Suspend_ rich-text AST) with compact open objects
  // while keeping full runtime schema validation inside the Alchemy Domain handler.
  const ref = node["$ref"];
  if (Predicate.isString(ref)) {
    let description = "Structured object value.";
    if (ref.endsWith("/TargetOptions")) {
      description =
        "Optional platform-specific target options (inspect available options with publishing_Lookup_ask).";
    } else if (ref.endsWith("/Suspend_")) {
      description = "Structured rich-text document node.";
    }
    return {
      type: "object",
      additionalProperties: true,
      description,
    };
  }

  // Cap pathological recursion depth safely.
  if (depth >= 8 && node["type"] === "object") {
    const capped: JsonSchemaObject = {
      type: "object",
      additionalProperties: true,
    };
    const cappedDescription = node["description"];
    if (Predicate.isString(cappedDescription)) capped["description"] = cappedDescription;
    return capped;
  }

  // Simplify `anyOf` by removing Infinity/NaN string enums and empty `{}` schemas.
  if (Array.isArray(node["anyOf"])) {
    const filtered = node["anyOf"]
      .filter((member) => !isSpecialNumberUnionMember(member) && !isEmptySchema(member))
      .map((member) => sanitizeSchemaNode(member, depth + 1));
    const rawDescription = node["description"];
    const description = Predicate.isString(rawDescription) ? rawDescription : undefined;
    if (filtered.length === 1 && isJsonSchemaObject(filtered[0])) {
      return description === undefined ? filtered[0] : { ...filtered[0], description };
    }
    if (filtered.length > 1) {
      const union: JsonSchemaObject = { anyOf: filtered };
      if (description !== undefined) union["description"] = description;
      return union;
    }
    const fallback: JsonSchemaObject = { type: "string" };
    if (description !== undefined) fallback["description"] = description;
    return fallback;
  }

  const out: JsonSchemaObject = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$defs" || key === "not") continue;
    if (key === "properties" && isJsonSchemaObject(value)) {
      const cleanedProps: JsonSchemaObject = {};
      for (const [propName, propSchema] of Object.entries(value)) {
        cleanedProps[propName] = isEmptySchema(propSchema)
          ? { type: "string" }
          : sanitizeSchemaNode(propSchema, depth + 1);
      }
      out[key] = cleanedProps;
      continue;
    }
    if (key === "items" && isEmptySchema(value)) {
      out[key] = { type: "string" };
      continue;
    }
    if (key === "additionalProperties" && isEmptySchema(value)) {
      out[key] = true;
      continue;
    }
    out[key] = sanitizeSchemaNode(value, depth + 1);
  }
  return out;
};

/**
 * Recursively strips JSON Schema features that break Claude, ChatGPT, Codex, Cursor, or Gemini
 * MCP schema validators: `$ref`/`$defs`, `not`, empty `{}` schemas, and Effect's `Infinity`/`NaN`
 * number unions.
 */
const sanitizeSchemaNode = <T>(node: T, depth: number): JsonSchemaValue => {
  if (node === null) return null;
  if (node === undefined) return undefined;
  if (Predicate.isString(node) || Predicate.isNumber(node) || Predicate.isBoolean(node)) {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => sanitizeSchemaNode(item, depth + 1));
  }
  if (!isSchemaObject(node)) return undefined;
  return sanitizeSchemaObject(node, depth);
};

const internalRpcFields: ReadonlySet<string> = new Set(["atLeast", "where", "consistency"]);

/**
 * Produces a clean, flat, MCP-compliant JSON Schema from an Alchemy Domain tool's `inputSchema`:
 * - Strips internal RPC fields (`atLeast`, `where`, `consistency`) and `$defs`
 * - Strips `not`, empty `{}`, and `Infinity`/`-Infinity`/`NaN` unions
 * - Makes `key` or `input.workspaceId` optional when auto-bound from the signed-in caller
 */
export const sanitizeInputSchema = (
  raw: JsonSchema.JsonSchema,
  meta: ToolMeta,
): JsonSchemaObject => {
  const sanitized = sanitizeSchemaNode(raw, 0);
  if (!isJsonSchemaObject(sanitized)) {
    return { type: "object", properties: {}, additionalProperties: false };
  }

  const properties: JsonSchemaObject = {};
  const rawProps = isJsonSchemaObject(sanitized["properties"]) ? sanitized["properties"] : {};
  for (const [name, propSchema] of Object.entries(rawProps)) {
    if (internalRpcFields.has(name)) continue;
    properties[name] = propSchema;
  }

  let required = Array.isArray(sanitized["required"])
    ? sanitized["required"].filter(
        (field): field is string => typeof field === "string" && !internalRpcFields.has(field),
      )
    : [];

  if (meta.workspaceBinding === "key") {
    required = required.filter((field) => field !== "key");
    if (isJsonSchemaObject(properties["key"])) {
      properties["key"] = {
        ...properties["key"],
        description: "Workspace ID (optional; defaults to the signed-in workspace).",
      };
    }
  }

  if (meta.workspaceBinding === "input.workspaceId" && isJsonSchemaObject(properties["input"])) {
    const inputObj = { ...properties["input"] };
    const inputProps = isJsonSchemaObject(inputObj["properties"])
      ? { ...inputObj["properties"] }
      : {};
    if (isJsonSchemaObject(inputProps["workspaceId"])) {
      inputProps["workspaceId"] = {
        ...inputProps["workspaceId"],
        description: "Workspace ID (optional; defaults to the signed-in workspace).",
      };
    }
    inputObj["properties"] = inputProps;
    if (Array.isArray(inputObj["required"])) {
      inputObj["required"] = inputObj["required"].filter((field) => field !== "workspaceId");
    }
    properties["input"] = inputObj;
  }

  if (required.length > 0) {
    return {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    };
  }

  return {
    type: "object",
    properties,
    additionalProperties: false,
  };
};

/** Removes machine-generated `@alchemy.run/domain` prefixes so tool descriptions read cleanly. */
export const cleanDescription = (raw: string | undefined, meta: ToolMeta): string => {
  const base = (raw ?? meta.title)
    .replace(/^Get the current [A-Za-z0-9]+ of a key\.\s*/u, "")
    .replace(/^Ask the [A-Za-z0-9]+ query for a page of entries\.\s*/u, "")
    .replace(/^Ask the [A-Za-z0-9]+ query\.\s*/u, "")
    .trim();
  let suffix = "";
  if (meta.workspaceBinding === "key") {
    suffix = " Defaults `key` to the signed-in workspace when omitted.";
  } else if (meta.workspaceBinding === "input.workspaceId") {
    suffix = " Defaults `input.workspaceId` to the signed-in workspace when omitted.";
  }
  return `${base}${suffix}`;
};

/** Compact JSON object schema that preserves `structuredContent` without 300 KB of outputSchema bloat. */
export const CompactResultSchema = Schema.Record(Schema.String, Schema.Unknown);

const isJsonObject = (
  value: Schema.Json | undefined,
): value is Readonly<Record<string, Schema.Json>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Injects the signed-in caller's bound `workspaceId` when omitted on workspace-scoped tools. */
const injectWorkspaceId = (
  payload: Schema.Json | undefined,
  meta: ToolMeta,
  workspaceId: string | undefined,
): Schema.Json | undefined => {
  if (workspaceId === undefined || meta.workspaceBinding === "none") return payload;
  const record: Readonly<Record<string, Schema.Json>> = isJsonObject(payload) ? payload : {};
  if (meta.workspaceBinding === "key") {
    const existing = record["key"];
    if (Predicate.isString(existing) && existing !== "") return record;
    return { ...record, key: workspaceId };
  }
  const input: Readonly<Record<string, Schema.Json>> = isJsonObject(record["input"])
    ? record["input"]
    : {};
  const existing = input["workspaceId"];
  if (Predicate.isString(existing) && existing !== "") return record;
  return { ...record, input: { ...input, workspaceId } };
};

const CuratedFailureSchema = Schema.Union([McpSchema.InvalidParams, CompactResultSchema]);

const makeCuratedTool = (rawTool: Tool.Any, meta: ToolMeta) =>
  Tool.dynamic(rawTool.name, {
    description: cleanDescription(Tool.getDescription(rawTool), meta),
    parameters: sanitizeInputSchema(Tool.getJsonSchema(rawTool), meta),
    success: CompactResultSchema,
    failure: CuratedFailureSchema,
    // `failureMode: "error"` lets Effect's `McpServer` map `InvalidParams` to JSON-RPC -32602
    // before converting declared handler failures into `{ isError: true }` tool results.
    failureMode: "error",
  })
    .annotate(Tool.Title, meta.title)
    .annotate(Tool.Readonly, meta.readOnly)
    .annotate(Tool.Destructive, meta.destructive)
    .annotate(Tool.Idempotent, meta.idempotent)
    .annotate(Tool.OpenWorld, meta.openWorld);

type CuratedTool = ReturnType<typeof makeCuratedTool>;

interface BaseToolOutcome {
  readonly isFailure: boolean;
  readonly failureOrigin?: "parameters" | "handler" | "result" | undefined;
  readonly result?: unknown;
  readonly encodedResult: JsonSchemaValue;
}

const parameterErrorMessage = (outcome: BaseToolOutcome): string => {
  const fromReason = (cause: unknown): string | undefined => {
    if (!isRecord(cause)) return undefined;
    const reason = cause["reason"];
    if (isRecord(reason)) {
      const description = reason["description"];
      if (Predicate.isString(description) && description !== "") {
        return description;
      }
      const message = reason["message"];
      if (Predicate.isString(message) && message !== "") {
        return message;
      }
    }
    const causeMessage = cause["message"];
    if (Predicate.isString(causeMessage) && causeMessage !== "") {
      return causeMessage;
    }
    return undefined;
  };
  return (
    fromReason(outcome.result) ?? fromReason(outcome.encodedResult) ?? "Invalid tool parameters."
  );
};

interface BaseHandle {
  readonly handle: (
    name: string,
    params: Schema.Json | undefined,
  ) => Effect.Effect<Stream.Stream<BaseToolOutcome, AiError.AiError>, AiError.AiError>;
}

const invokeBase = (
  built: BaseHandle,
  name: string,
  payload: Schema.Json | undefined,
): Effect.Effect<BaseToolOutcome, AiError.AiError | Cause.NoSuchElementError> =>
  built
    .handle(name, payload)
    .pipe(Stream.unwrap, Stream.runLast, Effect.flatMap(Effect.fromOption));

/**
 * Wraps an Alchemy `DomainAi.toToolkit` result with curated MCP titles, accurate annotations,
 * sanitized compact JSON Schemas, and automatic `workspaceId` resolution.
 */
export const curateApiToolkit = <A extends DomainAi.Toolable, R = never>(
  api: A,
  options: DomainAi.ToolkitOptions<A, R>,
  resolveHeaders: Effect.Effect<Headers.Input, never, R>,
) => {
  const base = DomainAi.toToolkit(api, options);
  const entries = Object.values(base.toolkit.tools).map((rawTool) => {
    const meta = toolMeta[rawTool.name];
    if (meta === undefined) {
      throw new Error(`Missing ToolMeta entry for exposed MCP tool: ${rawTool.name}`);
    }
    return { rawTool, meta };
  });

  const curatedTools = entries.map(({ rawTool, meta }) => makeCuratedTool(rawTool, meta));

  const toolkit = Toolkit.make(...curatedTools);

  const handlersEffect = Effect.gen(function* () {
    const built = (yield* base.toolkit) as unknown as BaseHandle;
    const resolver = yield* Effect.serviceOption(McpCallerResolver);

    return Object.fromEntries(
      entries.map(({ rawTool, meta }) => [
        rawTool.name,
        (
          payload: Schema.Json | undefined,
        ): Effect.Effect<JsonSchemaObject, McpSchema.InvalidParams | JsonSchemaObject, R> =>
          Effect.gen(function* () {
            let workspaceId: string | undefined;
            if (meta.workspaceBinding !== "none") {
              const current = yield* CurrentMcpCaller;
              if (Option.isSome(current)) {
                workspaceId = current.value.workspaceId;
              } else if (Option.isSome(resolver)) {
                const headers = yield* resolveHeaders;
                const caller = yield* resolver.value.resolve(headers);
                workspaceId = caller.pipe(
                  Option.map((c) => c.workspaceId),
                  Option.getOrUndefined,
                );
              }
            }
            const normalized = injectWorkspaceId(payload, meta, workspaceId);
            const handled = yield* invokeBase(built, rawTool.name, normalized).pipe(
              Effect.mapError((error) =>
                error._tag === "NoSuchElementError"
                  ? { _tag: "ToolCallEmpty", message: error.message }
                  : { _tag: "ToolCallFailed", reason: error._tag, message: error.message },
              ),
            );
            if (handled.isFailure) {
              if (handled.failureOrigin === "parameters") {
                return yield* McpSchema.InvalidParams.make({
                  message: parameterErrorMessage(handled),
                });
              }
              if (handled.failureOrigin === "result") {
                return yield* Effect.die(handled.result ?? handled.encodedResult);
              }
              const failure = isJsonSchemaObject(handled.encodedResult)
                ? handled.encodedResult
                : { error: handled.encodedResult };
              return yield* Effect.fail(failure);
            }

            return isJsonSchemaObject(handled.encodedResult)
              ? handled.encodedResult
              : { value: handled.encodedResult };
          }),
      ]),
    );
  });

  const layer = toolkit
    .toLayer(handlersEffect as never)
    .pipe(Layer.provide(base.layer)) as Layer.Layer<
    Tool.HandlersFor<Record<string, CuratedTool>>,
    never,
    Layer.Services<typeof base.layer> | R
  >;

  return { toolkit, layer };
};
