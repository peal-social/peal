import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { VersionConflict } from "../Automation/VersionConflict.rejection.ts";
import { manageAutomations } from "../Permissions.ts";
import {
  ActivateWorkflow,
  CreateWorkflow,
  DeleteWorkflow,
  EraseWorkflow,
  PauseWorkflow,
  RestoreWorkflowVersion,
  UpdateWorkflow,
  WorkflowActivated,
  WorkflowAlreadyExists,
  WorkflowCreated,
  WorkflowDeleted,
  WorkflowErased,
  WorkflowPaused,
  WorkflowUpdated,
  WorkflowVersionRestored,
} from "./Workflow.commands.ts";
import { WorkflowId } from "./Workflow.id.ts";
import {
  InvalidWorkflowGraph,
  WorkflowActiveEditRefused,
  WorkflowNotFound,
  WorkflowVersionNotFound,
} from "./Workflow.rejections.ts";
import { validateWorkflowGraph, WorkflowSpec } from "./WorkflowGraph.ts";

/** Historical version snapshot kept on the `Workflow` aggregate. */
export const WorkflowVersionSnapshot = Schema.Struct({
  version: Schema.Int,
  spec: WorkflowSpec,
  createdAt: Schema.DateTimeUtc,
});
export type WorkflowVersionSnapshot = typeof WorkflowVersionSnapshot.Type;

/** Internal state of the `Workflow` aggregate. */
export const WorkflowState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Present", {
    workflowId: WorkflowId,
    workspaceId: WorkspaceId,
    spec: WorkflowSpec,
    status: Schema.Literals(["draft", "active", "paused"]),
    version: Schema.Int,
    versions: Schema.Array(WorkflowVersionSnapshot),
    createdAt: Schema.DateTimeUtc,
    updatedAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Deleted", {}),
]);
export type WorkflowState = typeof WorkflowState.Type;

/** Pure state fold shared by `Workflow` aggregate and `WorkflowDetails` view. */
export const foldWorkflow = {
  WorkflowCreated: (
    _s: WorkflowState,
    e: WorkflowCreated,
    workflowId: WorkflowId,
    at: DateTime.Utc,
  ): WorkflowState => ({
    _tag: "Present",
    workflowId,
    workspaceId: e.workspaceId,
    spec: e.spec,
    status: e.status,
    version: e.version,
    versions: [{ version: e.version, spec: e.spec, createdAt: at }],
    createdAt: at,
    updatedAt: at,
  }),
  WorkflowUpdated: (s: WorkflowState, e: WorkflowUpdated, at: DateTime.Utc): WorkflowState =>
    s._tag === "Present"
      ? {
          ...s,
          spec: e.spec,
          version: e.version,
          versions: [...s.versions, { version: e.version, spec: e.spec, createdAt: at }],
          updatedAt: at,
        }
      : s,
  WorkflowActivated: (s: WorkflowState, _e: WorkflowActivated, at: DateTime.Utc): WorkflowState =>
    s._tag === "Present" ? { ...s, status: "active", updatedAt: at } : s,
  WorkflowPaused: (s: WorkflowState, _e: WorkflowPaused, at: DateTime.Utc): WorkflowState =>
    s._tag === "Present" ? { ...s, status: "paused", updatedAt: at } : s,
  WorkflowVersionRestored: (
    s: WorkflowState,
    e: WorkflowVersionRestored,
    at: DateTime.Utc,
  ): WorkflowState =>
    s._tag === "Present"
      ? {
          ...s,
          spec: e.spec,
          version: e.version,
          versions: [...s.versions, { version: e.version, spec: e.spec, createdAt: at }],
          updatedAt: at,
        }
      : s,
  WorkflowDeleted: (): WorkflowState => ({ _tag: "Deleted" }),
  WorkflowErased: (): WorkflowState => ({ _tag: "Absent" }),
};

/** Chat workflow aggregate enforcing lifecycle edit guards, static graph validation, and version history. */
export class Workflow extends Domain.Aggregate(
  "Workflow",
  {
    id: WorkflowId,
    state: WorkflowState,
    initial: { _tag: "Absent" },
    commands: [
      CreateWorkflow,
      UpdateWorkflow,
      ActivateWorkflow,
      PauseWorkflow,
      RestoreWorkflowVersion,
      DeleteWorkflow,
      EraseWorkflow,
    ],
    keyOf: (cmd) => cmd.workflowId,
    decide: {
      CreateWorkflow: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Absent") {
          return yield* WorkflowAlreadyExists.make({ workflowId: cmd.workflowId });
        }
        const violations = validateWorkflowGraph(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidWorkflowGraph.make({ violations: [...violations] });
        }

        return [
          WorkflowCreated.make({
            workspaceId: cmd.workspaceId,
            spec: cmd.spec,
            status: cmd.activate === true ? "active" : "draft",
            version: 1,
          }),
        ];
      }),
      UpdateWorkflow: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* WorkflowNotFound.make({ workflowId: cmd.workflowId });
        }
        if (s.status === "active") {
          return yield* WorkflowActiveEditRefused.make({ workflowId: cmd.workflowId });
        }
        if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== s.version) {
          return yield* VersionConflict.make({
            expected: cmd.expectedVersion,
            actual: s.version,
          });
        }
        const violations = validateWorkflowGraph(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidWorkflowGraph.make({ violations: [...violations] });
        }

        return [
          WorkflowUpdated.make({
            spec: cmd.spec,
            version: s.version + 1,
          }),
        ];
      }),
      ActivateWorkflow: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* WorkflowNotFound.make({ workflowId: cmd.workflowId });
        }
        if (s.status === "active") return [];
        const violations = validateWorkflowGraph(s.spec);
        if (violations.length > 0) {
          return yield* InvalidWorkflowGraph.make({ violations: [...violations] });
        }

        return [WorkflowActivated.make({ version: s.version })];
      }),
      PauseWorkflow: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* WorkflowNotFound.make({ workflowId: cmd.workflowId });
        }

        if (s.status === "paused") return [];
        return [WorkflowPaused.make({ version: s.version })];
      }),
      RestoreWorkflowVersion: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* WorkflowNotFound.make({ workflowId: cmd.workflowId });
        }
        if (s.status === "active") {
          return yield* WorkflowActiveEditRefused.make({ workflowId: cmd.workflowId });
        }
        const target = s.versions.find((v) => v.version === cmd.targetVersion);
        if (target === undefined) {
          return yield* WorkflowVersionNotFound.make({
            workflowId: cmd.workflowId,
            version: cmd.targetVersion,
          });
        }

        return [
          WorkflowVersionRestored.make({
            restoredFromVersion: cmd.targetVersion,
            spec: target.spec,
            version: s.version + 1,
          }),
        ];
      }),
      DeleteWorkflow: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* WorkflowNotFound.make({ workflowId: cmd.workflowId });
        }

        return [WorkflowDeleted.make()];
      }),
      EraseWorkflow: (s, cmd) =>
        Effect.succeed(
          s._tag === "Present" && s.workspaceId === cmd.workspaceId ? [WorkflowErased.make()] : [],
        ),
    },
    reply: {
      CreateWorkflow: (s) => ({
        workflowId: s._tag === "Present" ? s.workflowId : WorkflowId.make("unknown"),
        status:
          s._tag === "Present" && s.status === "active" ? ("active" as const) : ("draft" as const),
        version: s._tag === "Present" ? s.version : 1,
      }),
      UpdateWorkflow: (s) => ({
        workflowId: s._tag === "Present" ? s.workflowId : WorkflowId.make("unknown"),
        version: s._tag === "Present" ? s.version : 1,
      }),
      ActivateWorkflow: (s) => ({
        workflowId: s._tag === "Present" ? s.workflowId : WorkflowId.make("unknown"),
        status: "active" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
      PauseWorkflow: (s) => ({
        workflowId: s._tag === "Present" ? s.workflowId : WorkflowId.make("unknown"),
        status: "paused" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
      RestoreWorkflowVersion: (s, events) => {
        const restored = events.find((e) => e._tag === "WorkflowVersionRestored");
        return {
          workflowId: s._tag === "Present" ? s.workflowId : WorkflowId.make("unknown"),
          version: s._tag === "Present" ? s.version : 1,
          restoredFromVersion: restored?.restoredFromVersion ?? 1,
        };
      },
      DeleteWorkflow: () => ({ workflowId: WorkflowId.make("deleted") }),
    },
    evolve: {
      WorkflowCreated: (s, e, { at, id }) => foldWorkflow.WorkflowCreated(s, e, id, at),
      WorkflowUpdated: (s, e, { at }) => foldWorkflow.WorkflowUpdated(s, e, at),
      WorkflowActivated: (s, e, { at }) => foldWorkflow.WorkflowActivated(s, e, at),
      WorkflowPaused: (s, e, { at }) => foldWorkflow.WorkflowPaused(s, e, at),
      WorkflowVersionRestored: (s, e, { at }) => foldWorkflow.WorkflowVersionRestored(s, e, at),
      WorkflowDeleted: () => foldWorkflow.WorkflowDeleted(),
      WorkflowErased: () => foldWorkflow.WorkflowErased(),
    },
  },
  {
    description:
      "Manages chat workflow directed graphs with lifecycle edit locks, static validation, and immutable version snapshots.",
  },
) {}
