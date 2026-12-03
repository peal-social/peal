import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ReactionAction } from "../Platform.ts";
import { CommentId } from "./Comment.id.ts";
import { FailureReason } from "./Reply.ts";

/** The platform accepted the comment like or unlike. */
export class CommentReacted extends Domain.Event("CommentReacted", {
  action: ReactionAction,
}) {}

/** The platform refused or could not complete the comment like or unlike. */
export class CommentReactionFailed extends Domain.Event("CommentReactionFailed", {
  action: ReactionAction,
  reason: FailureReason,
}) {}

export const ReactionOutcome = Schema.Union([
  Schema.TaggedStruct("Done", {}),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
]);
export type ReactionOutcome = typeof ReactionOutcome.Type;

/** Records the platform's outcome for a pending comment like/unlike. Internal. */
export class EndCommentReaction extends Domain.Command(
  "EndCommentReaction",
  {
    input: {
      commentId: CommentId,
      action: ReactionAction,
      outcome: ReactionOutcome,
    },
    events: [CommentReacted, CommentReactionFailed],
  },
  { description: "Records how a comment like or unlike call ended on the platform." },
) {}
