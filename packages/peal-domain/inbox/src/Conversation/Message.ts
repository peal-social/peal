import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { ReplyStatus } from "../Comment/Reply.ts";
import { MessageId } from "./Message.id.ts";
import {
  MessageButton,
  MessageCard,
  MessageTemplate,
  OutgoingAttachment,
  QuickReply,
} from "./RichPayload.ts";

// From packages/peal-server/src/engagement/domain/outgoing-message.ts on main.

/** The longest message, in characters, whatever the platform; each may take less (`ConversationFacts.maxLength`). */
export const maxMessageLength = 5_000;

/**
 * A direct message the workspace sends in a conversation, as the social account.
 * Sent once, as a reply to a comment is: `Pending` (its attempt recorded
 * before the call), `Sent`, `Failed`, or `Unconfirmed` for a member to
 * settle. Its text is the workspace's own words; what others wrote is in
 * the conversations' store.
 */
export const Message = Schema.Struct({
  messageId: MessageId,
  text: Schema.String,
  /** The member who wrote it; null for an API key's. */
  authorId: Schema.NullOr(UserId),
  writtenAt: Schema.DateTimeUtc,
  status: ReplyStatus,
  attachments: OutgoingAttachment.pipe(Schema.Array, Schema.optionalKey),
  buttons: MessageButton.pipe(Schema.Array, Schema.optionalKey),
  quickReplies: QuickReply.pipe(Schema.Array, Schema.optionalKey),
  cards: MessageCard.pipe(Schema.Array, Schema.optionalKey),
  template: Schema.optionalKey(MessageTemplate),
});
export type Message = typeof Message.Type;

/** Whether a message is on its way or in doubt: then no other may start in its conversation. */
export const blocks = (message: Message): boolean =>
  message.status._tag === "Pending" || message.status._tag === "Unconfirmed";
