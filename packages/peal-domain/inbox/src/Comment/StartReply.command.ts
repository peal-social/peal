import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { CommentId } from "./Comment.id.ts";
import { ReplyId } from "./Reply.id.ts";

/**
 * A run set out to call the platform with the reply: recorded and
 * committed before the call leaves, so a run that finds it without an end
 * knows the reply may have gone out, and never sends it again.
 */
export class ReplyAttempted extends Domain.Event("ReplyAttempted", { replyId: ReplyId }) {}

/**
 * What the run does: `Send` the reply, its attempt recorded, or `Stop`:
 * the reply is no longer on its way.
 */
export const Call = Schema.Union([
  Schema.TaggedStruct("Send", { socialAccountId: SocialAccountId, startedAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Stop", {}),
]);
export type Call = typeof Call.Type;

/**
 * Ask to call the platform with a reply. Sent by the `Delivery` saga just
 * before the call. Never refused: a reply no longer pending, or one an
 * earlier run already set out to send (to be looked up, never sent again),
 * records nothing and answers `Stop`.
 */
export class StartReply extends Domain.Command(
  "StartReply",
  {
    input: { commentId: CommentId, replyId: ReplyId },
    events: [ReplyAttempted],
    reply: { call: Call },
  },
  {
    description:
      "Records that a reply is about to be sent, or answers that it must be looked up, or not sent.",
  },
) {}
