import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AdRuleActivityNotFound,
  AdRuleActivityNotUndoable,
  AdRuleNotFound,
  commandHeaders,
  IdempotencyKeyReused,
  InvalidAdRuleSpec,
  VersionConflict,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageQuery } from "./Page.ts";

// Automated Ad Rules API (`/api/v1/ads/rules`), also surfaced in `/api/v1/automations?kind=ad_rule`.

export const defaultAdRulesPageSize = 30;
export const maxAdRulesPageSize = 100;

export const AdRuleStatusSchema = Schema.Literals(["draft", "active", "paused"]).annotate({
  identifier: "AdRuleStatus",
  description: "Lifecycle status of an automated ad rule.",
});

export const AdObjectLevelSchema = Schema.Literals(["campaign", "ad_set", "ad"]).annotate({
  identifier: "AdObjectLevel",
  description: "Ad entity hierarchy level inspected by the rule.",
});

export const AdLookbackWindowSchema = Schema.Literals(["1d", "3d", "7d", "14d", "30d"]).annotate({
  identifier: "AdLookbackWindow",
  description: "Lookback window over which ad metrics are aggregated.",
});

export const AdRuleScheduleIntervalSchema = Schema.Literals([
  "5m",
  "15m",
  "30m",
  "1h",
  "6h",
  "12h",
  "24h",
]).annotate({ identifier: "AdRuleScheduleInterval" });

export const AdRuleConditionSchema = Schema.Struct({
  fact: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  operator: Schema.Literals([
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
  ]),
  value: Schema.optionalKey(
    Schema.Union([
      Schema.String,
      Schema.Finite,
      Schema.Boolean,
      Schema.Null,
      Schema.Array(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
    ]),
  ),
}).annotate({ identifier: "AdRuleCondition" });

export const AdRuleActionTypeSchema = Schema.Literals([
  "pause",
  "resume",
  "rebudget",
  "alert",
]).annotate({ identifier: "AdRuleActionType" });

export const AdRuleActionSchema = Schema.Struct({
  type: AdRuleActionTypeSchema,
  mode: Schema.optionalKey(Schema.Literals(["percent", "flat"])),
  delta: Schema.optionalKey(Schema.Finite),
  minBudget: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  maxBudget: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  channel: Schema.optionalKey(Schema.Literals(["slack", "email", "webhook"])),
  target: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))),
  message: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000))),
}).annotate({ identifier: "AdRuleAction" });

export const AdRuleSpecInputSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  adAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  level: AdObjectLevelSchema,
  every: AdRuleScheduleIntervalSchema,
  lookback: AdLookbackWindowSchema,
  filter: Schema.optionalKey(Schema.Array(AdRuleConditionSchema).check(Schema.isMaxLength(20))),
  action: AdRuleActionSchema,
  cooldown: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  ),
  maxChangesPerDay: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  ),
}).annotate({ identifier: "AdRuleSpecInput" });

export const CreateAdRuleBodySchema = Schema.Struct({
  ...AdRuleSpecInputSchema.fields,
  activate: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "CreateAdRuleBody" });

export const AdRuleSummarySchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  adAccountId: Schema.String,
  level: AdObjectLevelSchema,
  every: AdRuleScheduleIntervalSchema,
  lookback: AdLookbackWindowSchema,
  filter: Schema.Array(AdRuleConditionSchema),
  action: AdRuleActionSchema,
  cooldown: Schema.NullOr(Schema.String),
  maxChangesPerDay: Schema.NullOr(Schema.Int),
  status: AdRuleStatusSchema,
  version: Schema.Int,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "AdRuleSummary" });

export const AdRulePageSchema = Schema.Struct({
  items: Schema.Array(AdRuleSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AdRulePage" });

export const AdStateSnapshotSchema = Schema.Struct({
  status: Schema.Literals(["active", "paused"]),
  budgetAmount: Schema.NullOr(Schema.Finite),
}).annotate({ identifier: "AdStateSnapshot" });

export const AdRuleActivitySummarySchema = Schema.Struct({
  id: Schema.String,
  ruleId: Schema.String,
  adAccountId: Schema.String,
  objectId: Schema.String,
  level: AdObjectLevelSchema,
  action: AdRuleActionTypeSchema,
  status: Schema.Literals(["applied", "blocked", "failed", "undone"]),
  previousState: Schema.NullOr(AdStateSnapshotSchema),
  appliedState: Schema.NullOr(AdStateSnapshotSchema),
  budgetRaiseAmount: Schema.Int,
  budgetRaisePercent: Schema.Finite,
  reason: Schema.NullOr(Schema.String),
  executedAt: Schema.DateTimeUtc,
  undoneAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "AdRuleActivitySummary" });

export const AdRuleActivityPageSchema = Schema.Struct({
  items: Schema.Array(AdRuleActivitySummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AdRuleActivityPage" });

const ifMatchHeaders = {
  ...commandHeaders,
  "if-match": Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(64)).annotate({
      description:
        'Optional optimistic concurrency version guard (e.g. `"2"`). Returns `412 VersionConflict` if stale.',
    }),
  ),
};

export class AdRulesGroup extends HttpApiGroup.make("adRules")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        status: Schema.optionalKey(AdRuleStatusSchema),
        adAccountId: Schema.optionalKey(Schema.String),
        level: Schema.optionalKey(AdObjectLevelSchema),
        ...pageQuery(maxAdRulesPageSize),
      },
      success: AdRulePageSchema,
      error: [...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automated ad rules",
        description:
          "Lists scheduled automated ad rules in the workspace, newest first. Also surfaced under `GET /api/v1/automations?kind=ad_rule`. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateAdRuleBodySchema,
      success: AdRuleSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, InvalidAdRuleSpec, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create an automated ad rule",
        description:
          "Creates a scheduled automated ad rule targeting campaigns, ad sets, or ads over a lookback window (`1d`–`30d`). Honors ad spend ceilings, kill switches, and `dailyRaiseLimit`. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listActivity", "/activity", {
      headers: workspaceHeaders,
      query: {
        ruleId: Schema.optionalKey(Schema.String),
        adAccountId: Schema.optionalKey(Schema.String),
        ...pageQuery(maxAdRulesPageSize),
      },
      success: AdRuleActivityPageSchema,
      error: [...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List automated ad rule activity",
        description:
          "Returns applied, blocked, failed, and undone actions taken by automated ad rules, including `previousState` snapshots for undo. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("undoActivity", "/activity/:activityId/undo", {
      headers: commandHeaders,
      params: { activityId: Schema.String },
      success: AdRuleActivitySummarySchema,
      error: [...workspaceErrors, AdRuleActivityNotFound, AdRuleActivityNotUndoable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Undo an automated ad rule action",
        description:
          "Reverts a prior automated `pause`, `resume`, or `rebudget` action back to its recorded `previousState`. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:ruleId", {
      headers: workspaceHeaders,
      params: { ruleId: Schema.String },
      success: AdRuleSummarySchema,
      error: [...workspaceErrors, AdRuleNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an automated ad rule",
        description:
          "Returns a single automated ad rule's configuration and status. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/:ruleId", {
      headers: ifMatchHeaders,
      params: { ruleId: Schema.String },
      payload: AdRuleSpecInputSchema,
      success: AdRuleSummarySchema,
      error: [...workspaceErrors, AdRuleNotFound, VersionConflict, InvalidAdRuleSpec],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update an automated ad rule",
        description:
          "Updates an automated ad rule with optional `If-Match` optimistic concurrency. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:ruleId", {
      headers: commandHeaders,
      params: { ruleId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AdRuleNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete an automated ad rule",
        description: "Deletes an automated ad rule from the workspace. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("activate", "/:ruleId/activate", {
      headers: commandHeaders,
      params: { ruleId: Schema.String },
      success: AdRuleSummarySchema,
      error: [...workspaceErrors, AdRuleNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Activate an automated ad rule",
        description: "Activates a draft or paused automated ad rule. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("pause", "/:ruleId/pause", {
      headers: commandHeaders,
      params: { ruleId: Schema.String },
      success: AdRuleSummarySchema,
      error: [...workspaceErrors, AdRuleNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Pause an automated ad rule",
        description: "Pauses an active automated ad rule. Needs automations:manage.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Scheduled automated ad rules evaluating campaign, ad-set, and ad metrics over lookback windows to pause, resume, rebudget, or alert, with full undo support and kill-switch enforcement.",
      externalDocs: docsLink("/peal-api/automations#ad-rules", "Automated ad rules reference"),
      override: tagLabel("Ad rules"),
    }),
  )
  .prefix("/api/v1/ads/rules") {}
