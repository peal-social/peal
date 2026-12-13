import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { RecyclingEnded } from "./EndRecycling.command.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";

/**
 * Whenever a recycling rule stops by itself (not when a member stops it, nor when it
 * is done), tell the members who may act, keyed by the event.
 */
export class RecyclingEnding extends Domain.Policy(
  "RecyclingEnding",
  { from: RecyclingRule, on: [RecyclingEnded] },
  { description: "Tells the members who may act that a recycling rule stopped by itself." },
) {}

export const RecyclingEndingLive = RecyclingEnding.toLayer(
  Effect.gen(function* () {
    const states = yield* RecyclingRule;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      if ((["completed", "stopped"] as ReadonlyArray<string>).includes(event.reason)) return;
      const state = yield* states.get(source);
      if (state._tag !== "Kept") return;
      yield* announcements.announce({
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: state.workspaceId,
        occurredAt: envelope.at,
        _tag: "RecyclingEnded",
        ruleId: source.id,
        sourcePostId: state.sourcePostId,
        reason: event.reason,
      });
    });
  }),
);
