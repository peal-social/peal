import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { StaffEntryRecorded } from "./RecordStaffEntry.command.ts";
import { StaffDay } from "./StaffDay.aggregate.ts";
import { StaffIndex } from "./StaffIndex.ts";

/** The staff's audit log, one row per entry, in the index outside the model. */
export class StaffLedger extends Domain.Projection(
  "StaffLedger",
  { from: [StaffDay], key: StaffDay, on: [StaffEntryRecorded] },
  { description: "The staff's audit log, for the list across its days." },
) {}

/**
 * Writes each entry once (a replay writes the same row), and deletes a
 * book's rows when the book is removed: `DropStaffDay` reaches this
 * projection, so it needs the `rewrite` handler.
 */
export const StaffLedgerLive = StaffLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* StaffIndex;

    return {
      write: Effect.fn(function* (batch) {
        yield* index.insert(
          batch.map(({ key, event, envelope }) => ({
            id: `${envelope.stream}:${envelope.seq}`,
            day: key.id,
            occurredAt: envelope.at,
            staffId: event.staffId,
            action: event.action,
            reason: event.reason,
            result: event.result,
            refusal: event.refusal,
            surface: event.surface,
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
