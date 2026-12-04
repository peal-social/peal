import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PinAction } from "../Platform.ts";
import { CommentId } from "./Comment.id.ts";
import { FailureReason } from "./Reply.ts";

/** The platform pinned or unpinned the comment. */
export class CommentPinned extends Domain.Event("CommentPinned", {
  action: PinAction,
}) {}

/** The platform refused to pin or unpin the comment. */
export class CommentPinFailed extends Domain.Event("CommentPinFailed", {
  action: PinAction,
  reason: FailureReason,
}) {}

export const PinOutcome = Schema.Union([
  Schema.TaggedStruct("Done", {}),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
]);
export type PinOutcome = typeof PinOutcome.Type;

/** Records the platform's answer to a pin or unpin request. Internal. */
export class EndPin extends Domain.Command(
  "EndPin",
  {
    input: { commentId: CommentId, action: PinAction, outcome: PinOutcome },
    events: [CommentPinned, CommentPinFailed],
  },
  { description: "Records how a comment pin or unpin call ended on the platform." },
) {}
