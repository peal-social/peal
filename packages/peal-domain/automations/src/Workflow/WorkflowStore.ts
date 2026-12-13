import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ExecutionId, WorkflowId } from "./Workflow.id.ts";
import { WorkflowSpec, WorkflowTriggerType } from "./WorkflowGraph.ts";

/** Indexed workflow summary & active lookup row. */
export const WorkflowRow = Schema.Struct({
  workflowId: WorkflowId,
  workspaceId: WorkspaceId,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  triggerType: WorkflowTriggerType,
  status: Schema.Literals(["draft", "active", "paused"]),
  version: Schema.Int,
  spec: WorkflowSpec,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type WorkflowRow = typeof WorkflowRow.Type;

/** Status of one workflow execution instance. */
export const WorkflowExecutionStatus = Schema.Literals([
  "running",
  "waiting",
  "completed",
  "failed",
  "skipped",
]);
export type WorkflowExecutionStatus = typeof WorkflowExecutionStatus.Type;

/** Persisted workflow execution state (supports pausing for `delay` and `wait_for_reply`). */
export const WorkflowExecutionRow = Schema.Struct({
  executionId: ExecutionId,
  workspaceId: WorkspaceId,
  workflowId: WorkflowId,
  workflowVersion: Schema.Int,
  triggerType: WorkflowTriggerType,
  contactId: Schema.NullOr(Schema.String),
  status: WorkflowExecutionStatus,
  testMode: Schema.Boolean,
  currentNodeId: Schema.NullOr(Schema.String),
  waitingKind: Schema.NullOr(Schema.Literals(["delay", "wait_for_reply"])),
  waitingSaveAs: Schema.NullOr(Schema.String),
  resumeAt: Schema.NullOr(Schema.DateTimeUtc),
  variables: Schema.Record(Schema.String, Schema.Unknown),
  stepsExecuted: Schema.Int,
  errorCode: Schema.NullOr(Schema.String),
  startedAt: Schema.DateTimeUtc,
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type WorkflowExecutionRow = typeof WorkflowExecutionRow.Type;

/** One step/node event in a workflow execution timeline (`GET .../executions/{executionId}/events`). */
export const WorkflowExecutionEventRow = Schema.Struct({
  eventId: Schema.String,
  executionId: ExecutionId,
  workspaceId: WorkspaceId,
  workflowId: WorkflowId,
  seq: Schema.Int,
  nodeId: Schema.String,
  nodeType: Schema.String,
  status: Schema.Literals(["entered", "succeeded", "waiting", "skipped", "failed"]),
  branch: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
  at: Schema.DateTimeUtc,
});
export type WorkflowExecutionEventRow = typeof WorkflowExecutionEventRow.Type;

/** Operational store for chat workflows, executions, wait/delay resumes, referral dedupe, and event timelines. */
export class WorkflowStore extends Context.Service<
  WorkflowStore,
  {
    readonly putWorkflow: (row: WorkflowRow) => Effect.Effect<void>;
    readonly getWorkflow: (workflowId: WorkflowId) => Effect.Effect<WorkflowRow | null>;
    readonly removeWorkflow: (workflowId: WorkflowId) => Effect.Effect<void>;
    readonly pageWorkflows: (args: {
      readonly workspaceId: WorkspaceId;
      readonly status: Option.Option<"draft" | "active" | "paused">;
      readonly triggerType: Option.Option<WorkflowTriggerType>;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<WorkflowRow>;
      readonly cursor: string | null;
    }>;
    readonly listActiveByTrigger: (
      workspaceId: WorkspaceId,
      triggerType: WorkflowTriggerType,
    ) => Effect.Effect<ReadonlyArray<WorkflowRow>>;
    readonly ofWorkspaceWorkflows: (
      workspaceId: WorkspaceId,
    ) => Effect.Effect<ReadonlyArray<WorkflowRow>>;

    readonly putExecution: (row: WorkflowExecutionRow) => Effect.Effect<void>;
    readonly getExecution: (executionId: ExecutionId) => Effect.Effect<WorkflowExecutionRow | null>;
    /**
     * Atomically transitions a `waiting` execution to `running` (clearing `waitingKind`,
     * `waitingSaveAs`, and `resumeAt`) and returns the claimed row, or `null` if another
     * worker already claimed it or the expected wait state no longer matches.
     */
    readonly claimWaitingExecution: (
      executionId: ExecutionId,
      expectedWaitingKind?: "delay" | "wait_for_reply",
      expected?: {
        readonly currentNodeId?: string;
        readonly stepsExecuted?: number;
      },
    ) => Effect.Effect<WorkflowExecutionRow | null>;
    readonly pageExecutions: (args: {
      readonly workspaceId: WorkspaceId;
      readonly workflowId: WorkflowId;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<WorkflowExecutionRow>;
      readonly cursor: string | null;
    }>;
    readonly listDueExecutions: (
      now: DateTime.Utc,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<WorkflowExecutionRow>>;
    readonly listWaitingForReply: (
      workspaceId: WorkspaceId,
      contactId: string,
    ) => Effect.Effect<ReadonlyArray<WorkflowExecutionRow>>;

    readonly appendExecutionEvent: (row: WorkflowExecutionEventRow) => Effect.Effect<void>;
    readonly listExecutionEvents: (
      executionId: ExecutionId,
    ) => Effect.Effect<ReadonlyArray<WorkflowExecutionEventRow>>;

    readonly lastReferralAt: (args: {
      readonly workflowId: WorkflowId;
      readonly contactId: string;
      readonly referralKey: string;
    }) => Effect.Effect<DateTime.Utc | null>;
    readonly markReferral: (args: {
      readonly workspaceId: WorkspaceId;
      readonly workflowId: WorkflowId;
      readonly contactId: string;
      readonly referralKey: string;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void>;

    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/WorkflowStore") {}

/** In-memory `WorkflowStore` for stories, tests, and local development. */
export const MemoryWorkflowStore = Layer.sync(WorkflowStore, () => {
  const workflows = new Map<string, WorkflowRow>();
  const executions = new Map<string, WorkflowExecutionRow>();
  const events = new Map<string, Array<WorkflowExecutionEventRow>>();
  const referrals = new Map<
    string,
    { readonly workspaceId: WorkspaceId; readonly at: DateTime.Utc }
  >();

  const sortWf = (a: WorkflowRow, b: WorkflowRow) =>
    DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt) ||
    b.workflowId.localeCompare(a.workflowId);

  const sortExec = (a: WorkflowExecutionRow, b: WorkflowExecutionRow) =>
    DateTime.toEpochMillis(b.startedAt) - DateTime.toEpochMillis(a.startedAt) ||
    b.executionId.localeCompare(a.executionId);

  const slicePage = <T>(
    sorted: ReadonlyArray<T>,
    idOf: (row: T) => string,
    after: Option.Option<string>,
    take: number,
  ) => {
    const start = Option.match(after, {
      onNone: () => 0,
      onSome: (cursor) => {
        const idx = sorted.findIndex((row) => idOf(row) === cursor);
        return idx === -1 ? sorted.length : idx + 1;
      },
    });
    const slice = sorted.slice(start, start + take + 1);
    const entries = slice.slice(0, take);
    const last = entries.at(-1);
    return {
      entries,
      cursor: slice.length > take && last !== undefined ? idOf(last) : null,
    };
  };

  return WorkflowStore.of({
    putWorkflow: (row) => Effect.sync(() => void workflows.set(row.workflowId, row)),
    getWorkflow: (workflowId) => Effect.sync(() => workflows.get(workflowId) ?? null),
    removeWorkflow: (workflowId) => Effect.sync(() => void workflows.delete(workflowId)),
    pageWorkflows: ({ workspaceId, status, triggerType, after, take }) =>
      Effect.sync(() =>
        slicePage(
          [...workflows.values()]
            .filter(
              (row) =>
                row.workspaceId === workspaceId &&
                (Option.isNone(status) || row.status === status.value) &&
                (Option.isNone(triggerType) || row.triggerType === triggerType.value),
            )
            .toSorted(sortWf),
          (row) => row.workflowId,
          after,
          take,
        ),
      ),
    listActiveByTrigger: (workspaceId, triggerType) =>
      Effect.sync(() =>
        [...workflows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              row.status === "active" &&
              row.triggerType === triggerType,
          )
          .toSorted(sortWf),
      ),
    ofWorkspaceWorkflows: (workspaceId) =>
      Effect.sync(() =>
        [...workflows.values()].filter((row) => row.workspaceId === workspaceId).toSorted(sortWf),
      ),
    putExecution: (row) => Effect.sync(() => void executions.set(row.executionId, row)),
    getExecution: (executionId) => Effect.sync(() => executions.get(executionId) ?? null),
    claimWaitingExecution: (executionId, expectedWaitingKind, expected) =>
      Effect.sync(() => {
        const current = executions.get(executionId);
        if (current === undefined || current.status !== "waiting") return null;
        if (expectedWaitingKind !== undefined && current.waitingKind !== expectedWaitingKind) {
          return null;
        }
        if (
          expected?.currentNodeId !== undefined &&
          current.currentNodeId !== expected.currentNodeId
        ) {
          return null;
        }
        if (
          expected?.stepsExecuted !== undefined &&
          current.stepsExecuted !== expected.stepsExecuted
        ) {
          return null;
        }
        const claimed: WorkflowExecutionRow = {
          ...current,
          status: "running",
          waitingKind: null,
          waitingSaveAs: null,
          resumeAt: null,
        };
        executions.set(executionId, claimed);
        return claimed;
      }),
    pageExecutions: ({ workspaceId, workflowId, after, take }) =>
      Effect.sync(() =>
        slicePage(
          [...executions.values()]
            .filter((row) => row.workspaceId === workspaceId && row.workflowId === workflowId)
            .toSorted(sortExec),
          (row) => row.executionId,
          after,
          take,
        ),
      ),
    listDueExecutions: (now, limit) =>
      Effect.sync(() => {
        const nowMs = DateTime.toEpochMillis(now);
        return [...executions.values()]
          .filter(
            (row) =>
              row.status === "waiting" &&
              row.resumeAt !== null &&
              DateTime.toEpochMillis(row.resumeAt) <= nowMs,
          )
          .toSorted(
            (a, b) => DateTime.toEpochMillis(a.resumeAt!) - DateTime.toEpochMillis(b.resumeAt!),
          )
          .slice(0, limit);
      }),
    listWaitingForReply: (workspaceId, contactId) =>
      Effect.sync(() =>
        [...executions.values()].filter(
          (row) =>
            row.workspaceId === workspaceId &&
            row.contactId === contactId &&
            row.status === "waiting" &&
            row.waitingKind === "wait_for_reply",
        ),
      ),
    appendExecutionEvent: (row) =>
      Effect.sync(() => {
        const list = events.get(row.executionId) ?? [];
        if (!list.some((existing) => existing.eventId === row.eventId)) {
          list.push(row);
          events.set(row.executionId, list);
        }
      }),
    listExecutionEvents: (executionId) =>
      Effect.sync(() => [...(events.get(executionId) ?? [])].toSorted((a, b) => a.seq - b.seq)),
    lastReferralAt: ({ workflowId, contactId, referralKey }) =>
      Effect.sync(() => referrals.get(`${workflowId}:${contactId}:${referralKey}`)?.at ?? null),
    markReferral: ({ workspaceId, workflowId, contactId, referralKey, at }) =>
      Effect.sync(
        () => void referrals.set(`${workflowId}:${contactId}:${referralKey}`, { workspaceId, at }),
      ),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [id, row] of workflows) {
          if (row.workspaceId === workspaceId) workflows.delete(id);
        }
        for (const [id, row] of executions) {
          if (row.workspaceId === workspaceId) {
            executions.delete(id);
            events.delete(id);
          }
        }
        for (const [key, entry] of referrals) {
          if (entry.workspaceId === workspaceId) referrals.delete(key);
        }
      }),
  });
});
