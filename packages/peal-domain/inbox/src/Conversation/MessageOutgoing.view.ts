import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DmRichPayload } from "../Automation/DmPayload.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { MessageId } from "./Message.id.ts";
import {
  MessageButton,
  MessageCard,
  MessageTemplate,
  OutgoingAttachment,
  QuickReply,
} from "./RichPayload.ts";

const settled = (v: MessageOutgoingState, messageId: MessageId): MessageOutgoingState => ({
  ...v,
  messages: v.messages.map((message) =>
    message.messageId === messageId ? { ...message, pending: false } : message,
  ),
});

const MessageOutgoingState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  socialAccountId: Schema.NullOr(SocialAccountId),
  messages: Schema.Array(
    Schema.Struct({
      messageId: MessageId,
      text: Schema.String,
      pending: Schema.Boolean,
      humanAgent: Schema.Boolean,
      automated: Schema.optionalKey(Schema.Boolean),
      dmPayload: Schema.optionalKey(DmRichPayload),
      attachments: OutgoingAttachment.pipe(Schema.Array, Schema.optionalKey),
      buttons: MessageButton.pipe(Schema.Array, Schema.optionalKey),
      quickReplies: QuickReply.pipe(Schema.Array, Schema.optionalKey),
      cards: MessageCard.pipe(Schema.Array, Schema.optionalKey),
      template: Schema.optionalKey(MessageTemplate),
    }),
  ),
});
type MessageOutgoingState = typeof MessageOutgoingState.Type;

/**
 * What the social accounts' gate reads to send a message, by the
 * conversation's id: its workspace and social account, and each message's text
 * and whether it is still pending (the gate makes no request for one that
 * is not). Internal: no middleware, served in process only.
 */
export class MessageOutgoing extends Domain.View(
  "MessageOutgoing",
  {
    from: [Conversation],
    key: Conversation,
    state: MessageOutgoingState,
    initial: { workspaceId: null, socialAccountId: null, messages: [] },
    evolve: {
      MessageWritten: (v, e) => ({
        workspaceId: e.workspaceId,
        socialAccountId: e.socialAccountId,
        messages: [
          ...v.messages,
          {
            messageId: e.messageId,
            text: e.text,
            pending: true,
            humanAgent: e.humanAgent ?? false,
            ...(e.automated === undefined ? {} : { automated: e.automated }),
            ...(e.dmPayload === undefined ? {} : { dmPayload: e.dmPayload }),
            ...(e.attachments === undefined ? {} : { attachments: e.attachments }),
            ...(e.buttons === undefined ? {} : { buttons: e.buttons }),
            ...(e.quickReplies === undefined ? {} : { quickReplies: e.quickReplies }),
            ...(e.cards === undefined ? {} : { cards: e.cards }),
            ...(e.template === undefined ? {} : { template: e.template }),
          },
        ],
      }),
      MessageSent: (v, e) => settled(v, e.messageId),
      MessageFailed: (v, e) => settled(v, e.messageId),
      MessageUnconfirmed: (v, e) => settled(v, e.messageId),
    },
  },
  {
    description:
      "A conversation's messages sent from Peal, for the platforms' gate, in process only.",
  },
) {}
