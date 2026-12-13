import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  IdempotencyKeyReused,
  InvalidRequest,
  InvalidWorkflowGraph,
  VersionConflict,
  WorkflowActiveEditRefused,
  WorkflowExecutionNotFound,
  WorkflowNotFound,
  WorkflowVersionNotFound,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import {
  defaultWorkflowsPageSize,
  type WorkflowExecutionEventSchema,
  type WorkflowExecutionSummarySchema,
  type WorkflowSummarySchema,
  type WorkflowVersionSummarySchema,
} from "peal-contract/WorkflowsGroup";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { ExecutionId, WorkflowId } from "peal-domain-automations/Workflow/Workflow.id";
import { WorkflowSpec } from "peal-domain-automations/Workflow/WorkflowGraph";
import {
  type WorkflowExecutionEventRow,
  type WorkflowExecutionRow,
  type WorkflowRow,
  WorkflowStore,
} from "peal-domain-automations/Workflow/WorkflowStore";
import { executeWorkflowDirectly } from "peal-domain-automations/WorkflowEngine";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicWorkflow = typeof WorkflowSummarySchema.Type;
type PublicWorkflowVersion = typeof WorkflowVersionSummarySchema.Type;
type PublicWorkflowExecution = typeof WorkflowExecutionSummarySchema.Type;
type PublicWorkflowExecutionEvent = typeof WorkflowExecutionEventSchema.Type;

const decodeSpec = Schema.decodeUnknownEffect(WorkflowSpec);

const parseIfMatchVersion = (
  raw: string | undefined,
): Effect.Effect<number | undefined, InvalidRequest> => {
  if (raw === undefined || raw.trim() === "") return Effect.undefined;
  const cleaned = raw.trim().replace(/^W\//iu, "").replaceAll('"', "");
  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return Effect.fail(
      InvalidRequest.make({
        field: "headers.if-match",
        issues: [
          {
            path: ["headers", "if-match"],
            message: "If-Match must be a positive integer version.",
          },
        ],
      }),
    );
  }
  return Effect.succeed(parsed);
};

const toPublicWorkflow = (row: {
  readonly workflowId: string;
  readonly spec: WorkflowSpec;
  readonly status: "draft" | "active" | "paused";
  readonly version: number;
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
}): PublicWorkflow => ({
  id: row.workflowId,
  name: row.spec.name,
  description: row.spec.description ?? null,
  triggerType: row.spec.graph.trigger.type,
  status: row.status,
  version: row.version,
  graph: row.spec.graph,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toPublicWorkflowFromRow = (row: WorkflowRow): PublicWorkflow => toPublicWorkflow(row);

const toPublicVersion = (v: {
  readonly version: number;
  readonly spec: WorkflowSpec;
  readonly createdAt: DateTime.Utc;
}): PublicWorkflowVersion => ({
  version: v.version,
  name: v.spec.name,
  description: v.spec.description ?? null,
  graph: v.spec.graph,
  createdAt: v.createdAt,
});

const toPublicExecution = (row: WorkflowExecutionRow): PublicWorkflowExecution => ({
  id: row.executionId,
  workflowId: row.workflowId,
  workflowVersion: row.workflowVersion,
  triggerType: row.triggerType,
  contactId: row.contactId,
  status: row.status,
  testMode: row.testMode,
  currentNodeId: row.currentNodeId,
  waitingKind: row.waitingKind,
  resumeAt: row.resumeAt,
  stepsExecuted: row.stepsExecuted,
  errorCode: row.errorCode,
  startedAt: row.startedAt,
  finishedAt: row.finishedAt,
});

const toPublicEvent = (row: WorkflowExecutionEventRow): PublicWorkflowExecutionEvent => ({
  id: row.eventId,
  executionId: row.executionId,
  seq: row.seq,
  nodeId: row.nodeId,
  nodeType: row.nodeType,
  status: row.status,
  branch: row.branch,
  detail: row.detail,
  at: row.at,
});

/** Public REST handlers for `/api/v1/workflows`. */
export const WorkflowsGroupLive = HttpApiBuilder.group(PublicApi, "workflows", (handlers) =>
  Effect.gen(function* () {
    const automations = yield* AutomationsApi.Client;
    const wfStore = yield* WorkflowStore;

    const readWorkflow = (
      workflowId: string,
      asCaller: { readonly headers: Record<string, string> },
    ) =>
      automations.WorkflowDetails.get(WorkflowId.make(workflowId), asCaller).pipe(
        answer({ WorkflowNotFound }),
        Effect.filterOrFail(
          (state) => state !== null && state._tag === "Present",
          () => WorkflowNotFound.make({ workflowId }),
        ),
      );

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const page = yield* automations
            .ListWorkflows(
              {
                ...(query.status === undefined ? {} : { status: query.status }),
                ...(query.triggerType === undefined ? {} : { triggerType: query.triggerType }),
              },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicWorkflowFromRow),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const { activate, ...specInput } = payload;
          const spec = yield* decodeSpec(specInput).pipe(Effect.orDie);
          const { commandId, idOf } = yield* idempotency(
            workspaceId,
            "workflows.create",
            headers["idempotency-key"],
            payload,
          );
          const workflowId = WorkflowId.make(`wf_${yield* idOf("workflow")}`);
          yield* automations
            .CreateWorkflow(
              {
                workflowId,
                workspaceId,
                spec,
                ...(activate === undefined ? {} : { activate }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                InvalidWorkflowGraph,
                WorkflowAlreadyExists: () => IdempotencyKeyReused.make({}),
              }),
            );
          const created = yield* readWorkflow(workflowId, asCaller).pipe(Effect.orDie);

          return toPublicWorkflow(created);
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readWorkflow(params.workflowId, asCaller);

          return toPublicWorkflow(details);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const expectedVersion = yield* parseIfMatchVersion(headers["if-match"]);
          const spec = yield* decodeSpec(payload).pipe(Effect.orDie);
          const workflowId = WorkflowId.make(params.workflowId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "workflows.update",
            headers["idempotency-key"],
            { workflowId, expectedVersion, payload },
            workflowId,
          );
          yield* automations
            .UpdateWorkflow(
              {
                workflowId,
                workspaceId,
                spec,
                ...(expectedVersion === undefined ? {} : { expectedVersion }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                WorkflowNotFound,
                WorkflowActiveEditRefused,
                VersionConflict,
                InvalidWorkflowGraph,
              }),
            );
          const updated = yield* readWorkflow(workflowId, asCaller);

          return toPublicWorkflow(updated);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const workflowId = WorkflowId.make(params.workflowId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "workflows.delete",
            headers["idempotency-key"],
            { workflowId },
            workflowId,
          );
          yield* automations
            .DeleteWorkflow(
              { workflowId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ WorkflowNotFound }));
        }),
      )
      .handle(
        "activate",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const workflowId = WorkflowId.make(params.workflowId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "workflows.activate",
            headers["idempotency-key"],
            { workflowId },
            workflowId,
          );
          yield* automations
            .ActivateWorkflow(
              { workflowId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ WorkflowNotFound, InvalidWorkflowGraph }));
          const details = yield* readWorkflow(workflowId, asCaller);

          return toPublicWorkflow(details);
        }),
      )
      .handle(
        "pause",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const workflowId = WorkflowId.make(params.workflowId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "workflows.pause",
            headers["idempotency-key"],
            { workflowId },
            workflowId,
          );
          yield* automations
            .PauseWorkflow(
              { workflowId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ WorkflowNotFound }));
          const details = yield* readWorkflow(workflowId, asCaller);

          return toPublicWorkflow(details);
        }),
      )
      .handle(
        "duplicate",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const source = yield* readWorkflow(params.workflowId, asCaller);
          const copySpec: WorkflowSpec = {
            ...source.spec,
            name: payload.name ?? `${source.spec.name} (Copy)`,
          };
          const { commandId, idOf } = yield* idempotency(
            workspaceId,
            "workflows.duplicate",
            headers["idempotency-key"],
            { sourceId: params.workflowId, name: copySpec.name },
            params.workflowId,
          );
          const workflowId = WorkflowId.make(`wf_${yield* idOf("workflow")}`);
          yield* automations
            .CreateWorkflow(
              {
                workflowId,
                workspaceId,
                spec: copySpec,
                activate: false,
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                WorkflowAlreadyExists: () => IdempotencyKeyReused.make({}),
              }),
            );
          const created = yield* readWorkflow(workflowId, asCaller).pipe(Effect.orDie);

          return toPublicWorkflow(created);
        }),
      )
      .handle(
        "listVersions",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readWorkflow(params.workflowId, asCaller);

          return {
            workflowId: details.workflowId,
            currentVersion: details.version,
            versions: details.versions.map(toPublicVersion),
          };
        }),
      )
      .handle(
        "getVersion",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readWorkflow(params.workflowId, asCaller);
          const found = details.versions.find((v) => v.version === params.version);
          if (found === undefined) {
            return yield* WorkflowVersionNotFound.make({
              workflowId: details.workflowId,
              version: params.version,
            });
          }

          return toPublicVersion(found);
        }),
      )
      .handle(
        "restoreVersion",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const workflowId = WorkflowId.make(params.workflowId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "workflows.restore",
            headers["idempotency-key"],
            { workflowId, version: params.version },
            `${workflowId}:${params.version}`,
          );
          yield* automations
            .RestoreWorkflowVersion(
              { workflowId, workspaceId, targetVersion: params.version },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                WorkflowNotFound,
                WorkflowActiveEditRefused,
                WorkflowVersionNotFound,
              }),
            );
          const updated = yield* readWorkflow(workflowId, asCaller);

          return toPublicWorkflow(updated);
        }),
      )
      .handle(
        "runTest",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readWorkflow(params.workflowId, asCaller);
          const now = yield* DateTime.now;
          const { idOf } = yield* idempotency(
            workspaceId,
            "workflows.test",
            headers["idempotency-key"],
            {
              workflowId: details.workflowId,
              payload,
              at: DateTime.toEpochMillis(now),
            },
            details.workflowId,
          );
          const executionId = ExecutionId.make(`wfx_${yield* idOf("execution")}`);
          const row: WorkflowRow = {
            workflowId: details.workflowId,
            workspaceId: details.workspaceId,
            name: details.spec.name,
            description: details.spec.description ?? null,
            triggerType: details.spec.graph.trigger.type,
            status: details.status,
            version: details.version,
            spec: details.spec,
            createdAt: details.createdAt,
            updatedAt: details.updatedAt,
          };
          const exec = yield* executeWorkflowDirectly({
            workflow: row,
            executionId,
            contactId: payload.contactId ?? null,
            testMode: true,
            now,
            ...(payload.variables === undefined ? {} : { variables: payload.variables }),
          });

          return toPublicExecution(exec);
        }),
      )
      .handle(
        "trigger",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readWorkflow(params.workflowId, asCaller);
          const now = yield* DateTime.now;
          const { idOf } = yield* idempotency(
            workspaceId,
            "workflows.trigger",
            headers["idempotency-key"],
            { workflowId: details.workflowId, payload, at: DateTime.toEpochMillis(now) },
            details.workflowId,
          );
          const executionId = ExecutionId.make(`wfx_${yield* idOf("execution")}`);
          const row: WorkflowRow = {
            workflowId: details.workflowId,
            workspaceId: details.workspaceId,
            name: details.spec.name,
            description: details.spec.description ?? null,
            triggerType: details.spec.graph.trigger.type,
            status: details.status,
            version: details.version,
            spec: details.spec,
            createdAt: details.createdAt,
            updatedAt: details.updatedAt,
          };
          const exec = yield* executeWorkflowDirectly({
            workflow: row,
            executionId,
            contactId: payload.contactId ?? null,
            testMode: false,
            now,
            ...(payload.variables === undefined ? {} : { variables: payload.variables }),
          });

          return toPublicExecution(exec);
        }),
      )
      .handle(
        "listExecutions",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readWorkflow(params.workflowId, asCaller);
          const page = yield* wfStore.pageExecutions({
            workspaceId,
            workflowId: details.workflowId,
            after: Option.fromNullishOr(query.cursor),
            take: query.limit ?? defaultWorkflowsPageSize,
          });

          return {
            items: page.entries.map(toPublicExecution),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "listExecutionEvents",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readWorkflow(params.workflowId, asCaller);
          const executionId = ExecutionId.make(params.executionId);
          const exec = yield* wfStore.getExecution(executionId);
          if (
            exec === null ||
            exec.workspaceId !== workspaceId ||
            exec.workflowId !== details.workflowId
          ) {
            return yield* WorkflowExecutionNotFound.make({
              workflowId: details.workflowId,
              executionId,
            });
          }
          const events = yield* wfStore.listExecutionEvents(executionId);

          return {
            executionId,
            events: events.map(toPublicEvent),
          };
        }),
      );
  }),
);
