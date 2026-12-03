import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Mailer } from "../Systems/Mailer.external.ts";
import { Readers } from "../Systems/Readers.external.ts";
import { WelcomeDue } from "./CheckWelcome.command.ts";
import { RecordWelcome, type WelcomeOutcome } from "./RecordWelcome.command.ts";
import { Welcome } from "./Welcome.aggregate.ts";

/** The key the transport keeps for an account's welcome, the same at every check. */
export const welcomeKeyOf = (userId: string): string => `welcome:${userId}`;

/**
 * Whenever a check of a new account is due, look at the account now: gone,
 * no welcome; address not confirmed, wait for the next check (someone may
 * sign up with another person's address); confirmed, send it. A refusal
 * sent nothing, so it waits for the next check, when what it was about may
 * be put right, unless no later try may send it (its recipient refused, or
 * another email holds its key). A run that dies after the transport took it
 * sends it again at the next check, under the same key.
 */
export class Welcoming extends Domain.Policy(
  "Welcoming",
  { from: Welcome, on: [WelcomeDue] },
  {
    description:
      "Sends a new account's welcome at the first check that finds its address confirmed.",
  },
) {}

export const WelcomingLive = Welcoming.toLayer(
  Effect.gen(function* () {
    const welcomes = yield* Welcome;
    const readers = yield* Readers;
    const mailer = yield* Mailer;
    return Effect.fn(function* ({ source, event }) {
      const standing = yield* readers.find({ userId: source.id });
      const outcome: WelcomeOutcome =
        standing._tag === "Gone"
          ? { _tag: "Skipped", reason: "readerGone" }
          : !standing.confirmed
            ? { _tag: "Wait" }
            : yield* mailer
                .welcome({
                  userId: source.id,
                  locale: standing.locale,
                  idempotencyKey: welcomeKeyOf(source.id),
                })
                .pipe(
                  Effect.as<WelcomeOutcome>({ _tag: "Sent" }),
                  Effect.catchTags({
                    WelcomeOff: () =>
                      Effect.succeed<WelcomeOutcome>({ _tag: "Skipped", reason: "off" }),
                    Deferred: () => Effect.succeed<WelcomeOutcome>({ _tag: "Wait" }),
                    Refused: (refused) =>
                      Effect.succeed<WelcomeOutcome>(
                        refused.refusedFor === null
                          ? { _tag: "Wait" }
                          : { _tag: "Skipped", reason: "refused" },
                      ),
                  }),
                );
      yield* (
        welcomes
          .send(RecordWelcome.make({ userId: source.id, check: event.check, outcome }), {
            commandId: `welcome:${source.id}:${event.check}`,
          })
          // This check's outcome was recorded by an earlier run, which may have
          // read another one: the first stands.
          .pipe(Effect.catchTag("CommandIdReused", () => Effect.void))
      );
    });
  }),
);
