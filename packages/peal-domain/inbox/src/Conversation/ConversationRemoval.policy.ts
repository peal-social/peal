import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ReleaseConversation } from "../SocialAccount/ListConversation.command.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { DropConversation } from "./DropConversation.rewrite.ts";
import { ConversationRemoved } from "./RemoveConversation.command.ts";

/**
 * Whenever a conversation's retention ends, remove its history (the
 * messages sent and their texts), and let its social account go of it. The
 * rewrite id names it, so a redelivered event removes it once.
 */
export class ConversationRemoval extends Domain.Policy(
  "ConversationRemoval",
  { from: Conversation, on: [ConversationRemoved] },
  { description: "Removes what the workspace did in a conversation once its retention ends." },
) {}

export const ConversationRemovalLive = ConversationRemoval.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const socialAccounts = yield* SocialAccount;

    return Effect.fn(function* ({ source, event, envelope }) {
      yield* conversations
        .rewrite(source, DropConversation.make(), {
          rewriteId: `drop:${source.id}:${envelope.seq}`,
        })
        .pipe(Effect.orDie);
      yield* socialAccounts.send(
        ReleaseConversation.make({
          socialAccountId: event.socialAccountId,
          conversationId: source.id,
        }),
      );
    });
  }),
);
