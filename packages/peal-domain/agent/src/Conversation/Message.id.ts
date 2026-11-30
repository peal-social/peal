import * as Schema from "effect/Schema";

/**
 * One message a person sends. The web app makes it (a UUIDv7, so messages
 * order by id), and it is the request id the session reads the message
 * under: a message sent twice reaches the session once.
 */
export const MessageId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).pipe(
  Schema.brand("MessageId"),
);
export type MessageId = typeof MessageId.Type;
