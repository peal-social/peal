import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { Comment } from "./Comment.aggregate.ts";
import { ReplyId } from "./Reply.id.ts";

/**
 * What the accounts' gate reads to send a reply, by the comment's id: the
 * account, and each reply's text and whether it is still pending (the gate
 * makes no request for one that is not). Internal: no middleware, served
 * only in process.
 */
export class Outgoing extends Domain.View(
  "Outgoing",
  {
    from: [Comment],
    key: Comment,
    state: Schema.Struct({
      accountId: Schema.NullOr(ChannelId),
      replies: Schema.Array(Schema.Struct({ replyId: ReplyId, text: Schema.String, pending: Schema.Boolean })),
    }),
    initial: { accountId: null, replies: [] },
    evolve: {
      ReplyWritten: (v, e) => ({
        accountId: e.accountId,
        replies: [...v.replies, { replyId: e.replyId, text: e.text, pending: true }],
      }),
      ReplySent: (v, e) => ({ ...v, replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)) }),
      ReplyFailed: (v, e) => ({ ...v, replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)) }),
      ReplyUnconfirmed: (v, e) => ({
        ...v,
        replies: v.replies.map((r) => (r.replyId === e.replyId ? { ...r, pending: false } : r)),
      }),
    },
  },
  { description: "A comment's replies, for the platforms' gate to send, in process only." },
) {}
