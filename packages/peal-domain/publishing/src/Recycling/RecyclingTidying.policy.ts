import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { RecyclingEnded } from "./EndRecycling.command.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import { TidyingRecycling } from "./TidyingRecycling.decision.ts";
import { TidyRecycling } from "./TidyRecycling.command.ts";

/**
 * Whenever a rule ends, let its source go, so another rule may repeat it,
 * and stop counting it (`TidyRecycling`), decided with the rule: a rule a
 * member resumed since this read keeps both. Safe to run twice: a source
 * another rule took since stays its, and a rule not counted changes
 * nothing.
 */
export class RecyclingTidying extends Domain.Policy(
  "RecyclingTidying",
  { from: RecyclingRule, on: [RecyclingEnded] },
  { description: "Lets an ended recycling rule's source go, and stops counting the rule." },
) {}

export const RecyclingTidyingLive = RecyclingTidying.toLayer(
  Effect.gen(function* () {
    const rules = yield* RecyclingRule;
    const tidying = yield* TidyingRecycling;

    return Effect.fn(function* ({ source }) {
      const rule = yield* rules.get(source);
      if (rule._tag !== "Kept" || rule.status._tag !== "Ended") return;
      yield* tidying.send(
        TidyRecycling.make({
          ruleId: source.id,
          workspaceId: rule.workspaceId,
          postId: rule.sourcePostId,
        }),
      );
    });
  }),
);
