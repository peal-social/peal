import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { DmRichPayload } from "../Automation/DmPayload.ts";
import { Comment } from "./Comment.aggregate.ts";
import { ReplyId } from "./Reply.id.ts";

/**
 * What the social accounts' gate reads to send a reply, by the comment's id: the
 * social account, and each reply's text and whether it is still pending (the gate
 * makes no request for one that is not). Internal: no middleware, served
 * only in process.
 */
export class Outgoing extends Domain.View(
  "Outgoing",
  {
    from: [Comment],
    key: Comment,
    state: Schema.Struct({
      socialAccountId: Schema.NullOr(SocialAccountId),
      replies: Schema.Array(
        Schema.Struct({
          replyId: ReplyId,
          text: Schema.String,
          pending: Schema.Boolean,
          automated: Schema.optionalKey(Schema.Boolean),
          attachmentUrl: Schema.optionalKey(Schema.String),
          dmPayload: Schema.optionalKey(DmRichPayload),
        }),
      ),
    }),
    initial: { socialAccountId: null, replies: [] },
    evolve: {
      ReplyWritten: (v, e) => ({
        socialAccountId: e.socialAccountId,
        replies: [
          ...v.replies,
          {
            replyId: e.replyId,
            text: e.text,
            pending: true,
            ...(e.automationId !== null ? { automated: true } : {}),
            ...(e.attachmentUrl === undefined ? {} : { attachmentUrl: e.attachmentUrl }),
          },
        ],
      }),
      ReplySent: (v, e) => ({
        ...v,
        replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)),
      }),
      ReplyFailed: (v, e) => ({
        ...v,
        replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)),
      }),
      ReplyUnconfirmed: (v, e) => ({
        ...v,
        replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)),
      }),
      // A private reply's text and standing, beside the public ones: their ids differ (`#private-<n>`).
      PrivateReplyWritten: (v, e) => ({
        socialAccountId: e.socialAccountId,
        replies: [
          ...v.replies,
          {
            replyId: e.replyId,
            text: e.text,
            pending: true,
            ...(e.automationId !== undefined && e.automationId !== null ? { automated: true } : {}),
            ...(e.dmPayload === undefined ? {} : { dmPayload: e.dmPayload }),
          },
        ],
      }),
      PrivateReplySent: (v, e) => ({
        ...v,
        replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)),
      }),
      PrivateReplyFailed: (v, e) => ({
        ...v,
        replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)),
      }),
      PrivateReplyUnconfirmed: (v, e) => ({
        ...v,
        replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)),
      }),
    },
  },
  { description: "A comment's replies, for the platforms' gate to send, in process only." },
) {}
