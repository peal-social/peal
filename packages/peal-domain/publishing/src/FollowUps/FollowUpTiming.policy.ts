import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FollowUpArmed } from "./ArmFollowUp.command.ts";
import { CheckFollowUp } from "./CheckFollowUp.command.ts";
import { FollowUpCallEnded } from "./EndFollowUpCall.command.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import type { FollowUpId } from "./FollowUp.id.ts";
import { FollowUpPutOff } from "./PutOffFollowUp.command.ts";

/** The command id of a follow-up's deadline: one per follow-up, so arming it again replaces it. */
export const deadlineOf = (followUpId: FollowUpId): string => `follow-up:${followUpId}`;

/**
 * Whenever a follow-up is armed or put off, arm its deadline for the
 * attempt it is at, at `dueAt`. No cron reads what is due: a deadline
 * for an earlier attempt does nothing (`CheckFollowUp`).
 */
export class FollowUpTiming extends Domain.Policy(
  "FollowUpTiming",
  { from: FollowUp, on: [FollowUpArmed, FollowUpPutOff, FollowUpCallEnded] },
  { description: "Arms a follow-up's deadline whenever it is armed or put off." },
) {}

export const FollowUpTimingLive = FollowUpTiming.toLayer(
  Effect.gen(function* () {
    const followUps = yield* FollowUp;

    return Effect.fn(function* ({ source }) {
      const followUp = yield* followUps.get(source);
      if (followUp._tag !== "Kept" || followUp.status._tag !== "Armed") return;
      yield* followUps.schedule(
        CheckFollowUp.make({ followUpId: source.id, attempt: followUp.status.attempt }),
        {
          at: followUp.status.dueAt,
          commandId: deadlineOf(source.id),
        },
      );
    });
  }),
);
