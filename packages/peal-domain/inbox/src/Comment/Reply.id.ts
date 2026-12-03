import * as Schema from "effect/Schema";

/**
 * A reply to a comment or a review: `<commentId>#<n>` (or `<reviewId>#<n>`),
 * its rank among the replies to what it answers, so `decide` makes it
 * without randomness and a command sent again names the same reply.
 */
export const ReplyId = Schema.String.pipe(Schema.brand("ReplyId"));
export type ReplyId = typeof ReplyId.Type;

export const replyIdOf = (answered: string, n: number): ReplyId => ReplyId.make(`${answered}#${n}`);

/** A private reply to a comment's author: `<commentId>#private-<n>`, its rank among the comment's private replies. */
export const privateReplyIdOf = (commentId: string, n: number): ReplyId =>
  ReplyId.make(`${commentId}#private-${n}`);

/** The claim a reply makes on the workspace's outbound messages, given back if it never went out. */
export const claimIdOf = (replyId: ReplyId): string => `reply:${replyId}`;
