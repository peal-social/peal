import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DigestTurnedOn } from "../Preferences/ChoosePreferences.command.ts";
import { Preferences } from "../Preferences/Preferences.aggregate.ts";
import { DigestTurnedOff } from "./DigestTurnedOff.event.ts";
import { DigestOpened, OpenDigest } from "./OpenDigest.command.ts";
import { digestAt } from "./Week.ts";

/** The deadline that opens a person's digest: one per person, armed again each week. */
export const digestCommandId = (userId: string) => `digest:${userId}`;

/**
 * Whenever a person turns the digest on, or a week's digest opens, arm the
 * next Monday's: a deadline per person, no scan of everyone. Turned off,
 * the deadline is called off. One command id per person, so arming again
 * replaces the deadline, and a policy run twice arms one.
 */
export class DigestTiming extends Domain.Policy(
  "DigestTiming",
  { from: Preferences, on: [DigestTurnedOn, DigestOpened, DigestTurnedOff] },
  { description: "Arms each person's next weekly digest, and calls it off when they turn it off." },
) {}

export const DigestTimingLive = DigestTiming.toLayer(
  Effect.gen(function* () {
    const preferences = yield* Preferences;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event._tag === "DigestTurnedOff") {
        yield* preferences
          .unschedule(source, digestCommandId(source.id))
          .pipe(
            Effect.catchTag(
              ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
              () => Effect.void,
            ),
          );
        return;
      }
      yield* preferences.schedule(OpenDigest.make({ userId: source.id }), {
        at: digestAt(source.id, envelope.at),
        commandId: digestCommandId(source.id),
      });
    });
  }),
);
