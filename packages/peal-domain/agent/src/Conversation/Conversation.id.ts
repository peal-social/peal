import * as Schema from "effect/Schema";

/** One conversation a person has with the agent. Its session is keyed by it too. */
export const ConversationId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(200),
).pipe(Schema.brand("ConversationId"));
export type ConversationId = typeof ConversationId.Type;
