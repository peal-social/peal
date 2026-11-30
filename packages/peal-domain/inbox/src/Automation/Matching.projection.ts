import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AutomationSkipped, AutomationTriggered } from "./AnswerComment.command.ts";
import { Automation } from "./Automation.aggregate.ts";
import { MatchIndex } from "./MatchIndex.ts";

/** What each automation did with the comments that matched it, for its members to look back on. */
export class Matching extends Domain.Projection(
  "Matching",
  { from: [Automation], key: Automation, on: [AutomationTriggered, AutomationSkipped] },
  { description: "Each automation's matches: the comments it answered or left, and why." },
) {}

export const MatchingLive = Matching.toLayer(
  Effect.gen(function* () {
    const index = yield* MatchIndex;
    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          yield* index.record({
            automationId: key.id,
            commentId: event.commentId,
            outcome:
              event._tag === "AutomationTriggered"
                ? { _tag: "Replied", replyId: event.replyId }
                : { _tag: "Skipped", reason: event.reason },
            at: envelope.at,
          });
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
);
