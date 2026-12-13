import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
        yield* Match.valueTags(event, {
          AutomationCreated: (created) =>
            index.put({
              automationId: key.id,
              workspaceId: created.workspaceId,
              kind: created.spec.kind,
              name: created.spec.name,
              description: created.spec.description ?? null,
              status: created.status,
              version: created.version,
              eventType: created.spec.trigger.type === "event" ? created.spec.trigger.event : null,
              scheduleInterval:
                created.spec.trigger.type === "schedule" ? created.spec.trigger.every : null,
              spec: created.spec,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            }),
          AutomationUpdated: (updated) =>
            index.get(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null
                  ? Effect.void
                  : index.put({
                      ...existing,
                      kind: updated.spec.kind,
                      name: updated.spec.name,
                      description: updated.spec.description ?? null,
                      version: updated.version,
                      eventType:
                        updated.spec.trigger.type === "event" ? updated.spec.trigger.event : null,
                      scheduleInterval:
                        updated.spec.trigger.type === "schedule"
                          ? updated.spec.trigger.every
                          : null,
                      spec: updated.spec,
                      updatedAt: envelope.at,
                    }),
              ),
            ),
          AutomationActivated: (activated) =>
            index.get(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null
                  ? Effect.void
                  : index.put({
                      ...existing,
                      status: "active",
                      version: activated.version,
                      updatedAt: envelope.at,
                    }),
              ),
            ),
          AutomationPaused: (paused) =>
            index.get(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null
                  ? Effect.void
                  : index.put({
                      ...existing,
                      status: "paused",
                      version: paused.version,
                      updatedAt: envelope.at,
                    }),
              ),
            ),
          AutomationDeleted: () => index.remove(key.id),
          AutomationErased: () => index.remove(key.id),
        });
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
