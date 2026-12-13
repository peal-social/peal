import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FollowUpDue } from "./CheckFollowUp.command.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import { attemptIdOf } from "./FollowUp.id.ts";
import { SendFollowUp } from "./SendFollowUp.saga.ts";

/** Whenever a follow-up falls due, run it once for that attempt: the run is keyed by both. */
export class FollowUpTriggering extends Domain.Policy(
  "FollowUpTriggering",
  { from: FollowUp, on: [FollowUpDue] },
  { description: "Runs a follow-up that fell due, once per attempt." },
) {}

export const FollowUpTriggeringLive = FollowUpTriggering.toLayer(
  Effect.gen(function* () {
    const sends = yield* SendFollowUp;

    return Effect.fn(function* ({ source, event }) {
      yield* sends.start(attemptIdOf(source.id, event.attempt), {
        followUpId: source.id,
        attempt: event.attempt,
      });
    });
  }),
);
