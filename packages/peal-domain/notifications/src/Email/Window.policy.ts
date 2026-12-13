import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CloseEmail } from "./CloseEmail.command.ts";
import { Outbox } from "./Outbox.aggregate.ts";
import { NoticeQueued } from "./QueueNotice.command.ts";

/**
 * Whenever a notice opens a person's email, close it when its window ends:
 * a deadline per email, no sweep. The command id names the email, so a
 * policy run twice arms one deadline.
 */
export class Window extends Domain.Policy(
  "Window",
  { from: Outbox, on: [NoticeQueued] },
  { description: "Closes a person's email when its window ends." },
) {}

export const WindowLive = Window.toLayer(
  Effect.gen(function* () {
    const outboxes = yield* Outbox;

    return Effect.fn(function* ({ source, event }) {
      if (!event.opened) return;
      yield* outboxes.schedule(CloseEmail.make({ userId: source.id, emailId: event.emailId }), {
        at: event.closesAt,
        commandId: `close:${event.emailId}`,
      });
    });
  }),
);
