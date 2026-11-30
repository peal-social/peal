import * as Domain from "@alchemy.run/domain";
import { SocialAccountDay, hasRoomFor } from "./SocialAccountDay.aggregate.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import type { FollowUpState } from "./FollowUpState.ts";
import { FollowUpCallStarted, FollowUpCounted, StartFollowUpCall } from "./StartFollowUpCall.command.ts";

const one = (s: FollowUpState | ReadonlyArray<FollowUpState>): FollowUpState | undefined => ("_tag" in s ? s : s[0]);

/**
 * Start a follow-up's call as one decision with its social account's day: the
 * call is recorded, and counted on the day, together, or not at all; a
 * day that carried out 10 already lets none start, so two follow-ups of
 * one social account cannot both take its tenth.
 */
export class StartingFollowUpCall extends Domain.Decision(StartFollowUpCall, {
  reads: { followUp: FollowUp, day: SocialAccountDay },
  keyOf: (cmd) => ({ followUp: cmd.followUpId, day: cmd.socialAccountDay }),
  decide: ({ followUp, day }, cmd) => {
    const s = followUp.state;
    if (s._tag !== "Kept" || s.status._tag !== "Due" || s.status.attempt !== cmd.attempt) return [];
    if (!hasRoomFor(day.state.counted, cmd.followUpId)) return [];
    return [
      followUp.record(new FollowUpCallStarted({ attempt: cmd.attempt, idempotencyKey: `${cmd.followUpId}/${cmd.attempt}` })),
      day.record(new FollowUpCounted({ followUpId: cmd.followUpId })),
    ];
  },
  // `Go` only for a call this step started: one an earlier run started is
  // found by the run and resumed, never made again.
  reply: ({ followUp }, events) => {
    const s = one(followUp);
    if (s?._tag !== "Kept") return { call: { _tag: "Stop" as const } };
    if (s.status._tag === "Calling" && events.some((event) => event._tag === "FollowUpCallStarted")) {
      return { call: { _tag: "Go" as const, startedAt: s.status.startedAt, idempotencyKey: s.status.idempotencyKey } };
    }
    return s.status._tag === "Due" ? { call: { _tag: "Full" as const } } : { call: { _tag: "Stop" as const } };
  },
}) {}
