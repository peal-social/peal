import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CheckWelcome } from "./CheckWelcome.command.ts";
import { checks, WelcomePostponed } from "./RecordWelcome.command.ts";
import { WelcomeStarted } from "./StartWelcome.command.ts";
import { Welcome } from "./Welcome.aggregate.ts";

/**
 * The deadline of an account's next welcome check: one per account, armed again
 * after each check. Distinct from `StartWelcome`'s command id (`welcome:<userId>`)
 * so its receipt does not shadow the first scheduled check on Durable Objects.
 */
export const welcomeCommandId = (userId: string) => `check-welcome:${userId}`;

/**
 * Whenever a welcome starts or waits for its next check, arm that check
 * after its wait. One command id per account, so a policy run twice arms
 * one deadline.
 */
export class WelcomeTiming extends Domain.Policy(
  "WelcomeTiming",
  { from: Welcome, on: [WelcomeStarted, WelcomePostponed] },
  { description: "Arms the next check of a new account's welcome." },
) {}

export const WelcomeTimingLive = WelcomeTiming.toLayer(
  Effect.gen(function* () {
    const welcomes = yield* Welcome;

    return Effect.fn(function* ({ source, event }) {
      const check = event._tag === "WelcomeStarted" ? 1 : event.check;
      const wait = checks[check - 1];
      if (wait === undefined) return;
      yield* welcomes.schedule(CheckWelcome.make({ userId: source.id, check }), {
        after: wait,
        commandId: welcomeCommandId(source.id),
      });
    });
  }),
);
