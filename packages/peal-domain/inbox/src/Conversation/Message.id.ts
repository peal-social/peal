import * as Schema from "effect/Schema";

/**
 * A message the workspace sends in a conversation: `<conversationId>#<n>`,
 * its rank among the messages sent there, so `decide` makes it without
 * randomness and a command sent again names the same message. The messages
 * others send are the conversations' store's, by the platform's ids.
 */
export const MessageId = Schema.String.pipe(Schema.brand("MessageId"));
export type MessageId = typeof MessageId.Type;

export const messageIdOf = (conversationId: string, n: number): MessageId =>
  MessageId.make(`${conversationId}#${n}`);

/** The claim a message makes on the workspace's outbound messages, given back if it never went out. */
export const messageClaimIdOf = (messageId: MessageId): string => `message:${messageId}`;
