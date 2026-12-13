import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ConversationAccepted } from "./AcceptConversation.command.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { ConversationStore } from "./ConversationStore.ts";
import { ConversationDeleted } from "./DeleteConversation.command.ts";
import { ConversationMarkedRead } from "./MarkConversationRead.command.ts";
import { ConversationStatusChanged } from "./SetConversationStatus.command.ts";

/**
 * Projects conversation lifecycle state (last read instant, active/archived
 * status, accepted requests, and deletions) into the conversations store so
 * list and search queries stay strongly consistent.
 */
export class Reading extends Domain.Projection(
  "Reading",
  {
    from: [Conversation],
    key: Conversation,
    on: [
      ConversationMarkedRead,
      ConversationStatusChanged,
      ConversationAccepted,
      ConversationDeleted,
    ],
  },
  {
    description:
      "Projects conversation read state, status, acceptance, and deletion into the store.",
  },
) {}

export const ReadingLive = Reading.toLayer(
  Effect.gen(function* () {
    const store = yield* ConversationStore;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          switch (event._tag) {
            case "ConversationMarkedRead":
              yield* store.markRead(key.id, envelope.at);
              break;
            case "ConversationStatusChanged":
              yield* store.setStatus(key.id, event.status);
              break;
            case "ConversationAccepted":
              yield* store.acceptRequest(key.id);
              break;
            case "ConversationDeleted":
              yield* store.deleteConversation(key.id);
              break;
          }
        }
      }),
      rewrite: Effect.fn(function* () {}),
    };
  }),
);
