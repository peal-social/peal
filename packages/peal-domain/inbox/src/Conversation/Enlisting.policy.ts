import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ListConversation } from "../SocialAccount/ListConversation.command.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { ConversationMarkedRead } from "./MarkConversationRead.command.ts";
import { MessageWritten } from "./SendMessage.command.ts";

/**
 * Whenever the workspace acts in a conversation, its social account
 * remembers it, so the social account's departure and the workspace's
 * erasure reach its history. Listing twice records nothing.
 */
export class Enlisting extends Domain.Policy(
  "Enlisting",
  { from: Conversation, on: [MessageWritten, ConversationMarkedRead] },
  { description: "Has a conversation's social account remember it, for departures and erasure." },
) {}

export const EnlistingLive = Enlisting.toLayer(
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccount;

    return Effect.fn(function* ({ source, event }) {
      yield* socialAccounts.send(
        ListConversation.make({
          socialAccountId: event.socialAccountId,
          conversationId: source.id,
        }),
      );
    });
  }),
);
