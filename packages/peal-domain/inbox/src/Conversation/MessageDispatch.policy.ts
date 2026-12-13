import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { strandedAfter } from "../Comment/HandOverReply.command.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { HandOverMessage } from "./HandOverMessage.command.ts";
import { MessageDelivery } from "./MessageDelivery.saga.ts";
import { MessageWritten } from "./SendMessage.command.ts";

/**
 * Whenever a message is written, send it, and arm its hour: one whose call
 * has not started by then fails `stranded`. The run is keyed by the
 * message and the deadline's command id names it, so a policy that runs
 * twice sends once.
 */
export class MessageDispatch extends Domain.Policy(
  "MessageDispatch",
  { from: Conversation, on: [MessageWritten] },
  {
    description:
      "Starts sending each message written, and arms the hour after which an unstarted one fails.",
  },
) {}

export const MessageDispatchLive = MessageDispatch.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const deliveries = yield* MessageDelivery;

    return Effect.fn(function* ({ source, event }) {
      yield* deliveries.start(event.messageId, {
        conversationId: source.id,
        messageId: event.messageId,
      });
      yield* conversations.schedule(
        HandOverMessage.make({ conversationId: source.id, messageId: event.messageId }),
        {
          after: strandedAfter,
          commandId: `handover:${event.messageId}`,
        },
      );
    });
  }),
);
