import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DmRichPayload } from "../Automation/DmPayload.ts";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { MessagesUnavailable } from "../SocialAccount/MessagesUnavailable.rejection.ts";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationLookup } from "./ConversationLookup.middleware.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { MessageId } from "./Message.id.ts";
import { MessagesOff } from "./MessagesOff.rejection.ts";
import { PayloadNotSupported } from "./PayloadNotSupported.rejection.ts";
import {
  MessageButton,
  MessageCard,
  MessageTemplate,
  OutgoingAttachment,
  QuickReply,
} from "./RichPayload.ts";

/**
 * A message is written in a conversation and on its way: `MessageDelivery`
 * sends it, once. The first event of a conversation's history carries
 * where it lives.
 */
export class MessageWritten extends Domain.Event("MessageWritten", {
  messageId: MessageId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  text: Schema.String,
  authorId: Schema.NullOr(UserId),
  /**
   * Whether it may go under Meta's Human Agent tag: written by a person in
   * their own session where the operator's app holds the feature. The
   * delivery reads it, so a message let through inside the 24 hours and
   * delivered after them is refused rather than tagged. Absent: false.
   */
  humanAgent: Schema.optionalKey(Schema.Boolean),
  automated: Schema.optionalKey(Schema.Boolean),
  dmPayload: Schema.optionalKey(DmRichPayload),
  attachments: OutgoingAttachment.pipe(Schema.Array, Schema.optionalKey),
  buttons: MessageButton.pipe(Schema.Array, Schema.optionalKey),
  quickReplies: QuickReply.pipe(Schema.Array, Schema.optionalKey),
  cards: MessageCard.pipe(Schema.Array, Schema.optionalKey),
  template: Schema.optionalKey(MessageTemplate),
}) {}

/** A message of the conversation is on its way or in doubt: never two at once. Confirm the one in doubt, or wait for it. */
export class MessagePending extends Domain.Rejection(
  "MessagePending",
  { messageId: MessageId },
  {
    httpApiStatus: 409,
    description: "A message in this conversation is on its way or waits to be confirmed.",
  },
) {}

/**
 * The platform's window to answer the person is shut: on Meta's platforms
 * 24 hours after their last message (`closedAt`), and from the start in a
 * conversation nobody else wrote in (null): Peal never starts one.
 */
export class WindowClosed extends Domain.Rejection(
  "WindowClosed",
  { closedAt: Schema.NullOr(Schema.DateTimeUtc) },
  {
    httpApiStatus: 409,
    description:
      "The platform no longer lets the account answer in this conversation, or nobody else wrote in it yet.",
  },
) {}

/**
 * Send a direct message in a conversation, as its social account. Sent once:
 * written now, then sent by `MessageDelivery`; one whose outcome is
 * unknown is never sent again. Each claims one of the workspace's outbound
 * messages, given back if it never goes out. An application sends only
 * with the workspace's consent.
 */
export class SendMessage extends Domain.Command(
  "SendMessage",
  {
    middleware: [Session, Audited, ConversationLookup],
    input: {
      conversationId: ConversationId,
      text: Schema.String,
      attachments: OutgoingAttachment.pipe(Schema.Array, Schema.optionalKey),
      buttons: MessageButton.pipe(Schema.Array, Schema.optionalKey),
      quickReplies: QuickReply.pipe(Schema.Array, Schema.optionalKey),
      cards: MessageCard.pipe(Schema.Array, Schema.optionalKey),
      template: Schema.optionalKey(MessageTemplate),
    },
    events: [MessageWritten],
    rejects: [
      MissingPermission,
      ConsentNeeded,
      ConversationNotFound,
      MessagesOff,
      MessagesUnavailable,
      WindowClosed,
      ReplyEmpty,
      ReplyTooLong,
      PayloadNotSupported,
      MessagePending,
    ],
    reply: { messageId: MessageId },
  },
  {
    description:
      "Sends a direct message in a conversation, as its social account. Sent once; one whose outcome is unknown waits for a person to confirm it. Needs messages:send.",
  },
) {}
