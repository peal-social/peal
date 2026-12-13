import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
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
        switch (event._tag) {
          case "WorkflowCreated":
            yield* store.putWorkflow({
              workflowId: key.id,
              workspaceId: event.workspaceId,
              name: event.spec.name,
              description: event.spec.description ?? null,
              triggerType: event.spec.graph.trigger.type,
              status: event.status,
              version: event.version,
              spec: event.spec,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            });
            yield* index.put({
              automationId: autoId,
              workspaceId: event.workspaceId,
              kind: "workflow",
              name: event.spec.name,
              description: event.spec.description ?? null,
              status: event.status,
              version: event.version,
              eventType: null,
              scheduleInterval: null,
              spec: null,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            });
            break;
          case "WorkflowUpdated":
          case "WorkflowVersionRestored": {
            const existing = yield* store.getWorkflow(key.id);
            if (existing !== null) {
              yield* store.putWorkflow({
                ...existing,
                name: event.spec.name,
                description: event.spec.description ?? null,
                triggerType: event.spec.graph.trigger.type,
                version: event.version,
                spec: event.spec,
                updatedAt: envelope.at,
              });
              yield* index.put({
                automationId: autoId,
                workspaceId: existing.workspaceId,
                kind: "workflow",
                name: event.spec.name,
                description: event.spec.description ?? null,
                status: existing.status,
                version: event.version,
                eventType: null,
                scheduleInterval: null,
                spec: null,
                createdAt: existing.createdAt,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "WorkflowActivated": {
            const existing = yield* store.getWorkflow(key.id);
            if (existing !== null) {
              yield* store.putWorkflow({
                ...existing,
                status: "active",
                updatedAt: envelope.at,
              });
              yield* index.put({
                automationId: autoId,
                workspaceId: existing.workspaceId,
                kind: "workflow",
                name: existing.name,
                description: existing.description,
                status: "active",
                version: existing.version,
                eventType: null,
                scheduleInterval: null,
                spec: null,
                createdAt: existing.createdAt,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "WorkflowPaused": {
            const existing = yield* store.getWorkflow(key.id);
            if (existing !== null) {
              yield* store.putWorkflow({
                ...existing,
                status: "paused",
                updatedAt: envelope.at,
              });
              yield* index.put({
                automationId: autoId,
                workspaceId: existing.workspaceId,
                kind: "workflow",
                name: existing.name,
                description: existing.description,
                status: "paused",
                version: existing.version,
                eventType: null,
                scheduleInterval: null,
                spec: null,
                createdAt: existing.createdAt,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "WorkflowDeleted":
          case "WorkflowErased":
            yield* store.removeWorkflow(key.id);
            yield* index.remove(autoId);
            break;
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
