import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AuditLogDay } from "./AuditLogDay.aggregate.ts";
import { auditLogDayOf } from "./AuditLogDay.id.ts";
import { AuditLogIndex } from "./AuditLogIndex.ts";
import { AuditLogRecorded } from "./RecordAuditLog.command.ts";

/** Every workspace's audit logs, one row each, in the index outside the model. */
export class AuditLogLedger extends Domain.Projection(
  "AuditLogLedger",
  { from: [AuditLogDay], key: AuditLogDay, on: [AuditLogRecorded] },
  { description: "Every workspace's audit logs, for the list across its days." },
) {}

/**
 * Writes each audit log once (a replay writes the same row), and deletes a
 * book's rows when the book is removed: `DropAuditLogDay` reaches this
 * projection, so it needs the `rewrite` handler.
 */
export const AuditLogLedgerLive = AuditLogLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* AuditLogIndex;
    return {
      write: Effect.fn(function* (batch) {
        yield* index.insert(
          batch.map(({ key, event, envelope }) => ({
            id: `${envelope.stream}:${envelope.seq}`,
            workspaceId: auditLogDayOf(key.id).workspaceId,
            day: key.id,
            occurredAt: envelope.at,
            operation: event.operation,
            outcome: event.outcome,
            surface: event.surface,
            actor: event.actor,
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
