import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ModerationAction } from "../Platform.ts";
import { CommentId } from "./Comment.id.ts";
import { FailureReason } from "./Reply.ts";

/** The platform did what the member asked: the comment is hidden, shown again, or deleted. */
export class CommentModerated extends Domain.Event("CommentModerated", {
  action: ModerationAction,
}) {}

/** The platform refused, or could not be reached: the comment is as it was. */
export class ModerationFailed extends Domain.Event("ModerationFailed", {
  action: ModerationAction,
  reason: FailureReason,
}) {}

/** How asking the platform ended. */
export const ModerationOutcome = Schema.Union([
  Schema.TaggedStruct("Done", {}),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
]);
export type ModerationOutcome = typeof ModerationOutcome.Type;

/** `Moderation` tells how the platform answered. An answer for an action no longer on its way records nothing. */
export class EndModeration extends Domain.Command(
  "EndModeration",
  {
    input: { commentId: CommentId, action: ModerationAction, outcome: ModerationOutcome },
    events: [CommentModerated, ModerationFailed],
  },
  {
    description:
      "Records how the platform answered a request to hide, show again or delete a comment.",
  },
) {}
