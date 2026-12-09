import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { AdObjectLevelSchema, AdRuleSpecInputSchema } from "./AdRulesGroup.ts";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AutomationApprovalAlreadyDecided,
  AutomationApprovalExpired,
  AutomationApprovalNotFound,
  AutomationNotFound,
  AutomationRunNotFound,
  AutomationTemplateNotFound,
  BuiltInTemplateImmutable,
  commandHeaders,
  IdempotencyKeyReused,
  InvalidAdRuleSpec,
  InvalidAutomationSpec,
  VersionConflict,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageQuery } from "./Page.ts";

// Unified Automations API (`/api/v1/automations`): catalog, event & scheduled rules,
// optimistic concurrency (`If-Match`), lifecycle, runs, checks, actions, tests & previews.

export const defaultAutomationsPageSize = 30;
export const maxAutomationsPageSize = 100;

export const AutomationKindSchema = Schema.Literals([
  "event",
  "schedule",
  "sequence",
  "workflow",
  "ad_rule",
]).annotate({
  identifier: "AutomationKind",
  description: "Automation kind surfaced in `/api/v1/automations`.",
});

export const AutomationStatusSchema = Schema.Literals(["draft", "active", "paused"]).annotate({
  identifier: "AutomationStatus",
  description: "Lifecycle status of an automation.",
});

export const AutomationEventTriggerNameSchema = Schema.Literals([
  "post.failed",
  "post.published",
  "social_account.reconnect_needed",
  "comment.received",
  "message.received",
  "review.received",
  "boost.budget_reached",
]).annotate({
  identifier: "AutomationEventTriggerName",
  description: "Announcement event type that can trigger an event automation.",
});

export const AutomationScheduleIntervalSchema = Schema.Literals([
  "5m",
  "15m",
  "30m",
  "1h",
  "6h",
  "12h",
  "24h",
]).annotate({
  identifier: "AutomationScheduleInterval",
  description: "Fixed polling interval for scheduled automations.",
});

export const AutomationConditionOperatorSchema = Schema.Literals([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "not_in",
  "contains",
  "not_contains",
  "starts_with",
  "matches",
  "exists",
  "not_exists",
  "has_tag",
  "not_has_tag",
]).annotate({
  identifier: "AutomationConditionOperator",
  description: "Comparison operator evaluated against a fact path.",
});

export const AutomationConditionValueSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
  Schema.Array(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
]).annotate({ identifier: "AutomationConditionValue" });

export const AutomationConditionSchema = Schema.Struct({
  fact: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  operator: AutomationConditionOperatorSchema,
  value: Schema.optionalKey(AutomationConditionValueSchema),
}).annotate({ identifier: "AutomationCondition" });

export const AutomationEventTriggerSchema = Schema.Struct({
  type: Schema.Literal("event"),
  event: AutomationEventTriggerNameSchema,
  filter: Schema.optionalKey(Schema.Array(AutomationConditionSchema).check(Schema.isMaxLength(20))),
}).annotate({ identifier: "AutomationEventTrigger" });

export const AutomationSchedulePostSubjectSchema = Schema.Struct({
  each: Schema.Literal("post"),
  publishedWithin: Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  socialAccountIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
  platforms: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(20))),
}).annotate({ identifier: "AutomationSchedulePostSubject" });

export const AutomationScheduleTriggerSchema = Schema.Struct({
  type: Schema.Literal("schedule"),
  every: AutomationScheduleIntervalSchema,
  subjects: AutomationSchedulePostSubjectSchema,
  filter: Schema.optionalKey(Schema.Array(AutomationConditionSchema).check(Schema.isMaxLength(20))),
}).annotate({ identifier: "AutomationScheduleTrigger" });

export const AutomationTriggerSchema = Schema.Union([
  AutomationEventTriggerSchema,
  AutomationScheduleTriggerSchema,
]).annotate({ identifier: "AutomationTrigger" });

export const AutomationNotifyChannelSchema = Schema.Literals([
  "slack",
  "email",
  "webhook",
]).annotate({ identifier: "AutomationNotifyChannel" });

export const AutomationNotifyStepSchema = Schema.Struct({
  type: Schema.Literal("notify.send"),
  channel: AutomationNotifyChannelSchema,
  target: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  message: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
}).annotate({ identifier: "AutomationNotifyStep" });

export const AutomationWebhookStepSchema = Schema.Struct({
  type: Schema.Literal("webhook.call"),
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
  method: Schema.optionalKey(Schema.Literals(["POST", "PUT"])),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  body: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({ identifier: "AutomationWebhookStep" });

export const AutomationBoostPostStepSchema = Schema.Struct({
  type: Schema.Literal("ads.boost_post"),
  adAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  budgetAmount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  budgetKind: Schema.Literals(["total", "daily"]),
  currency: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(3)),
  durationDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 90 })),
}).annotate({ identifier: "AutomationBoostPostStep" });

export const AutomationEnrollSequenceStepSchema = Schema.Struct({
  type: Schema.Literal("enroll_sequence"),
  sequenceId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  contactIdPath: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  ),
}).annotate({ identifier: "AutomationEnrollSequenceStep" });

export const AutomationApprovalRequestStepSchema = Schema.Struct({
  type: Schema.Literal("approval.request"),
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  summary: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  expiresIn: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  ),
}).annotate({ identifier: "AutomationApprovalRequestStep" });

export const AutomationStepSchema = Schema.Union([
  AutomationNotifyStepSchema,
  AutomationWebhookStepSchema,
  AutomationBoostPostStepSchema,
  AutomationEnrollSequenceStepSchema,
  AutomationApprovalRequestStepSchema,
]).annotate({ identifier: "AutomationStep" });

export const AutomationSpecInputSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  kind: Schema.Literals(["event", "schedule"]),
  trigger: AutomationTriggerSchema,
  conditions: Schema.optionalKey(
    Schema.Array(AutomationConditionSchema).check(Schema.isMaxLength(20)),
  ),
  steps: Schema.Array(AutomationStepSchema).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  cooldownSeconds: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 86_400 * 30 })),
  ),
  maxChangesPerDay: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
}).annotate({ identifier: "AutomationSpecInput" });

export const CreateAutomationBodySchema = Schema.Struct({
  ...AutomationSpecInputSchema.fields,
  activate: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "CreateAutomationBody" });

export const AutomationSummarySchema = Schema.Struct({
  id: Schema.String,
  kind: AutomationKindSchema,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  status: AutomationStatusSchema,
  version: Schema.Int,
  eventType: Schema.NullOr(Schema.String),
  scheduleInterval: Schema.NullOr(Schema.String),
  spec: Schema.NullOr(AutomationSpecInputSchema),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "AutomationSummary" });

export const AutomationListResponseSchema = Schema.Struct({
  items: Schema.Array(AutomationSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AutomationListResponse" });

export const AutomationStepOutcomeSchema = Schema.Struct({
  stepIndex: Schema.Int,
  stepType: Schema.String,
  status: Schema.Literals(["succeeded", "failed", "skipped", "waiting_approval"]),
  actionId: Schema.NullOr(Schema.String),
  errorCode: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AutomationStepOutcome" });

export const AutomationRunSchema = Schema.Struct({
  id: Schema.String,
  automationId: Schema.String,
  kind: AutomationKindSchema,
  triggerType: Schema.String,
  eventId: Schema.NullOr(Schema.String),
  subjectId: Schema.NullOr(Schema.String),
  status: Schema.Literals([
    "running",
    "succeeded",
    "failed",
    "skipped",
    "paused_allowance",
    "waiting_approval",
  ]),
  metered: Schema.Boolean,
  steps: Schema.Array(AutomationStepOutcomeSchema),
  errorCode: Schema.NullOr(Schema.String),
  startedAt: Schema.DateTimeUtc,
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "AutomationRun" });

export const AutomationRunsListSchema = Schema.Struct({
  items: Schema.Array(AutomationRunSchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AutomationRunsList" });

export const AutomationCheckSchema = Schema.Struct({
  id: Schema.String,
  automationId: Schema.String,
  subjectId: Schema.NullOr(Schema.String),
  matched: Schema.Boolean,
  reason: Schema.NullOr(Schema.String),
  checkedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "AutomationCheck" });

export const AutomationChecksListSchema = Schema.Struct({
  items: Schema.Array(AutomationCheckSchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AutomationChecksList" });

export const AutomationActionLogSchema = Schema.Struct({
  id: Schema.String,
  automationId: Schema.String,
  runId: Schema.String,
  stepType: Schema.String,
  subjectId: Schema.NullOr(Schema.String),
  status: Schema.Literals(["succeeded", "failed", "skipped", "waiting_approval"]),
  errorCode: Schema.NullOr(Schema.String),
  executedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "AutomationActionLog" });

export const AutomationActionsListSchema = Schema.Struct({
  items: Schema.Array(AutomationActionLogSchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AutomationActionsList" });

export const AutomationCatalogSchema = Schema.Struct({
  triggers: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.Literals(["event", "schedule"]),
      description: Schema.String,
      facts: Schema.Array(Schema.String),
    }),
  ),
  scheduleIntervals: Schema.Array(AutomationScheduleIntervalSchema),
  notifyChannels: Schema.Array(AutomationNotifyChannelSchema),
  operators: Schema.Array(
    Schema.Struct({
      id: AutomationConditionOperatorSchema,
      description: Schema.String,
      takesValue: Schema.Boolean,
      valueTypes: Schema.Array(Schema.Literals(["string", "number", "boolean", "array"])),
    }),
  ),
  facts: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      valueType: Schema.Literals(["string", "number", "boolean", "array", "datetime"]),
      description: Schema.String,
      triggers: Schema.Array(Schema.String),
    }),
  ),
  steps: Schema.Array(
    Schema.Struct({
      type: Schema.String,
      description: Schema.String,
      mutatesExternal: Schema.Boolean,
      requiredFields: Schema.Array(Schema.String),
      optionalFields: Schema.Array(Schema.String),
    }),
  ),
}).annotate({ identifier: "AutomationCatalog" });

export const AutomationTestSampleSchema = Schema.Struct({
  automationId: Schema.String,
  triggerType: Schema.String,
  source: Schema.Literals(["recent", "synthetic"]),
  sample: Schema.Record(Schema.String, Schema.Unknown),
}).annotate({ identifier: "AutomationTestSample" });

export const AutomationSimulationResultSchema = Schema.Struct({
  matched: Schema.Boolean,
  conditions: Schema.Array(
    Schema.Struct({
      fact: Schema.String,
      operator: AutomationConditionOperatorSchema,
      actual: Schema.Unknown,
      passed: Schema.Boolean,
    }),
  ),
  plannedSteps: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  sample: Schema.Record(Schema.String, Schema.Unknown),
}).annotate({ identifier: "AutomationSimulationResult" });

export const AutomationTestBodySchema = Schema.Struct({
  sample: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({ identifier: "AutomationTestBody" });

export const AutomationPreviewSpecBodySchema = Schema.Struct({
  spec: AutomationSpecInputSchema,
  sample: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({ identifier: "AutomationPreviewSpecBody" });

const updateHeaders = {
  ...commandHeaders,
  "if-match": Schema.optionalKey(
    Schema.String.annotate({
      description:
        'Expected automation version for optimistic concurrency (e.g. `1` or `"1"`). Returns 412 VersionConflict on mismatch.',
    }),
  ),
};

export const AdAccountControlSchema = Schema.Struct({
  paused: Schema.Boolean,
  dailyRaiseLimitPercent: Schema.NullOr(Schema.Number),
  dailyRaiseLimitAmount: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "AdAccountControl" });

export const AutomationControlsSchema = Schema.Struct({
  paused: Schema.Boolean,
  allowancePaused: Schema.Boolean,
  allowancePauseReason: Schema.NullOr(Schema.String),
  defaultDailyRaiseLimitPercent: Schema.NullOr(Schema.Number),
  adAccounts: Schema.Record(Schema.String, AdAccountControlSchema),
}).annotate({ identifier: "AutomationControls" });

export const UpdateControlsBodySchema = Schema.Struct({
  paused: Schema.optionalKey(Schema.Boolean),
  defaultDailyRaiseLimitPercent: Schema.Number.check(
    Schema.isBetween({ minimum: 0, maximum: 1000 }),
  ).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({ identifier: "UpdateControlsBody" });

export const UpdateAdAccountControlsBodySchema = Schema.Struct({
  adAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  paused: Schema.optionalKey(Schema.Boolean),
  dailyRaiseLimitPercent: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1000 })).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  dailyRaiseLimitAmount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
}).annotate({ identifier: "UpdateAdAccountControlsBody" });

export const BacktestSpecBodySchema = Schema.Struct({
  spec: AdRuleSpecInputSchema,
  days: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 30, maximum: 90 }))),
}).annotate({ identifier: "BacktestSpecBody" });

export const BacktestExistingBodySchema = Schema.Struct({
  days: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 30, maximum: 90 }))),
}).annotate({ identifier: "BacktestExistingBody" });

export const BacktestMatchEventSchema = Schema.Struct({
  day: Schema.String,
  objectId: Schema.String,
  objectName: Schema.String,
  action: Schema.String,
  wouldApply: Schema.Boolean,
  blockedReason: Schema.NullOr(Schema.String),
  spend: Schema.Number,
  previousBudget: Schema.NullOr(Schema.Number),
  proposedBudget: Schema.NullOr(Schema.Number),
}).annotate({ identifier: "BacktestMatchEvent" });

export const BacktestReportSchema = Schema.Struct({
  days: Schema.Int,
  adAccountId: Schema.String,
  level: AdObjectLevelSchema,
  objectsEvaluated: Schema.Int,
  daysEvaluated: Schema.Int,
  matchedCount: Schema.Int,
  wouldActCount: Schema.Int,
  blockedCount: Schema.Int,
  estimatedSpendAffected: Schema.Number,
  events: Schema.Array(BacktestMatchEventSchema),
}).annotate({ identifier: "BacktestReport" });

export const AutomationApprovalStatusSchema = Schema.Literals([
  "pending",
  "approved",
  "rejected",
  "expired",
]).annotate({ identifier: "AutomationApprovalStatus" });

export const AutomationApprovalSummarySchema = Schema.Struct({
  id: Schema.String,
  automationId: Schema.String,
  runId: Schema.String,
  stepIndex: Schema.Int,
  actionType: Schema.String,
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  status: AutomationApprovalStatusSchema,
  decidedBy: Schema.NullOr(Schema.String),
  decisionReason: Schema.NullOr(Schema.String),
  expiresAt: Schema.DateTimeUtc,
  decidedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
}).annotate({ identifier: "AutomationApprovalSummary" });

export const AutomationApprovalPageSchema = Schema.Struct({
  items: Schema.Array(AutomationApprovalSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AutomationApprovalPage" });

export const ApproveAutomationBodySchema = Schema.Struct({
  note: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({ identifier: "ApproveAutomationBody" });

export const RejectAutomationBodySchema = Schema.Struct({
  reason: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({ identifier: "RejectAutomationBody" });

export const TemplateCategorySchema = Schema.Literals([
  "alerts",
  "growth",
  "messaging",
  "ads",
  "compliance",
]).annotate({ identifier: "AutomationTemplateCategory" });

export const AutomationTemplateSummarySchema = Schema.Struct({
  id: Schema.String,
  builtIn: Schema.Boolean,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  category: TemplateCategorySchema,
  kind: AutomationKindSchema,
  spec: Schema.Record(Schema.String, Schema.Unknown),
  tags: Schema.Array(Schema.String),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "AutomationTemplateSummary" });

export const AutomationTemplatePageSchema = Schema.Struct({
  items: Schema.Array(AutomationTemplateSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AutomationTemplatePage" });

export const CreateAutomationTemplateBodySchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  category: TemplateCategorySchema,
  kind: AutomationKindSchema,
  spec: Schema.Record(Schema.String, Schema.Unknown),
  tags: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))).check(
      Schema.isMaxLength(12),
    ),
  ),
}).annotate({ identifier: "CreateAutomationTemplateBody" });

export const UpdateAutomationTemplateBodySchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  category: Schema.optionalKey(TemplateCategorySchema),
  spec: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  tags: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))).check(
      Schema.isMaxLength(12),
    ),
  ),
}).annotate({ identifier: "UpdateAutomationTemplateBody" });

export const TemplateInstallTargetSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
  activate: Schema.optionalKey(Schema.Boolean),
  overrides: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({ identifier: "TemplateInstallTarget" });

export const InstallAutomationTemplateBodySchema = Schema.Struct({
  targets: Schema.Array(TemplateInstallTargetSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(25),
  ),
}).annotate({ identifier: "InstallAutomationTemplateBody" });

export const TemplateInstallTargetResultSchema = Schema.Struct({
  index: Schema.Int,
  ok: Schema.Boolean,
  id: Schema.NullOr(Schema.String),
  kind: AutomationKindSchema,
  errorCode: Schema.NullOr(Schema.String),
  violations: Schema.Array(Schema.String),
}).annotate({ identifier: "TemplateInstallTargetResult" });

const templateInstallResultFields = {
  templateId: Schema.String,
  kind: AutomationKindSchema,
  succeededCount: Schema.Int,
  failedCount: Schema.Int,
  results: Schema.Array(TemplateInstallTargetResultSchema),
};

export const TemplateInstallCreatedSchema = Schema.Struct({
  outcome: Schema.Literal("created"),
  ...templateInstallResultFields,
}).annotate({ identifier: "TemplateInstallCreated" });

export const TemplateInstallPartialSchema = Schema.Struct({
  outcome: Schema.Literal("partial"),
  ...templateInstallResultFields,
}).annotate({ identifier: "TemplateInstallPartial" });

export class AutomationsGroup extends HttpApiGroup.make("automations")
  .add(
    HttpApiEndpoint.get("listTemplates", "/templates", {
      headers: workspaceHeaders,
      query: {
        kind: Schema.optionalKey(AutomationKindSchema),
        category: Schema.optionalKey(TemplateCategorySchema),
        includeBuiltIn: Schema.optionalKey(Schema.Boolean),
        ...pageQuery(maxAutomationsPageSize),
      },
      success: AutomationTemplatePageSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automation templates",
        description:
          "Lists reusable automation templates (both workspace-owned and built-in Peal templates). Filterable by `kind` and `category`. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createTemplate", "/templates", {
      headers: commandHeaders,
      payload: CreateAutomationTemplateBodySchema,
      success: AutomationTemplateSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a reusable automation template",
        description:
          "Saves a parameterized workspace automation template supporting `{{key}}` overrides on install. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getTemplate", "/templates/:templateId", {
      headers: workspaceHeaders,
      params: { templateId: Schema.String },
      success: AutomationTemplateSummarySchema,
      error: [...workspaceErrors, AutomationTemplateNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an automation template",
        description:
          "Returns a single built-in or workspace-owned automation template. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateTemplate", "/templates/:templateId", {
      headers: commandHeaders,
      params: { templateId: Schema.String },
      payload: UpdateAutomationTemplateBodySchema,
      success: AutomationTemplateSummarySchema,
      error: [...workspaceErrors, AutomationTemplateNotFound, BuiltInTemplateImmutable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a workspace automation template",
        description:
          "Updates a custom workspace automation template. Returns `409 BuiltInTemplateImmutable` for built-in Peal templates. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("removeTemplate", "/templates/:templateId", {
      headers: commandHeaders,
      params: { templateId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AutomationTemplateNotFound, BuiltInTemplateImmutable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a workspace automation template",
        description:
          "Deletes a custom workspace automation template. Returns `409 BuiltInTemplateImmutable` for built-in templates. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("installTemplate", "/templates/:templateId/install", {
      headers: commandHeaders,
      params: { templateId: Schema.String },
      payload: InstallAutomationTemplateBodySchema,
      success: [
        TemplateInstallCreatedSchema.pipe(HttpApiSchema.status(201)),
        TemplateInstallPartialSchema.pipe(HttpApiSchema.status(207)),
      ],
      error: [...workspaceErrors, AutomationTemplateNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Install a template across one or more targets",
        description:
          "Instantiates a built-in or workspace template across 1–25 targets with per-target `overrides`. Returns `201 Created` when all targets succeed or `207 Multi-Status` when one or more targets fail validation. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("controls", "/controls", {
      headers: workspaceHeaders,
      success: AutomationControlsSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get automation safety controls",
        description:
          "Returns workspace global kill switch (`paused`), billing allowance pause status, default daily budget raise limit, and per-ad-account kill switches and raise caps. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateControls", "/controls", {
      headers: commandHeaders,
      payload: UpdateControlsBodySchema,
      success: AutomationControlsSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update global automation safety controls",
        description:
          "Toggles the workspace-wide automation kill switch (`paused`) or updates `defaultDailyRaiseLimitPercent`. Needs automations:controls.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateAdAccountControls", "/controls/ad-accounts", {
      headers: commandHeaders,
      payload: UpdateAdAccountControlsBodySchema,
      success: AutomationControlsSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update per-ad-account automation controls",
        description:
          "Toggles an ad account's automation kill switch (`paused`) or sets its `dailyRaiseLimitPercent` / `dailyRaiseLimitAmount`. Needs automations:controls.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("backtestSpec", "/backtest", {
      headers: commandHeaders,
      payload: BacktestSpecBodySchema,
      success: BacktestReportSchema,
      error: [...workspaceErrors, InvalidAdRuleSpec],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Backtest an ad rule specification",
        description:
          "Dry-runs an ad rule definition over 30–90 days of historical insights without mutating any ad account. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("catalog", "/catalog", {
      headers: workspaceHeaders,
      success: AutomationCatalogSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get the automations catalog",
        description:
          "Lists every supported trigger, schedule interval, notification channel, condition operator, fact path, and step schema. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("actions", "/actions", {
      headers: workspaceHeaders,
      query: {
        ...pageQuery(maxAutomationsPageSize),
        automationId: Schema.optionalKey(Schema.String),
      },
      success: AutomationActionsListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automation actions",
        description:
          "Lists executed automation step actions across the workspace, optionally filtered by `automationId`. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("previewSpec", "/preview", {
      headers: commandHeaders,
      payload: AutomationPreviewSpecBodySchema,
      success: AutomationSimulationResultSchema,
      error: [...workspaceErrors, InvalidAutomationSpec],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Preview an automation definition",
        description:
          "Validates and dry-runs an automation specification against provided or synthetic facts without mutating external state. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        ...pageQuery(maxAutomationsPageSize),
        kind: Schema.optionalKey(AutomationKindSchema),
        status: Schema.optionalKey(AutomationStatusSchema),
      },
      success: AutomationListResponseSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automations",
        description:
          "Lists all automations in the workspace (filterable by `kind` and `status`), newest first. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateAutomationBodySchema,
      success: AutomationSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, InvalidAutomationSpec, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create an automation",
        description:
          "Creates an event or scheduled automation rule in the workspace. Starts as draft unless `activate: true`. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:automationId", {
      headers: workspaceHeaders,
      params: { automationId: Schema.String },
      success: AutomationSummarySchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an automation",
        description:
          "Returns one automation rule, its current `version`, lifecycle status, and specification. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/:automationId", {
      headers: updateHeaders,
      params: { automationId: Schema.String },
      payload: AutomationSpecInputSchema,
      success: AutomationSummarySchema,
      error: [...workspaceErrors, AutomationNotFound, VersionConflict, InvalidAutomationSpec],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update an automation",
        description:
          "Updates an automation's configuration, enforcing optimistic concurrency when `If-Match` is sent. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:automationId", {
      headers: commandHeaders,
      params: { automationId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete an automation",
        description:
          "Permanently deletes an automation rule from the workspace. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("activate", "/:automationId/activate", {
      headers: commandHeaders,
      params: { automationId: Schema.String },
      success: AutomationSummarySchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Activate an automation",
        description: "Activates a draft or paused automation rule. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("pause", "/:automationId/pause", {
      headers: commandHeaders,
      params: { automationId: Schema.String },
      success: AutomationSummarySchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Pause an automation",
        description:
          "Pauses an active automation rule without deleting it. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listRuns", "/:automationId/runs", {
      headers: workspaceHeaders,
      params: { automationId: Schema.String },
      query: pageQuery(maxAutomationsPageSize),
      success: AutomationRunsListSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automation runs",
        description:
          "Lists execution runs of one automation rule, newest first. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getRun", "/:automationId/runs/:runId", {
      headers: workspaceHeaders,
      params: { automationId: Schema.String, runId: Schema.String },
      success: AutomationRunSchema,
      error: [...workspaceErrors, AutomationNotFound, AutomationRunNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an automation run",
        description:
          "Returns details and step outcomes for a single automation run (zero PII). Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listChecks", "/:automationId/checks", {
      headers: workspaceHeaders,
      params: { automationId: Schema.String },
      query: pageQuery(maxAutomationsPageSize),
      success: AutomationChecksListSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automation checks",
        description:
          "Lists condition and schedule check evaluations for one automation rule, newest first. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("testSample", "/:automationId/test/sample", {
      headers: workspaceHeaders,
      params: { automationId: Schema.String },
      success: AutomationTestSampleSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a test sample payload",
        description:
          "Returns a recent anonymized or synthetic sample fact payload matching the automation's trigger. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("test", "/:automationId/test", {
      headers: commandHeaders,
      params: { automationId: Schema.String },
      payload: AutomationTestBodySchema,
      success: AutomationSimulationResultSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Test an automation",
        description:
          "Dry-runs an existing automation against a supplied or sample payload without executing external mutations. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("preview", "/:automationId/preview", {
      headers: commandHeaders,
      params: { automationId: Schema.String },
      payload: AutomationTestBodySchema,
      success: AutomationSimulationResultSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Preview an existing automation",
        description:
          "Simulates what steps an existing automation would execute against provided or sample facts. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("backtest", "/:automationId/backtest", {
      headers: commandHeaders,
      params: { automationId: Schema.String },
      payload: BacktestExistingBodySchema,
      success: BacktestReportSchema,
      error: [...workspaceErrors, AutomationNotFound, InvalidAdRuleSpec],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Backtest an existing ad rule",
        description:
          "Replays a saved automated ad rule over 30–90 days of historical insights without mutating any ad account. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listApprovals", "/:automationId/approvals", {
      headers: workspaceHeaders,
      params: { automationId: Schema.String },
      query: {
        status: Schema.optionalKey(AutomationApprovalStatusSchema),
        ...pageQuery(maxAutomationsPageSize),
      },
      success: AutomationApprovalPageSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automation approval requests",
        description:
          "Lists human-in-the-loop approval requests created by `approval.request` steps on this automation, newest first. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getApproval", "/:automationId/approvals/:approvalId", {
      headers: workspaceHeaders,
      params: { automationId: Schema.String, approvalId: Schema.String },
      success: AutomationApprovalSummarySchema,
      error: [...workspaceErrors, AutomationNotFound, AutomationApprovalNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an automation approval request",
        description: "Returns a single human-in-the-loop approval request. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("approveRequest", "/:automationId/approvals/:approvalId/approve", {
      headers: commandHeaders,
      params: { automationId: Schema.String, approvalId: Schema.String },
      payload: ApproveAutomationBodySchema,
      success: AutomationApprovalSummarySchema,
      error: [
        ...workspaceErrors,
        AutomationNotFound,
        AutomationApprovalNotFound,
        AutomationApprovalAlreadyDecided,
        AutomationApprovalExpired,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Approve a pending automation request",
        description:
          "Approves a pending `approval.request` step and immediately resumes execution of the run's remaining steps. Needs automations:approve.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("rejectRequest", "/:automationId/approvals/:approvalId/reject", {
      headers: commandHeaders,
      params: { automationId: Schema.String, approvalId: Schema.String },
      payload: RejectAutomationBodySchema,
      success: AutomationApprovalSummarySchema,
      error: [
        ...workspaceErrors,
        AutomationNotFound,
        AutomationApprovalNotFound,
        AutomationApprovalAlreadyDecided,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Reject a pending automation request",
        description:
          "Rejects a pending `approval.request` step and marks the paused run as skipped (`approval_rejected`). Needs automations:approve.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Rules that react to incoming comments, messages, reviews, mentions, or post milestones automatically.",
      externalDocs: docsLink("/peal-api/automations", "Automations"),
      override: tagLabel("Automations"),
    }),
  )
  .prefix("/api/v1/automations") {}
