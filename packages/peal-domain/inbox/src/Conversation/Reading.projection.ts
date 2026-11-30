import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Conversation } from "./Conversation.aggregate.ts";
import { ConversationStore } from "./ConversationStore.ts";
import { ConversationMarkedRead } from "./MarkConversationRead.command.ts";

/**
 * When a member last read each conversation, beside the conversation in
 * the store, so its list says which wait. The store keeps the later of
 * two reads, so a replay converges.
 */
export class Reading extends Domain.Projection(
  "Reading",
  { from: [Conversation], key: Conversation, on: [ConversationMarkedRead] },
  { description: "When each conversation was last read, for the conversations' list." },
) {}

export const ReadingLive = Reading.toLayer(
  Effect.gen(function* () {
    const store = yield* ConversationStore;
    return {
      write: Effect.fn(function* (batch) {
        for (const { key, envelope } of batch) yield* store.markRead(key.id, envelope.at);
      }),
      rewrite: Effect.fn(function* () {}),
    };
  }),
);
