import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { emptyRetention, retention } from "../Limits.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { ExpireConversation } from "./ExpireConversation.command.ts";
import { MessageSent } from "./SendMessage.command.ts";
import { ConversationStarted } from "./StartConversation.command.ts";

/**
 * Arm a conversation's deadline when it starts (a day), and again with
 * each message (90 days on): one command id per conversation, so each arms
 * the same deadline again and no cron sweeps conversations.
 */
export class Retention extends Domain.Policy(
  "Retention",
  { from: Conversation, on: [ConversationStarted, MessageSent] },
  {
    description:
      "Schedules the end of a conversation: a day after it starts, 90 days after its last message.",
  },
) {}

export const RetentionLive = Retention.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;

    return Effect.fn(function* ({ source, event, envelope }) {
      yield* conversations.schedule(ExpireConversation.make({ conversationId: source.id }), {
        at: DateTime.addDuration(
          envelope.at,
          event._tag === "ConversationStarted" ? emptyRetention : retention,
        ),
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
