import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AuditLogDay } from "./AuditLogDay.aggregate.ts";
import { DropAuditLogDay } from "./DropAuditLogDay.rewrite.ts";
import { AuditLogDayExpired } from "./ExpireAuditLogDay.command.ts";

/**
 * Whenever a day's book expires, remove it: a rewrite with `delete: true`
 * takes its events, its state, the views' copies and, through the
 * projection's `rewrite` handler, the index's rows. The rewrite id names the
 * book, so a redelivered event rewrites once.
 */
export class AuditLogRemoval extends Domain.Policy(
  "AuditLogRemoval",
  { from: AuditLogDay, on: [AuditLogDayExpired] },
  { description: "Removes a day's audit log book once it has expired." },
) {}

export const AuditLogRemovalLive = AuditLogRemoval.toLayer(
  Effect.gen(function* () {
    const days = yield* AuditLogDay;
    return Effect.fn(function* ({ source }) {
      yield* days
        .rewrite(source, new DropAuditLogDay(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
