import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ReplyId } from "../Comment/Reply.id.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Top-level post comments waiting to go out, for the gate to read in process.
 */
export class ThreadOutgoing extends Domain.View(
  "ThreadOutgoing",
  {
    from: [Thread],
    key: Thread,
    state: Schema.Struct({
      socialAccountId: Schema.NullOr(SocialAccountId),
      platformPostId: Schema.NullOr(Schema.String),
      comments: Schema.Array(
        Schema.Struct({
          replyId: ReplyId,
          text: Schema.String,
          pending: Schema.Boolean,
          attachmentUrl: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
    initial: { socialAccountId: null, platformPostId: null, comments: [] },
    evolve: {
      ThreadFollowed: (v, e) => ({
        ...v,
        socialAccountId: e.socialAccountId,
        platformPostId: e.platformPostId,
      }),
      PostCommentWritten: (v, e) => ({
        ...v,
        socialAccountId: e.socialAccountId,
        comments: [
          ...v.comments,
          {
            replyId: e.replyId,
            text: e.text,
            pending: true,
            ...(e.attachmentUrl === undefined ? {} : { attachmentUrl: e.attachmentUrl }),
          },
        ],
      }),
      PostCommentSent: (v, e) => ({
        ...v,
        comments: v.comments.map((c) => (c.replyId === e.replyId ? { ...c, pending: false } : c)),
      }),
      PostCommentFailed: (v, e) => ({
        ...v,
        comments: v.comments.map((c) => (c.replyId === e.replyId ? { ...c, pending: false } : c)),
      }),
      PostCommentUnconfirmed: (v, e) => ({
        ...v,
        comments: v.comments.map((c) => (c.replyId === e.replyId ? { ...c, pending: false } : c)),
      }),
    },
  },
  { description: "Top-level post comments waiting to be sent, in process only." },
) {}
