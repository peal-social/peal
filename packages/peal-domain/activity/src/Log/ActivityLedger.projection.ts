import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ActivityDay } from "./ActivityDay.aggregate.ts";
import { activityDayOf } from "./ActivityDay.id.ts";
import { ActivityIndex } from "./ActivityIndex.ts";
import { ActivityRecorded } from "./RecordActivity.command.ts";

/** Every workspace's log, one row per entry, in the index outside the model. */
export class ActivityLedger extends Domain.Projection(
  "ActivityLedger",
  { from: [ActivityDay], key: ActivityDay, on: [ActivityRecorded] },
  { description: "Every workspace's activity log, for the list across its days." },
) {}

/**
 * Writes each entry once (a replay writes the same row), and deletes a
 * book's rows when the book is removed: `DropActivityDay` reaches this
 * projection, so it needs the `rewrite` handler.
 */
export const ActivityLedgerLive = ActivityLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* ActivityIndex;
    return {
      write: Effect.fn(function* (batch) {
        yield* index.insert(
          batch.map(({ key, event, envelope }) => ({
            id: `${envelope.stream}:${envelope.seq}`,
            workspaceId: activityDayOf(key.id).workspaceId,
            day: key.id,
            occurredAt: envelope.at,
            operation: event.operation,
            status: event.status,
            errorCode: event.errorCode,
            actor: event.actor,
            via: event.via,
            application: event.application,
            impersonated: event.impersonated,
            objectIds: event.objectIds,
            requestId: event.requestId,
          })),
        );
      }),
      rewrite: Effect.fn(function* (batch) {
        const removed = new Set(batch.filter(({ after }) => after === undefined).map(({ key }) => key.id));
        for (const day of removed) yield* index.removeDay(day);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
