import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { VersionConflict } from "../Automation/VersionConflict.rejection.ts";
import { WorkflowId } from "./Workflow.id.ts";
import {
  InvalidWorkflowGraph,
  WorkflowActiveEditRefused,
  WorkflowNotFound,
  WorkflowVersionNotFound,
} from "./Workflow.rejections.ts";
import { WorkflowSpec } from "./WorkflowGraph.ts";

/** A workflow with this id already exists. */
export class WorkflowAlreadyExists extends Domain.Rejection(
  "WorkflowAlreadyExists",
  { workflowId: WorkflowId },
  {
    httpApiStatus: 409,
    description: "A chat workflow with this id already exists.",
  },
) {}

/** Recorded when a workspace creates a chat workflow (version 1). */
export class WorkflowCreated extends Domain.Event("WorkflowCreated", {
  workspaceId: WorkspaceId,
  spec: WorkflowSpec,
  status: Schema.Literals(["draft", "active"]),
  version: Schema.Int,
}) {}

/** Recorded when a draft or paused workflow graph is updated (creates immutable version snapshot). */
export class WorkflowUpdated extends Domain.Event("WorkflowUpdated", {
  spec: WorkflowSpec,
  version: Schema.Int,
}) {}

/** Recorded when a workflow transitions to active. */
export class WorkflowActivated extends Domain.Event("WorkflowActivated", {
  version: Schema.Int,
}) {}

/** Recorded when an active workflow transitions to paused. */
export class WorkflowPaused extends Domain.Event("WorkflowPaused", {
  version: Schema.Int,
}) {}

/** Recorded when a workflow restores an earlier historical version as a new latest version. */
export class WorkflowVersionRestored extends Domain.Event("WorkflowVersionRestored", {
  restoredFromVersion: Schema.Int,
  spec: WorkflowSpec,
  version: Schema.Int,
}) {}

/** Recorded when a workflow is deleted by a member. */
export class WorkflowDeleted extends Domain.Event("WorkflowDeleted", {}) {}

/** Recorded when a workflow is erased during workspace erasure. */
export class WorkflowErased extends Domain.Event("WorkflowErased", {}) {}

/** Create a new chat workflow in the workspace (always statically validated). */
export class CreateWorkflow extends Domain.Command(
  "CreateWorkflow",
  {
    middleware: [Session, Audited],
    input: {
      workflowId: WorkflowId,
      workspaceId: WorkspaceId,
      spec: WorkflowSpec,
      activate: Schema.optionalKey(Schema.Boolean),
    },
    events: [WorkflowCreated],
    rejects: [MissingPermission, WorkflowAlreadyExists, InvalidWorkflowGraph],
    reply: {
      workflowId: WorkflowId,
      status: Schema.Literals(["draft", "active"]),
      version: Schema.Int,
    },
  },
  {
    description: "Creates a statically validated chat workflow graph. Needs automations:manage.",
  },
) {}

/** Update a workflow graph (only allowed while `draft` or `paused`; supports `expectedVersion`). */
export class UpdateWorkflow extends Domain.Command(
  "UpdateWorkflow",
  {
    middleware: [Session, Audited],
    input: {
      workflowId: WorkflowId,
      workspaceId: WorkspaceId,
      spec: WorkflowSpec,
      expectedVersion: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    },
    events: [WorkflowUpdated],
    rejects: [
      MissingPermission,
      WorkflowNotFound,
      WorkflowActiveEditRefused,
      VersionConflict,
      InvalidWorkflowGraph,
    ],
    reply: {
      workflowId: WorkflowId,
      version: Schema.Int,
    },
  },
  {
    description:
      "Updates a draft or paused chat workflow graph and snapshots the new version. Needs automations:manage.",
  },
) {}

/** Activate a draft or paused chat workflow. */
export class ActivateWorkflow extends Domain.Command(
  "ActivateWorkflow",
  {
    middleware: [Session, Audited],
    input: {
      workflowId: WorkflowId,
      workspaceId: WorkspaceId,
    },
    events: [WorkflowActivated],
    rejects: [MissingPermission, WorkflowNotFound, InvalidWorkflowGraph],
    reply: {
      workflowId: WorkflowId,
      status: Schema.Literal("active"),
      version: Schema.Int,
    },
  },
  {
    description:
      "Activates a chat workflow so triggers execute its graph. Needs automations:manage.",
  },
) {}

/** Pause an active chat workflow (required before editing its graph). */
export class PauseWorkflow extends Domain.Command(
  "PauseWorkflow",
  {
    middleware: [Session, Audited],
    input: {
      workflowId: WorkflowId,
      workspaceId: WorkspaceId,
    },
    events: [WorkflowPaused],
    rejects: [MissingPermission, WorkflowNotFound],
    reply: {
      workflowId: WorkflowId,
      status: Schema.Literal("paused"),
      version: Schema.Int,
    },
  },
  {
    description: "Pauses an active chat workflow. Needs automations:manage.",
  },
) {}

/** Restore an earlier historical version of a workflow as the new latest version (only while `draft` or `paused`). */
export class RestoreWorkflowVersion extends Domain.Command(
  "RestoreWorkflowVersion",
  {
    middleware: [Session, Audited],
    input: {
      workflowId: WorkflowId,
      workspaceId: WorkspaceId,
      targetVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    },
    events: [WorkflowVersionRestored],
    rejects: [
      MissingPermission,
      WorkflowNotFound,
      WorkflowActiveEditRefused,
      WorkflowVersionNotFound,
    ],
    reply: {
      workflowId: WorkflowId,
      version: Schema.Int,
      restoredFromVersion: Schema.Int,
    },
  },
  {
    description:
      "Restores a previous version of a draft or paused chat workflow as a new version. Needs automations:manage.",
  },
) {}

/** Delete a chat workflow. */
export class DeleteWorkflow extends Domain.Command(
  "DeleteWorkflow",
  {
    middleware: [Session, Audited],
    input: {
      workflowId: WorkflowId,
      workspaceId: WorkspaceId,
    },
    events: [WorkflowDeleted],
    rejects: [MissingPermission, WorkflowNotFound],
    reply: {
      workflowId: WorkflowId,
    },
  },
  {
    description: "Deletes a chat workflow from the workspace. Needs automations:manage.",
  },
) {}

/** Internal command erasing a workflow during workspace erasure. */
export class EraseWorkflow extends Domain.Command(
  "EraseWorkflow",
  {
    input: {
      workflowId: WorkflowId,
      workspaceId: WorkspaceId,
    },
    events: [WorkflowErased],
  },
  {
    description: "Erases a chat workflow during workspace erasure.",
  },
) {}
