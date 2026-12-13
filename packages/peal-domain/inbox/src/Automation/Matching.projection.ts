import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AutomationSkipped, AutomationTriggered } from "./AnswerComment.command.ts";
import { Automation } from "./Automation.aggregate.ts";
import { computeMatchStatus, MatchIndex } from "./MatchIndex.ts";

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
          if (event._tag === "AutomationTriggered") {
            const dmReplyId = event.dmReplyId ?? null;
            const publicReplyId =
              event.publicReplyId ?? (event.dmReplyId === undefined ? event.replyId : null);
            yield* index.record({
              automationId: key.id,
              commentId: event.commentId,
              outcome: { _tag: "Replied", replyId: event.replyId },
              status: "pending",
              dmReplyId,
              publicReplyId,
              dmStatus: dmReplyId !== null ? "pending" : null,
              publicReplyStatus: publicReplyId !== null ? "pending" : null,
              failureCode: null,
              at: envelope.at,
              updatedAt: envelope.at,
            });
          } else {
            const outcome = { _tag: "Skipped" as const, reason: event.reason };
            const computed = computeMatchStatus({
              outcome,
              dmReplyId: null,
              publicReplyId: null,
              dmStatus: null,
              publicReplyStatus: null,
              dmFailureCode: null,
              publicFailureCode: null,
            });
            yield* index.record({
              automationId: key.id,
              commentId: event.commentId,
              outcome,
              status: computed.status,
              dmReplyId: null,
              publicReplyId: null,
              dmStatus: null,
              publicReplyStatus: null,
              failureCode: computed.failureCode,
              at: envelope.at,
              updatedAt: envelope.at,
            });
          }
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
);
