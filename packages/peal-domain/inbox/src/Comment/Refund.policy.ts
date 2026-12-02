import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance } from "./Allowance.external.ts";
import { Comment, privateReplyOf, replyOf } from "./Comment.aggregate.ts";
import { PrivateReplyConfirmed } from "./ConfirmPrivateReply.command.ts";
import { ReplyConfirmed } from "./ConfirmReply.command.ts";
import { PrivateReplyFailed } from "./PrivateReplyFailed.event.ts";
import { refundsOnFailure } from "./Reply.ts";
import { claimIdOf } from "./Reply.id.ts";
import { ReplyFailed } from "./ReplyFailed.event.ts";

/**
 * Whenever a reply, public or private, ends as never sent after its call
 * set out (failed, or confirmed not found by a member), give its outbound
 * message back to billing, in the month it was claimed. Billing gives back
 * a unit whatever claimed it, so a reply that never claimed is left alone
 * (`refundsOnFailure`): one billing refused, or one handed over before its
 * call, whose run gives back what it claimed. Billing keeps the release's
 * command id, so this is safe to run twice.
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
      if ((event._tag === "ReplyConfirmed" || event._tag === "PrivateReplyConfirmed") && event.found) return;
      if ((event._tag === "ReplyFailed" || event._tag === "PrivateReplyFailed") && !refundsOnFailure(event.reason)) return;
      const s = yield* comments.get(source);
      const reply =
        event._tag === "ReplyFailed" || event._tag === "ReplyConfirmed"
          ? replyOf(s, event.replyId)
          : privateReplyOf(s, event.replyId);
      if (s._tag !== "Known" || reply === undefined) return;
      yield* allowance.release({ claimId: claimIdOf(reply.replyId), workspaceId: s.workspaceId, at: reply.writtenAt });
    });
  }),
);
