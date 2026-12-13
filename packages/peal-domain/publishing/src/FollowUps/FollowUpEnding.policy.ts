import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { FollowUpRuleEnded } from "./StopFollowUpRule.command.ts";

/**
 * Whenever a follow-up rule stops by itself (not when a member stops it, nor when it
 * is done), tell the members who may act, keyed by the event.
 */
export class FollowUpEnding extends Domain.Policy(
  "FollowUpEnding",
  { from: FollowUpRule, on: [FollowUpRuleEnded] },
  { description: "Tells the members who may act that a follow-up rule stopped by itself." },
) {}

export const FollowUpEndingLive = FollowUpEnding.toLayer(
  Effect.gen(function* () {
    const states = yield* FollowUpRule;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      if ((["completed", "stopped"] as ReadonlyArray<string>).includes(event.reason)) return;
      const state = yield* states.get(source);
      if (state._tag !== "Kept") return;
      yield* announcements.announce({
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: state.workspaceId,
        occurredAt: envelope.at,
        _tag: "FollowUpRuleStopped",
        ruleId: source.id,
        reason: event.reason,
      });
    });
  }),
);
