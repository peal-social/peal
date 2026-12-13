import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { MessageConfirmed } from "./ConfirmMessage.command.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { conversationsKeptFor } from "./ConversationStore.ts";
import { MessageSent, MessageUnconfirmed } from "./EndMessage.command.ts";
import { ConversationMarkedRead } from "./MarkConversationRead.command.ts";
import { MessageFailed } from "./MessageFailed.event.ts";
import { RemoveConversation } from "./RemoveConversation.command.ts";

/**
 * A conversation's clock: 30 days after each settled message or read, its
 * removal is due (`remove-conversation:<id>`, armed again by each, so the
 * last one counts). A message still on its way keeps it; the removal then
 * finds it and records nothing, and the message's end arms it again.
 */
export class ConversationRetention extends Domain.Policy(
  "ConversationRetention",
  {
    from: Conversation,
    on: [MessageSent, MessageFailed, MessageUnconfirmed, MessageConfirmed, ConversationMarkedRead],
  },
  {
    description:
      "Arms the removal of what the workspace did in a conversation, 30 days after the last of it.",
  },
) {}

export const ConversationRetentionLive = ConversationRetention.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;

    return Effect.fn(function* ({ source, envelope }) {
      yield* conversations.schedule(RemoveConversation.make({ conversationId: source.id }), {
        at: DateTime.addDuration(envelope.at, conversationsKeptFor),
        commandId: `remove-conversation:${source.id}`,
      });
    });
  }),
);
