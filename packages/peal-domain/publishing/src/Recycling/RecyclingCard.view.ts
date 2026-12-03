import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import { RecyclingRuleNotFound } from "./RecyclingRuleNotFound.rejection.ts";
import { ruleFold, RuleState } from "./RuleState.ts";

/**
 * A recycling rule as its workspace's members read it: its source, its
 * interval from the source's time and zone, its ending, its variants, its
 * queue, who started it, how many it made, when the next is due, and
 * whether it is active, paused or ended and why. It folds the rule's
 * events with the rule's own functions.
 */
export class RecyclingCard extends Domain.View(
  "RecyclingCard",
  {
    from: [RecyclingRule],
    key: RecyclingRule,
    middleware: [Session],
    rejects: [MissingPermission, RecyclingRuleNotFound],
    state: RuleState,
    initial: { _tag: "Absent" },
    evolve: {
      RecyclingStarted: (s, e) => ruleFold.RecyclingStarted(s, e),
      RecyclingChanged: (s, e) => ruleFold.RecyclingChanged(s, e),
      RecyclingPaused: (s, e, { at }) => ruleFold.RecyclingPaused(s, e, at),
      RecyclingResumed: (s, e) => ruleFold.RecyclingResumed(s, e),
      OccurrenceDue: (s, e) => ruleFold.OccurrenceDue(s, e),
      OccurrenceMade: (s, e) => ruleFold.OccurrenceMade(s, e),
      RecyclingEnded: (s, e, { at }) => ruleFold.RecyclingEnded(s, e, at),
    },
  },
  {
    description:
      "A recycling rule: its source post, its interval, its ending, its text variants, its queue, how many occurrences it made, when the next is due, and whether it is active, paused or ended, and why. Needs post:read.",
  },
) {}

/** A member of the rule's workspace with post:read; a rule never started is not found. */
export const RecyclingCardLive = RecyclingCard.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept")
        return yield* RecyclingRuleNotFound.make({ ruleId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
