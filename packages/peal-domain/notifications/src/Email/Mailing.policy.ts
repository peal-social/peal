import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { NoticeAddressed } from "../Notice/AddressNotice.command.ts";
import { Notice } from "../Notice/Notice.aggregate.ts";
import { Outbox } from "./Outbox.aggregate.ts";
import { QueueNotice } from "./QueueNotice.command.ts";

/**
 * Whenever a notice's readers are known, put it in the next email of each
 * reader it is emailed to. The command id names the notice and the reader,
 * so a policy run twice queues it once.
 */
export class Mailing extends Domain.Policy(
  "Mailing",
  { from: Notice, on: [NoticeAddressed] },
  { description: "Puts a notice in the next email of each reader who wants it by email." },
) {}

export const MailingLive = Mailing.toLayer(
  Effect.gen(function* () {
    const outboxes = yield* Outbox;
    return Effect.fn(function* ({ source, event }) {
      for (const reader of event.readers) {
        if (!reader.email) continue;
        yield* (
          outboxes
            .send(QueueNotice.make({ userId: reader.userId, noticeId: source.id }), {
              commandId: `queue:${source.id}:${reader.userId}`,
            })
            // The id was applied when the policy first ran: the notice is queued.
            .pipe(Effect.catchTag("CommandIdReused", () => Effect.void))
        );
      }
    });
  }),
);
