import * as Domain from "@alchemy.run/domain";
import { FollowUp } from "./FollowUp.aggregate.ts";
import { dayOfSocialAccountDay } from "./FollowUp.id.ts";
import type { FollowUpState } from "./FollowUpState.ts";
import { SocialAccountDay, hasRoomFor } from "./SocialAccountDay.aggregate.ts";
import {
  FollowUpCallStarted,
  FollowUpCounted,
  FollowUpDayTurned,
  StartFollowUpCall,
} from "./StartFollowUpCall.command.ts";
import { dayOf } from "./Terms.ts";

const one = (s: FollowUpState | ReadonlyArray<FollowUpState>): FollowUpState | undefined =>
  "_tag" in s ? s : s[0];

/**
 * Start a follow-up's call as one decision with its social account's day: the
 * call is recorded, and counted on the day, together, or not at all; a
 * day that carried out 10 already lets none start, so two follow-ups of
 * one social account cannot both take its tenth. The day is the one the
 * call is made on, by the decision's clock: asked on another (the day it
 * fell due, when a UTC midnight passed since), it records the day it is
 * now on the follow-up (`FollowUpDayTurned`) and starts nothing, and the
 * run asks again on that day.
 */
export class StartingFollowUpCall extends Domain.Decision(StartFollowUpCall, {
  reads: { followUp: FollowUp, day: SocialAccountDay },
  keyOf: (cmd) => ({ followUp: cmd.followUpId, day: cmd.socialAccountDay }),
  decide: ({ followUp, day }, cmd, { now }) => {
    const s = followUp.state;
    if (s._tag !== "Kept" || s.status._tag !== "Due" || s.status.attempt !== cmd.attempt) return [];
    const today = dayOf(now);
    if (dayOfSocialAccountDay(cmd.socialAccountDay) !== today) {
      return [followUp.record(FollowUpDayTurned.make({ attempt: cmd.attempt, day: today }))];
    }
    if (!hasRoomFor(day.state.counted, cmd.followUpId)) return [];
    return [
      followUp.record(
        FollowUpCallStarted.make({
          attempt: cmd.attempt,
          idempotencyKey: `${cmd.followUpId}/${cmd.attempt}`,
        }),
      ),
      day.record(FollowUpCounted.make({ followUpId: cmd.followUpId })),
    ];
  },
  // `Go` only for a call this step started: one an earlier run started is
  // found by the run and resumed, never made again.
  reply: ({ followUp }, events) => {
    const s = one(followUp);
    if (s?._tag !== "Kept") return { call: { _tag: "Stop" as const } };
    const turned = events.find((event) => event._tag === "FollowUpDayTurned");
    if (turned !== undefined) return { call: { _tag: "OtherDay" as const, day: turned.day } };
    if (
      s.status._tag === "Calling" &&
      events.some((event) => event._tag === "FollowUpCallStarted")
    ) {
      return {
        call: {
          _tag: "Go" as const,
          startedAt: s.status.startedAt,
          idempotencyKey: s.status.idempotencyKey,
        },
      };
    }
    return s.status._tag === "Due"
      ? { call: { _tag: "Full" as const } }
      : { call: { _tag: "Stop" as const } };
  },
}) {}
