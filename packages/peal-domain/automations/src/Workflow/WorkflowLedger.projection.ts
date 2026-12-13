import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AutomationIndex } from "../Automation/AutomationIndex.ts";
import { Workflow } from "./Workflow.aggregate.ts";
import {
  WorkflowActivated,
  WorkflowCreated,
  WorkflowDeleted,
  WorkflowErased,
  WorkflowPaused,
  WorkflowUpdated,
  WorkflowVersionRestored,
} from "./Workflow.commands.ts";
import { WorkflowStore } from "./WorkflowStore.ts";

/** Projection mirroring `Workflow` lifecycle events into `WorkflowStore` and unified `AutomationIndex`. */
export class WorkflowLedger extends Domain.Projection(
  "WorkflowLedger",
  {
    from: [Workflow],
    key: Workflow,
    on: [
      WorkflowCreated,
      WorkflowUpdated,
      WorkflowActivated,
      WorkflowPaused,
      WorkflowVersionRestored,
      WorkflowDeleted,
      WorkflowErased,
    ],
  },
  {
    description:
      "Maintains queryable chat workflows store and surfaces workflows in /api/v1/automations?kind=workflow.",
  },
) {}

export const WorkflowLedgerLive = WorkflowLedger.toLayer(
  Effect.gen(function* () {
    const store = yield* WorkflowStore;
    const index = yield* AutomationIndex;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        const autoId = AutomationId.make(key.id);
        const removeWorkflow = () =>
          store.removeWorkflow(key.id).pipe(Effect.andThen(index.remove(autoId)));
        const updateWorkflow = (updated: WorkflowUpdated | WorkflowVersionRestored) =>
          store.getWorkflow(key.id).pipe(
            Effect.flatMap((existing) =>
              existing === null
                ? Effect.void
                : store
                    .putWorkflow({
                      ...existing,
                      name: updated.spec.name,
                      description: updated.spec.description ?? null,
                      triggerType: updated.spec.graph.trigger.type,
                      version: updated.version,
                      spec: updated.spec,
                      updatedAt: envelope.at,
                    })
                    .pipe(
                      Effect.andThen(
                        index.put({
                          automationId: autoId,
                          workspaceId: existing.workspaceId,
                          kind: "workflow",
                          name: updated.spec.name,
                          description: updated.spec.description ?? null,
                          status: existing.status,
                          version: updated.version,
                          eventType: null,
                          scheduleInterval: null,
                          spec: null,
                          createdAt: existing.createdAt,
                          updatedAt: envelope.at,
                        }),
                      ),
                    ),
            ),
          );
        const setWorkflowStatus = (status: "active" | "paused") =>
          store.getWorkflow(key.id).pipe(
            Effect.flatMap((existing) =>
              existing === null
                ? Effect.void
                : store
                    .putWorkflow({
                      ...existing,
                      status,
                      updatedAt: envelope.at,
                    })
                    .pipe(
                      Effect.andThen(
                        index.put({
                          automationId: autoId,
                          workspaceId: existing.workspaceId,
                          kind: "workflow",
                          name: existing.name,
                          description: existing.description,
                          status,
                          version: existing.version,
                          eventType: null,
                          scheduleInterval: null,
                          spec: null,
                          createdAt: existing.createdAt,
                          updatedAt: envelope.at,
                        }),
                      ),
                    ),
            ),
          );
        yield* Match.valueTags(event, {
          WorkflowCreated: (created) =>
            store
              .putWorkflow({
                workflowId: key.id,
                workspaceId: created.workspaceId,
                name: created.spec.name,
                description: created.spec.description ?? null,
                triggerType: created.spec.graph.trigger.type,
                status: created.status,
                version: created.version,
                spec: created.spec,
                createdAt: envelope.at,
                updatedAt: envelope.at,
              })
              .pipe(
                Effect.andThen(
                  index.put({
                    automationId: autoId,
                    workspaceId: created.workspaceId,
                    kind: "workflow",
                    name: created.spec.name,
                    description: created.spec.description ?? null,
                    status: created.status,
                    version: created.version,
                    eventType: null,
                    scheduleInterval: null,
                    spec: null,
                    createdAt: envelope.at,
                    updatedAt: envelope.at,
                  }),
                ),
              ),
          WorkflowUpdated: updateWorkflow,
          WorkflowVersionRestored: updateWorkflow,
          WorkflowActivated: () => setWorkflowStatus("active"),
          WorkflowPaused: () => setWorkflowStatus("paused"),
          WorkflowDeleted: removeWorkflow,
          WorkflowErased: removeWorkflow,
        });
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
