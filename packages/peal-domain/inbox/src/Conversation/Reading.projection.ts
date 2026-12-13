import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
          yield* Match.valueTags(event, {
            ConversationMarkedRead: () => store.markRead(key.id, envelope.at),
            ConversationStatusChanged: (e) => store.setStatus(key.id, e.status),
            ConversationAccepted: () => store.acceptRequest(key.id),
            ConversationDeleted: () => store.deleteConversation(key.id),
          });
        }
      }),
      rewrite: Effect.fn(function* () {}),
    };
  }),
);
