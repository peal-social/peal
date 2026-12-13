import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance } from "./Allowance.external.ts";
import { Comment, privateReplyOf, replyOf } from "./Comment.aggregate.ts";
import { PrivateReplyConfirmed } from "./ConfirmPrivateReply.command.ts";
import { ReplyConfirmed } from "./ConfirmReply.command.ts";
import { PrivateReplyFailed } from "./PrivateReplyFailed.event.ts";
import { claimIdOf } from "./Reply.id.ts";
import { refundsOnFailure } from "./Reply.ts";
import { ReplyFailed } from "./ReplyFailed.event.ts";

/**
 * Whenever a reply, public or private, ends as never sent (failed, handed
 * over, or confirmed not found by a member), give its outbound message
 * back to billing, in the month it was claimed. One billing refused is
 * left alone (`refundsOnFailure`): it claimed nothing. `release` gives back
 * only what the claim counted, once, even before a slow run's claim, so
 * this is safe to run twice, and beside the run's own release.
 */
export class Refund extends Domain.Policy(
  "Refund",
  { from: Comment, on: [ReplyFailed, ReplyConfirmed, PrivateReplyFailed, PrivateReplyConfirmed] },
  { description: "Gives back the outbound message of a reply that never went out." },
) {}

export const RefundLive = Refund.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ source, event }) {
      if (
        (event._tag === "ReplyConfirmed" || event._tag === "PrivateReplyConfirmed") &&
        event.found
      )
        return;
      if (
        (event._tag === "ReplyFailed" || event._tag === "PrivateReplyFailed") &&
        !refundsOnFailure(event.reason)
      )
        return;
      const s = yield* comments.get(source);
      const reply =
        event._tag === "ReplyFailed" || event._tag === "ReplyConfirmed"
          ? replyOf(s, event.replyId)
          : privateReplyOf(s, event.replyId);
      if (s._tag !== "Known" || reply === undefined) return;
      yield* allowance.release({
        claimId: claimIdOf(reply.replyId),
        workspaceId: s.workspaceId,
        at: reply.writtenAt,
      });
    });
  }),
);
