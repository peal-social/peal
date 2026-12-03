import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ReplyId } from "../Comment/Reply.id.ts";
import { ThreadId } from "./Thread.id.ts";

/** A run is about to call the platform to post a top-level comment: committed before the call. */
export class PostCommentAttempted extends Domain.Event("PostCommentAttempted", {
  replyId: ReplyId,
}) {}

/** Record that a run is about to send a top-level post comment. */
export class StartPostComment extends Domain.Command(
  "StartPostComment",
  {
    input: { threadId: ThreadId, replyId: ReplyId },
    events: [PostCommentAttempted],
    reply: {
      call: Schema.Union([
        Schema.TaggedStruct("Send", {
          socialAccountId: SocialAccountId,
          startedAt: Schema.DateTimeUtc,
        }),
        Schema.TaggedStruct("Stop", {}),
      ]),
    },
  },
  {
    description: "Records that a run is about to send a top-level comment on a post.",
  },
) {}
