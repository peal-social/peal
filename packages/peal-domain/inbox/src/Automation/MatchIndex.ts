import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { CommentId } from "../Comment/Comment.id.ts";
import { ReplyId } from "../Comment/Reply.id.ts";
import { SkipReason } from "./AnswerComment.command.ts";
import { AutomationId } from "./Automation.id.ts";

/** What an automation did with a comment that held one of its keywords: replied, or left it, and why. */
export const MatchRow = Schema.Struct({
  automationId: AutomationId,
  commentId: CommentId,
  outcome: Schema.Union([
    Schema.TaggedStruct("Replied", { replyId: ReplyId }),
    Schema.TaggedStruct("Skipped", { reason: SkipReason }),
  ]),
  at: Schema.DateTimeUtc,
});
export type MatchRow = typeof MatchRow.Type;

/** The most matches the `Matches` query answers. */
export const maxMatches = 100;

/**
 * Each automation's matches, outside the model: the `Matching` projection
 * writes it and the `Matches` query reads it. A match written again
 * replaces the one for the same comment, so a replay converges.
 */
export class MatchIndex extends Context.Service<
  MatchIndex,
  {
    readonly record: (row: MatchRow) => Effect.Effect<void>;
    /** The automation's latest matches, newest first, at most `limit`. */
    readonly latest: (
      automationId: AutomationId,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<MatchRow>>;
    readonly remove: (automationId: AutomationId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/MatchIndex") {}

/** An index in memory over `rows`, for stories and tests. */
export const memoryMatchIndexOf = (rows: Map<string, MatchRow>) =>
  Layer.succeed(MatchIndex, {
    record: (row) =>
      Effect.sync(() => void rows.set(`${row.automationId}\u0000${row.commentId}`, row)),
    latest: (automationId, limit) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) => row.automationId === automationId)
          .sort(
            (a, b) =>
              DateTime.toEpochMillis(b.at) - DateTime.toEpochMillis(a.at) ||
              (a.commentId < b.commentId ? 1 : -1),
          )
          .slice(0, limit),
      ),
    remove: (automationId) =>
      Effect.sync(() => {
        for (const [key, row] of rows) if (row.automationId === automationId) rows.delete(key);
      }),
  });

export const MemoryMatchIndex = Layer.suspend(() => memoryMatchIndexOf(new Map()));
