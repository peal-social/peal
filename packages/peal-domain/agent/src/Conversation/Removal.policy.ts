import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Sessions } from "../Sessions.external.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { ConversationDeleted } from "./DeleteConversation.command.ts";
import { DropConversation } from "./DropConversation.rewrite.ts";
import { ConversationErased } from "./EraseConversation.command.ts";
import { ConversationExpired } from "./ExpireConversation.command.ts";

/**
 * Whenever a conversation is deleted, expires or is erased, end its session (the
 * agent's transcript) and remove the conversation's events. The rewrite id
 * names it, so a redelivered event removes once.
 */
export class Removal extends Domain.Policy(
  "Removal",
  { from: Conversation, on: [ConversationDeleted, ConversationExpired, ConversationErased] },
  { description: "Removes a conversation deleted or past its retention, and its session." },
) {}

export const RemovalLive = Removal.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const sessions = yield* Sessions;

    return Effect.fn(function* ({ source }) {
      yield* sessions.end({ conversationId: source.id });
      yield* conversations
        .rewrite(source, DropConversation.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
