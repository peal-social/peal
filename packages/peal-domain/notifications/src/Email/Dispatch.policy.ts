import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { EmailClosed } from "./CloseEmail.command.ts";
import { Outbox } from "./Outbox.aggregate.ts";
import { SendEmail } from "./SendEmail.saga.ts";

/** Whenever an email's window closes, send it. The run is keyed by the email, so a policy run twice sends once. */
export class Dispatch extends Domain.Policy(
  "Dispatch",
  { from: Outbox, on: [EmailClosed] },
  { description: "Sends a person's email once its window closed." },
) {}

export const DispatchLive = Dispatch.toLayer(
  Effect.gen(function* () {
    const sends = yield* SendEmail;

    return Effect.fn(function* ({ source, event }) {
      yield* sends.start(event.emailId, { userId: source.id, noticeIds: event.noticeIds });
    });
  }),
);
