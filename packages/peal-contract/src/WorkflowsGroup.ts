import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  IdempotencyKeyReused,
  InvalidWorkflowGraph,
  VersionConflict,
  WorkflowActiveEditRefused,
  WorkflowExecutionNotFound,
  WorkflowNotFound,
  WorkflowVersionNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageQuery } from "./Page.ts";
import { notResent } from "./Replay.ts";

// Chat Workflows graph engine API (`/api/v1/workflows`), also surfaced in `/api/v1/automations?kind=workflow`.

export const defaultWorkflowsPageSize = 30;
export const maxWorkflowsPageSize = 100;

export const WorkflowStatusSchema = Schema.Literals(["draft", "active", "paused"]).annotate({
  identifier: "WorkflowStatus",
  description: "Lifecycle status of a chat workflow.",
});

export const WorkflowTriggerTypeSchema = Schema.Literals([
  "inbound_message",
  "referral",
  "story_mention",
  "comment",
  "reaction",
  "whatsapp_event",
  "api_call",
  "lead_received",
]).annotate({
  identifier: "WorkflowTriggerType",
  description: "Supported entry trigger types for chat workflows.",
});

export const WorkflowNodeTypeSchema = Schema.Literals([
  "trigger",
  "send_message",
  "reply_to_comment",
  "condition",
  "delay",
  "wait_for_reply",
  "a_b_split",
  "set_variable",
  "set_field",
  "add_tag",
  "remove_tag",
  "enroll_sequence",
  "webhook",
  "ai",
  "handoff",
  "end",
]).annotate({
  identifier: "WorkflowNodeType",
  description: "Supported graph node types in a chat workflow.",
});

export const WorkflowTriggerConfigSchema = Schema.Struct({
  type: WorkflowTriggerTypeSchema,
  keywords: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120))).check(
      Schema.isMaxLength(50),
    ),
  ),
  matchMode: Schema.optionalKey(Schema.Literals(["contains", "exact", "starts_with", "regex"])),
  onlyFirstMessage: Schema.optionalKey(Schema.Boolean),
  referralRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  platforms: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(20))),
  socialAccountIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
  whatsappEventType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
}).annotate({ identifier: "WorkflowTriggerConfig" });

export const WorkflowNodeSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  type: WorkflowNodeTypeSchema,
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  config: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({ identifier: "WorkflowNode" });

export const WorkflowEdgeSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  source: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  target: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  branch: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({ identifier: "WorkflowEdge" });

export const WorkflowGraphSchema = Schema.Struct({
  trigger: WorkflowTriggerConfigSchema,
  nodes: Schema.Array(WorkflowNodeSchema).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  edges: Schema.Array(WorkflowEdgeSchema).check(Schema.isMaxLength(200)),
  cooldownHours: Schema.optionalKey(
    Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 720 })),
  ),
}).annotate({ identifier: "WorkflowGraph" });

export const WorkflowSpecInputSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  graph: WorkflowGraphSchema,
}).annotate({ identifier: "WorkflowSpecInput" });

export const CreateWorkflowBodySchema = Schema.Struct({
  ...WorkflowSpecInputSchema.fields,
  activate: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "CreateWorkflowBody" });

export const WorkflowSummarySchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  triggerType: WorkflowTriggerTypeSchema,
  status: WorkflowStatusSchema,
  version: Schema.Int,
  graph: WorkflowGraphSchema,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "WorkflowSummary" });

export const WorkflowPageSchema = Schema.Struct({
  items: Schema.Array(WorkflowSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "WorkflowPage" });

export const WorkflowVersionSummarySchema = Schema.Struct({
  version: Schema.Int,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  graph: WorkflowGraphSchema,
  createdAt: Schema.DateTimeUtc,
}).annotate({ identifier: "WorkflowVersionSummary" });

export const WorkflowVersionListSchema = Schema.Struct({
  workflowId: Schema.String,
  currentVersion: Schema.Int,
  versions: Schema.Array(WorkflowVersionSummarySchema),
}).annotate({ identifier: "WorkflowVersionList" });

export const DuplicateWorkflowBodySchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
}).annotate({ identifier: "DuplicateWorkflowBody" });

export const WorkflowRunInputSchema = Schema.Struct({
  contactId: Schema.String.check(Schema.isMaxLength(160)).pipe(Schema.NullOr, Schema.optionalKey),
  variables: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({ identifier: "WorkflowRunInput" });

export const WorkflowExecutionStatusSchema = Schema.Literals([
  "running",
  "waiting",
  "completed",
  "failed",
  "skipped",
]).annotate({ identifier: "WorkflowExecutionStatus" });

export const WorkflowExecutionSummarySchema = Schema.Struct({
  id: Schema.String,
  workflowId: Schema.String,
  workflowVersion: Schema.Int,
  triggerType: WorkflowTriggerTypeSchema,
  contactId: Schema.NullOr(Schema.String),
  status: WorkflowExecutionStatusSchema,
  testMode: Schema.Boolean,
  currentNodeId: Schema.NullOr(Schema.String),
  waitingKind: Schema.NullOr(Schema.Literals(["delay", "wait_for_reply"])),
  resumeAt: Schema.NullOr(Schema.DateTimeUtc),
  stepsExecuted: Schema.Int,
  errorCode: Schema.NullOr(Schema.String),
  startedAt: Schema.DateTimeUtc,
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "WorkflowExecutionSummary" });

export const WorkflowExecutionPageSchema = Schema.Struct({
  items: Schema.Array(WorkflowExecutionSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "WorkflowExecutionPage" });

export const WorkflowExecutionEventSchema = Schema.Struct({
  id: Schema.String,
  executionId: Schema.String,
  seq: Schema.Int,
  nodeId: Schema.String,
  nodeType: Schema.String,
  status: Schema.Literals(["entered", "succeeded", "waiting", "skipped", "failed"]),
  branch: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
  at: Schema.DateTimeUtc,
}).annotate({ identifier: "WorkflowExecutionEvent" });

export const WorkflowExecutionEventsSchema = Schema.Struct({
  executionId: Schema.String,
  events: Schema.Array(WorkflowExecutionEventSchema),
}).annotate({ identifier: "WorkflowExecutionEvents" });

const ifMatchHeaders = {
  ...commandHeaders,
  "if-match": Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(64)).annotate({
      description:
        'Optional optimistic concurrency version guard (e.g. `"2"`). Returns `412 VersionConflict` if stale.',
    }),
  ),
};

export class WorkflowsGroup extends HttpApiGroup.make("workflows")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        status: Schema.optionalKey(WorkflowStatusSchema),
        triggerType: Schema.optionalKey(WorkflowTriggerTypeSchema),
        ...pageQuery(maxWorkflowsPageSize),
      },
      success: WorkflowPageSchema,
      error: [...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List chat workflows",
        description:
          "Returns chat workflow graphs in the workspace, newest first. Also surfaced under `GET /api/v1/automations?kind=workflow`. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateWorkflowBodySchema,
      success: WorkflowSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, InvalidWorkflowGraph, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a chat workflow",
        description:
          "Creates a statically validated directed chat workflow graph (unique node/edge IDs, single trigger, full reachability, and platform-specific compliance guards). Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:workflowId", {
      headers: workspaceHeaders,
      params: { workflowId: Schema.String },
      success: WorkflowSummarySchema,
      error: [...workspaceErrors, WorkflowNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a chat workflow",
        description:
          "Returns a single chat workflow's graph, trigger config, lifecycle status, and current version. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/:workflowId", {
      headers: ifMatchHeaders,
      params: { workflowId: Schema.String },
      payload: WorkflowSpecInputSchema,
      success: WorkflowSummarySchema,
      error: [
        ...workspaceErrors,
        WorkflowNotFound,
        WorkflowActiveEditRefused,
        VersionConflict,
        InvalidWorkflowGraph,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a chat workflow graph",
        description:
          "Updates a `draft` or `paused` chat workflow graph, snapshots a new immutable version, and supports `If-Match` concurrency. Returns `409 WorkflowActiveEditRefused` while active. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:workflowId", {
      headers: commandHeaders,
      params: { workflowId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, WorkflowNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a chat workflow",
        description: "Deletes a chat workflow from the workspace. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("activate", "/:workflowId/activate", {
      headers: commandHeaders,
      params: { workflowId: Schema.String },
      success: WorkflowSummarySchema,
      error: [...workspaceErrors, WorkflowNotFound, InvalidWorkflowGraph],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Activate a chat workflow",
        description:
          "Activates a draft or paused chat workflow so matching triggers execute its graph. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("pause", "/:workflowId/pause", {
      headers: commandHeaders,
      params: { workflowId: Schema.String },
      success: WorkflowSummarySchema,
      error: [...workspaceErrors, WorkflowNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Pause a chat workflow",
        description:
          "Pauses an active chat workflow (required before editing its graph or restoring an earlier version). Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("duplicate", "/:workflowId/duplicate", {
      headers: commandHeaders,
      params: { workflowId: Schema.String },
      payload: DuplicateWorkflowBodySchema,
      success: WorkflowSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, WorkflowNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Duplicate a chat workflow",
        description:
          "Creates a new `draft` copy of an existing chat workflow graph with version 1. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listVersions", "/:workflowId/versions", {
      headers: workspaceHeaders,
      params: { workflowId: Schema.String },
      success: WorkflowVersionListSchema,
      error: [...workspaceErrors, WorkflowNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List workflow versions",
        description:
          "Returns all immutable version snapshots recorded for this chat workflow. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getVersion", "/:workflowId/versions/:version", {
      headers: workspaceHeaders,
      params: {
        workflowId: Schema.String,
        version: Schema.NumberFromString.pipe(
          Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
        ),
      },
      success: WorkflowVersionSummarySchema,
      error: [...workspaceErrors, WorkflowNotFound, WorkflowVersionNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a specific workflow version",
        description:
          "Returns a single historical version snapshot of this chat workflow. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("restoreVersion", "/:workflowId/versions/:version/restore", {
      headers: commandHeaders,
      params: {
        workflowId: Schema.String,
        version: Schema.NumberFromString.pipe(
          Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
        ),
      },
      success: WorkflowSummarySchema,
      error: [
        ...workspaceErrors,
        WorkflowNotFound,
        WorkflowActiveEditRefused,
        WorkflowVersionNotFound,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Restore a historical workflow version",
        description:
          "Restores a `draft` or `paused` chat workflow to an earlier version snapshot, creating a new latest version. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("runTest", "/:workflowId/executions", {
      headers: commandHeaders,
      params: { workflowId: Schema.String },
      payload: WorkflowRunInputSchema,
      success: WorkflowExecutionSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, WorkflowNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Run a manual test execution",
        description:
          "Dry-runs a chat workflow graph with supplied sample variables without sending external messages or mutating CRM records, recording a full node event timeline. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("trigger", "/:workflowId/trigger", {
      headers: commandHeaders,
      params: { workflowId: Schema.String },
      payload: WorkflowRunInputSchema,
      success: WorkflowExecutionSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, WorkflowNotFound],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Trigger a workflow via API",
          description:
            "Starts a live execution of a chat workflow (intended for `api_call` workflows), metering under `automationRuns` and emitting `workflow.run.*` webhooks. Needs automations:manage.",
        }),
      )
      .annotateMerge(
        notResent(
          "the run may have started and sent messages or called webhooks before the failure, and sending it again could start a second run.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("listExecutions", "/:workflowId/executions", {
      headers: workspaceHeaders,
      params: { workflowId: Schema.String },
      query: { ...pageQuery(maxWorkflowsPageSize) },
      success: WorkflowExecutionPageSchema,
      error: [...workspaceErrors, WorkflowNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List workflow executions",
        description:
          "Lists executions (live and test runs) of a chat workflow, newest first. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listExecutionEvents", "/:workflowId/executions/:executionId/events", {
      headers: workspaceHeaders,
      params: { workflowId: Schema.String, executionId: Schema.String },
      success: WorkflowExecutionEventsSchema,
      error: [...workspaceErrors, WorkflowNotFound, WorkflowExecutionNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get workflow execution event timeline",
        description:
          "Returns the chronological node-by-node execution timeline for a workflow run. Needs automations:read.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Directed graph chat workflows supporting 8 triggers, 16 core node types, variable interpolation, version history, dry-run testing, API triggers, and execution timelines.",
      externalDocs: docsLink("/peal-api/automations#workflows", "Chat workflows reference"),
      override: tagLabel("Workflows"),
    }),
  )
  .prefix("/api/v1/workflows") {}
