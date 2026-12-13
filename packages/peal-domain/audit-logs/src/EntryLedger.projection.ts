import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { EntryIndex } from "./EntryIndex.ts";
import { LogDay } from "./LogDay.aggregate.ts";
import { logDayOf } from "./LogDay.id.ts";
import { EntryRecorded } from "./RecordEntry.command.ts";

/** Every workspace's audit logs, one row each, in the index outside the model. */
export class EntryLedger extends Domain.Projection(
  "EntryLedger",
  { from: [LogDay], key: LogDay, on: [EntryRecorded] },
  { description: "Every workspace's audit logs, for the list across its days." },
) {}

/**
 * Writes each audit log once (a replay writes the same row), and deletes a
 * book's rows when the book is removed: `DropLogDay` reaches this
 * projection, so it needs the `rewrite` handler.
 */
export const EntryLedgerLive = EntryLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* EntryIndex;

    return {
      write: Effect.fn(function* (batch) {
        yield* index.insert(
          batch.map(({ key, event, envelope }) => ({
            id: `${envelope.stream}:${envelope.seq}`,
            workspaceId: logDayOf(key.id).workspaceId,
            day: key.id,
            occurredAt: envelope.at,
            action: event.action,
            result: event.result,
            reason: event.reason,
            surface: event.surface,
            actor: event.actor,
            targets: event.targets,
            requestId: event.requestId,
          })),
        );
      }),
      rewrite: Effect.fn(function* (batch) {
        const removed = new Set(
          batch.filter(({ after }) => after === undefined).map(({ key }) => key.id),
        );
        for (const day of removed) yield* index.removeDay(day);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
