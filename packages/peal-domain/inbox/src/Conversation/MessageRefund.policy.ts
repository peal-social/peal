import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance } from "../Comment/Allowance.external.ts";
import { MessageConfirmed } from "./ConfirmMessage.command.ts";
import { Conversation, messageOf } from "./Conversation.aggregate.ts";
import { messageClaimIdOf } from "./Message.id.ts";
import { MessageFailed } from "./MessageFailed.event.ts";

/**
 * Whenever a message ends as never sent (failed, or confirmed not found),
 * give its outbound message back, in the month it was claimed. Releasing a
 * claim never made does nothing, so this is safe to run twice.
 */
export class MessageRefund extends Domain.Policy(
  "MessageRefund",
  { from: Conversation, on: [MessageFailed, MessageConfirmed] },
  { description: "Gives back the outbound message of a direct message that never went out." },
) {}

export const MessageRefundLive = MessageRefund.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const allowance = yield* Allowance;
    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "MessageConfirmed" && event.found) return;
      const s = yield* conversations.get(source);
      const message = messageOf(s, event.messageId);
      if (s._tag !== "Known" || message === undefined) return;
      yield* allowance.release({
        claimId: messageClaimIdOf(message.messageId),
        workspaceId: s.workspaceId,
        at: message.writtenAt,
      });
    });
  }),
);
