import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AutomationActivated } from "./ActivateAutomation.command.ts";
import { Automation } from "./Automation.aggregate.ts";
import { AutomationIndex } from "./AutomationIndex.ts";
import { AutomationCreated } from "./CreateAutomation.command.ts";
import { AutomationDeleted } from "./DeleteAutomation.command.ts";
import { AutomationErased } from "./EraseAutomation.command.ts";
import { AutomationPaused } from "./PauseAutomation.command.ts";
import { AutomationUpdated } from "./UpdateAutomation.command.ts";

/** Projection mirroring `Automation` lifecycle events into `AutomationIndex`. */
export class AutomationLedger extends Domain.Projection(
  "AutomationLedger",
  {
    from: [Automation],
    key: Automation,
    on: [
      AutomationCreated,
      AutomationUpdated,
      AutomationActivated,
      AutomationPaused,
      AutomationDeleted,
      AutomationErased,
    ],
  },
  {
    description:
      "Maintains the queryable index of workspace automations by kind, status, and trigger.",
  },
) {}

/** Idempotent projection handler for `AutomationLedger`. */
export const AutomationLedgerLive = AutomationLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* AutomationIndex;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        switch (event._tag) {
          case "AutomationCreated":
            yield* index.put({
              automationId: key.id,
              workspaceId: event.workspaceId,
              kind: event.spec.kind,
              name: event.spec.name,
              description: event.spec.description ?? null,
              status: event.status,
              version: event.version,
              eventType: event.spec.trigger.type === "event" ? event.spec.trigger.event : null,
              scheduleInterval:
                event.spec.trigger.type === "schedule" ? event.spec.trigger.every : null,
              spec: event.spec,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            });
            break;
          case "AutomationUpdated": {
            const existing = yield* index.get(key.id);
            if (existing !== null) {
              yield* index.put({
                ...existing,
                kind: event.spec.kind,
                name: event.spec.name,
                description: event.spec.description ?? null,
                version: event.version,
                eventType: event.spec.trigger.type === "event" ? event.spec.trigger.event : null,
                scheduleInterval:
                  event.spec.trigger.type === "schedule" ? event.spec.trigger.every : null,
                spec: event.spec,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "AutomationActivated": {
            const existing = yield* index.get(key.id);
            if (existing !== null) {
              yield* index.put({
                ...existing,
                status: "active",
                version: event.version,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "AutomationPaused": {
            const existing = yield* index.get(key.id);
            if (existing !== null) {
              yield* index.put({
                ...existing,
                status: "paused",
                version: event.version,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "AutomationDeleted":
          case "AutomationErased":
            yield* index.remove(key.id);
            break;
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
