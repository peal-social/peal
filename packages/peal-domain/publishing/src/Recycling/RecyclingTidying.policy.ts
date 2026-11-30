import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { RecyclingEnded } from "./EndRecycling.command.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import { RecyclingRules, UncountRecyclingRule } from "./RecyclingRules.aggregate.ts";
import { FreeSource, Repeated } from "./Repeated.aggregate.ts";

/**
 * Whenever a rule ends, let its source go, so another rule may repeat it,
 * and stop counting it. Both are safe to run twice: a source another rule
 * took since stays its, and a rule not counted changes nothing.
 */
export class RecyclingTidying extends Domain.Policy(
  "RecyclingTidying",
  { from: RecyclingRule, on: [RecyclingEnded] },
  { description: "Lets an ended recycling rule's source go, and stops counting the rule." },
) {}

export const RecyclingTidyingLive = RecyclingTidying.toLayer(
  Effect.gen(function* () {
    const rules = yield* RecyclingRule;
    const sources = yield* Repeated;
    const counts = yield* RecyclingRules;
    return Effect.fn(function* ({ source }) {
      const rule = yield* rules.get(source);
      if (rule._tag !== "Kept" || rule.status._tag !== "Ended") return;
      yield* sources.send(new FreeSource({ postId: rule.sourcePostId, ruleId: source.id }));
      yield* counts.send(new UncountRecyclingRule({ workspaceId: rule.workspaceId, ruleId: source.id }));
    });
  }),
);
