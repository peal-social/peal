import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { maxDue } from "../Thread/Due.query.ts";
import { MailboxIndex, MailboxRow } from "./MailboxIndex.ts";
import { MailboxSchedule } from "./MailboxSchedule.projection.ts";

/**
 * The social accounts whose messages are due at `before`, those that waited
 * longest first: what the server's messages sweep reads next, one call at a
 * time per social account through the gate, then records with
 * `RecordMessagesRead`. Internal, served in process only.
 */
export class DueMailboxes extends Domain.Query(
  "DueMailboxes",
  {
    input: {
      before: Schema.DateTimeUtc,
      limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxDue })),
    },
    success: Schema.Array(MailboxRow),
    waitsFor: [MailboxSchedule],
  },
  {
    description:
      "The social accounts whose messages are due for a read, those that waited longest first.",
  },
) {}

export const DueMailboxesLive = DueMailboxes.toLayer(
  Effect.gen(function* () {
    const index = yield* MailboxIndex;

    return Effect.fn(function* ({ before, limit }) {
      return yield* index.due(before, limit);
    });
  }),
);
