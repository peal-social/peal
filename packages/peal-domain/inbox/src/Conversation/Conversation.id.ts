import * as Schema from "effect/Schema";

/**
 * A conversation's id in Peal, as the collector made it when it first read
 * the conversation on its social account: the same conversation read again
 * keeps it. Never the platform's id, which only the conversations' store
 * keeps.
 */
export const ConversationId = Schema.String.pipe(Schema.brand("ConversationId"));
export type ConversationId = typeof ConversationId.Type;
