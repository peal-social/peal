import * as Domain from "@alchemy.run/domain";
import { ReactionOutcome } from "../Comment/EndCommentReaction.command.ts";
import { FailureReason } from "../Comment/Reply.ts";
import { ReactionAction } from "../Platform.ts";
import { ThreadId } from "./Thread.id.ts";

/** The platform accepted the post like or unlike. */
export class PostReacted extends Domain.Event("PostReacted", {
  action: ReactionAction,
}) {}

/** The platform refused or could not complete the post like or unlike. */
export class PostReactionFailed extends Domain.Event("PostReactionFailed", {
  action: ReactionAction,
  reason: FailureReason,
}) {}

/** Records the platform's outcome for a pending post like/unlike. Internal. */
export class EndPostReaction extends Domain.Command(
  "EndPostReaction",
  {
    input: {
      threadId: ThreadId,
      action: ReactionAction,
      outcome: ReactionOutcome,
    },
    events: [PostReacted, PostReactionFailed],
  },
  { description: "Records how a post like or unlike call ended on the platform." },
) {}
