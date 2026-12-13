import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { Comment } from "../Comment/Comment.aggregate.ts";
import { PrivateReplyConfirmed } from "../Comment/ConfirmPrivateReply.command.ts";
import { ReplyConfirmed } from "../Comment/ConfirmReply.command.ts";
import { PrivateReplySent, PrivateReplyUnconfirmed } from "../Comment/EndPrivateReply.command.ts";
import { ReplySent, ReplyUnconfirmed } from "../Comment/EndReply.command.ts";
import { PrivateReplyFailed } from "../Comment/PrivateReplyFailed.event.ts";
import { ReplyFailed } from "../Comment/ReplyFailed.event.ts";
import { ReplyWritten } from "../Comment/ReplyWritten.event.ts";
import { MatchIndex } from "./MatchIndex.ts";

/**
 * Mirrors comment delivery outcomes (DM private replies and public replies)
 * onto each automation's execution log in `MatchIndex` so customers can
 * inspect `pending`, `sent`, `failed`, `skipped`, and `gated` outcomes plus
 * machine-readable failure codes.
 */
export class MatchDelivery extends Domain.Projection(
  "MatchDelivery",
  {
    from: [Comment],
    key: Comment,
    on: [
      ReplyWritten,
      ReplySent,
      ReplyFailed,
      ReplyUnconfirmed,
      ReplyConfirmed,
      PrivateReplySent,
      PrivateReplyFailed,
      PrivateReplyUnconfirmed,
      PrivateReplyConfirmed,
    ],
  },
  {
    description:
      "Updates automation execution log entries as automated DMs and public replies settle.",
  },
) {}

export const MatchDeliveryLive = MatchDelivery.toLayer(
  Effect.gen(function* () {
    const index = yield* MatchIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          yield* Match.valueTags(event, {
            ReplyWritten: (e) =>
              e.automationId === null
                ? Effect.void
                : index.attachPublicReply({
                    automationId: e.automationId,
                    commentId: key.id,
                    publicReplyId: e.replyId,
                    at: envelope.at,
                  }),
            ReplySent: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "reply",
                deliveryStatus: "sent",
                failureCode: null,
                at: envelope.at,
              }),
            ReplyFailed: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "reply",
                deliveryStatus: "failed",
                failureCode: e.reason,
                at: envelope.at,
              }),
            ReplyUnconfirmed: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "reply",
                deliveryStatus: "unconfirmed",
                failureCode: e.reason,
                at: envelope.at,
              }),
            ReplyConfirmed: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "reply",
                deliveryStatus: e.found ? "sent" : "failed",
                failureCode: e.found ? null : "notSent",
                at: envelope.at,
              }),
            PrivateReplySent: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "dm",
                deliveryStatus: "sent",
                failureCode: null,
                at: envelope.at,
              }),
            PrivateReplyFailed: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "dm",
                deliveryStatus: "failed",
                failureCode: e.reason,
                at: envelope.at,
              }),
            PrivateReplyUnconfirmed: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "dm",
                deliveryStatus: "unconfirmed",
                failureCode: e.reason,
                at: envelope.at,
              }),
            PrivateReplyConfirmed: (e) =>
              index.settleReply({
                replyId: e.replyId,
                kind: "dm",
                deliveryStatus: e.found ? "sent" : "failed",
                failureCode: e.found ? null : "notSent",
                at: envelope.at,
              }),
          });
        }
      }),
      // DropAutomation removes the automation's match rows via Matching.rewrite.
      rewrite: () => Effect.void,
    };
  }),
);
