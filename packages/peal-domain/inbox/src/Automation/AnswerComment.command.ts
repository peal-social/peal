import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CommentId } from "../Comment/Comment.id.ts";
import { ReplyId } from "../Comment/Reply.id.ts";
import { ReplyWritten } from "../Comment/ReplyWritten.event.ts";
import { SocialAccountReplied } from "../SocialAccount/SocialAccountReplied.event.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { AutomationId } from "./Automation.id.ts";

/**
 * An automation answered a comment: the reply is written (on the comment),
 * counted against its day and against the social account's. `authorKey` is the
 * store's digest of who wrote the comment, never who they are.
 */
export class AutomationTriggered extends Domain.Event("AutomationTriggered", {
  commentId: CommentId,
  replyId: ReplyId,
  authorKey: Schema.NullOr(Schema.String),
  day: Schema.String,
  repliesToday: Schema.Int,
}) {}

/**
 * Why an automation left a comment that matched unanswered: someone
 * answered it first (`answered`), it answered that person already
 * (`samePerson`), or its day (`dailyLimit`) or the social account's
 * (`socialAccountLimit`) was full. Persisted: add, never rename.
 */
export const SkipReason = Schema.Literals([
  "answered",
  "samePerson",
  "dailyLimit",
  "socialAccountLimit",
]);

/** An automation looked at a comment that matched, and left it. */
export class AutomationSkipped extends Domain.Event("AutomationSkipped", {
  commentId: CommentId,
  reason: SkipReason,
}) {}

/**
 * Answer a comment that holds one of an automation's keywords, as one
 * decision across the automation (its day, the people it answered), the
 * comment (one reply on its way at a time) and the social account (its day): all
 * commit, or none, so overlapping runs never pass a cap. Sent by
 * `Triggering`, which matched the keywords against the comment's text in
 * the store, with the command id `automation:<automationId>:<commentId>`.
 * Never refused: a comment the automation does not cover, written before
 * it answers, or already looked at records nothing.
 */
export class AnswerComment extends Domain.Command(
  "AnswerComment",
  {
    input: {
      automationId: AutomationId,
      commentId: CommentId,
      threadId: ThreadId,
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      postId: Schema.NullOr(PostId),
      writtenAt: Schema.DateTimeUtc,
      authorKey: Schema.NullOr(Schema.String),
    },
    events: [ReplyWritten, AutomationTriggered, AutomationSkipped, SocialAccountReplied],
  },
  { description: "Answers a comment that matched an automation, within its limits." },
) {}
