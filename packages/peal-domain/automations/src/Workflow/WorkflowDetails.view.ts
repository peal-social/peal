import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAutomations } from "../Permissions.ts";
import { foldWorkflow, Workflow, WorkflowState } from "./Workflow.aggregate.ts";
import { WorkflowNotFound } from "./Workflow.rejections.ts";

/** Live read view of one chat workflow including its full version history. */
export class WorkflowDetails extends Domain.View(
  "WorkflowDetails",
  {
    from: [Workflow],
    key: Workflow,
    state: WorkflowState,
    initial: { _tag: "Absent" },
    middleware: [Session],
    rejects: [MissingPermission, WorkflowNotFound],
    evolve: {
      WorkflowCreated: (s, e, { at, source }) => foldWorkflow.WorkflowCreated(s, e, source.id, at),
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
      "Reads one chat workflow's graph, status, current version, and version history. Needs automations:read.",
  },
) {}

export const WorkflowDetailsLive = WorkflowDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Present") {
        return yield* WorkflowNotFound.make({ workflowId: request.key.id });
      }
      yield* memberWith(readAutomations, state.workspaceId);
    }),
  ),
);
