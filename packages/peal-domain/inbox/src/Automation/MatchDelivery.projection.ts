import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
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
          switch (event._tag) {
            case "ReplyWritten":
              if (event.automationId !== null) {
                yield* index.attachPublicReply({
                  automationId: event.automationId,
                  commentId: key.id,
                  publicReplyId: event.replyId,
                  at: envelope.at,
                });
              }
              break;
            case "ReplySent":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "reply",
                deliveryStatus: "sent",
                failureCode: null,
                at: envelope.at,
              });
              break;
            case "ReplyFailed":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "reply",
                deliveryStatus: "failed",
                failureCode: event.reason,
                at: envelope.at,
              });
              break;
            case "ReplyUnconfirmed":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "reply",
                deliveryStatus: "unconfirmed",
                failureCode: event.reason,
                at: envelope.at,
              });
              break;
            case "ReplyConfirmed":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "reply",
                deliveryStatus: event.found ? "sent" : "failed",
                failureCode: event.found ? null : "notSent",
                at: envelope.at,
              });
              break;
            case "PrivateReplySent":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "dm",
                deliveryStatus: "sent",
                failureCode: null,
                at: envelope.at,
              });
              break;
            case "PrivateReplyFailed":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "dm",
                deliveryStatus: "failed",
                failureCode: event.reason,
                at: envelope.at,
              });
              break;
            case "PrivateReplyUnconfirmed":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "dm",
                deliveryStatus: "unconfirmed",
                failureCode: event.reason,
                at: envelope.at,
              });
              break;
            case "PrivateReplyConfirmed":
              yield* index.settleReply({
                replyId: event.replyId,
                kind: "dm",
                deliveryStatus: event.found ? "sent" : "failed",
                failureCode: event.found ? null : "notSent",
                at: envelope.at,
              });
              break;
          }
        }
      }),
      // DropAutomation removes the automation's match rows via Matching.rewrite.
      rewrite: () => Effect.void,
    };
  }),
);
