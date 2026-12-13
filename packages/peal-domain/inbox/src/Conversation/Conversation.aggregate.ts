import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { isInPerson } from "peal-domain-shared/Credential";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { checkText } from "../Comment/Comment.aggregate.ts";
import { NotUnconfirmed } from "../Comment/ConfirmReply.command.ts";
import type { ReplyStatus } from "../Comment/Reply.ts";
import { readMessages, sendMessages } from "../Permissions.ts";
import { windowOf, windowOpen } from "../Platform.ts";
import { MessagesUnavailable } from "../SocialAccount/MessagesUnavailable.rejection.ts";
import { AcceptConversation, ConversationAccepted } from "./AcceptConversation.command.ts";
import { ConfirmMessage, MessageConfirmed, MessageNotFound } from "./ConfirmMessage.command.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationFacts } from "./ConversationFacts.context.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { conversationsKeptFor } from "./ConversationStore.ts";
import { ConversationDeleted, DeleteConversation } from "./DeleteConversation.command.ts";
import { EndMessage, MessageSent, MessageUnconfirmed } from "./EndMessage.command.ts";
import { HandOverMessage } from "./HandOverMessage.command.ts";
import { ConversationMarkedRead, MarkConversationRead } from "./MarkConversationRead.command.ts";
import { type MessageId, messageIdOf } from "./Message.id.ts";
import { blocks, Message } from "./Message.ts";
import { MessageFailed } from "./MessageFailed.event.ts";
import { MessagesOff } from "./MessagesOff.rejection.ts";
import { messagesActing } from "./Messaging.ts";
import { ConversationRemoved, RemoveConversation } from "./RemoveConversation.command.ts";
import { hasRichContent, validateRichPayload } from "./RichPayload.ts";
import {
  MessagePending,
  MessageWritten,
  SendMessage,
  WindowClosed,
} from "./SendMessage.command.ts";
import {
  ConversationStatusChanged,
  SetConversationStatus,
} from "./SetConversationStatus.command.ts";
import { MessageAttempted, StartMessage } from "./StartMessage.command.ts";

/**
 * What the workspace did in one conversation: the messages it sent (one on
 * its way or in doubt at a time, each sent once) and when a member last
 * read it. A conversation nobody acted in has no history here: what it
 * says, and who is in it, are in the conversations' store.
 */
export const ConversationState = Schema.Union([
  Schema.TaggedStruct("Absent", {
    /** Next unused message sequence number, kept across deletions so saga/claim ids never collide. */
    nextMessage: Schema.optionalKey(Schema.Int),
  }),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    messages: Schema.Array(Message),
    readAt: Schema.NullOr(Schema.DateTimeUtc),
    /** When anything last happened here: what its 30 days of retention count from. */
    lastActivityAt: Schema.DateTimeUtc,
    /** Next unused message sequence number, strictly monotonic across the conversation's history. */
    nextMessage: Schema.optionalKey(Schema.Int),
  }),
]);
export type ConversationState = typeof ConversationState.Type;

const sequenceOf = (id: string): number => {
  const hash = id.lastIndexOf("#");
  if (hash === -1) return 0;
  const n = Number(id.slice(hash + 1));
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

const lastMessageNumber = (s: ConversationState): number => {
  const fromCounter = s.nextMessage !== undefined ? s.nextMessage - 1 : 0;
  if (s._tag !== "Known") return fromCounter;
  let max = Math.max(fromCounter, s.messages.length);
  for (const message of s.messages) {
    max = Math.max(max, sequenceOf(message.messageId));
  }
  return max;
};

/**
 * Next unused message sequence number for a conversation at stream `version`.
 * Preserves the high-water mark across `DeleteConversation`, `RemoveConversation`,
 * and `DropConversation` delete rewrites (which reset state to `initial` while
 * preserving `version`).
 */
export const nextMessageNumber = (s: ConversationState, version: number): number => {
  if (s._tag === "Known") return lastMessageNumber(s) + 1;
  if (s.nextMessage !== undefined) return s.nextMessage;
  return version + 1;
};

const absentWithCounter = (s: ConversationState): ConversationState => {
  const next = lastMessageNumber(s) + 1;
  return next > 1 ? { _tag: "Absent", nextMessage: next } : { _tag: "Absent" };
};

interface CarriedNextMessage {
  readonly nextMessage?: number;
}

const carriedNextMessage = (
  s: Extract<ConversationState, { readonly _tag: "Absent" }>,
  seq?: number,
): CarriedNextMessage => {
  if (s.nextMessage !== undefined) return { nextMessage: s.nextMessage };
  return seq !== undefined && seq > 1 ? { nextMessage: seq } : {};
};

/** The message with this id. */
export const messageOf = (s: ConversationState, messageId: MessageId): Message | undefined =>
  s._tag === "Known" ? s.messages.find((message) => message.messageId === messageId) : undefined;

const pendingOf = (s: ConversationState, messageId: MessageId) => {
  const message = messageOf(s, messageId);
  return message !== undefined && message.status._tag === "Pending" ? message.status : undefined;
};

const withStatus = (
  s: ConversationState,
  messageId: MessageId,
  status: ReplyStatus,
  at: DateTime.Utc,
): ConversationState =>
  s._tag === "Known"
    ? {
        ...s,
        lastActivityAt: at,
        messages: s.messages.map((message) =>
          message.messageId === messageId ? { ...message, status } : message,
        ),
      }
    : s;

/** How each event changes a conversation, shared by the aggregate and its member view. */
export const fold = {
  MessageWritten: (
    s: ConversationState,
    e: MessageWritten,
    at: DateTime.Utc,
  ): ConversationState => {
    const message: Message = {
      messageId: e.messageId,
      text: e.text,
      authorId: e.authorId,
      writtenAt: at,
      status: { _tag: "Pending", attemptedAt: null },
      ...(e.attachments === undefined ? {} : { attachments: e.attachments }),
      ...(e.buttons === undefined ? {} : { buttons: e.buttons }),
      ...(e.quickReplies === undefined ? {} : { quickReplies: e.quickReplies }),
      ...(e.cards === undefined ? {} : { cards: e.cards }),
      ...(e.template === undefined ? {} : { template: e.template }),
    };
    const nextMessage = Math.max(lastMessageNumber(s) + 1, sequenceOf(e.messageId) + 1);
    return s._tag === "Known"
      ? { ...s, messages: [...s.messages, message], lastActivityAt: at, nextMessage }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          messages: [message],
          readAt: null,
          lastActivityAt: at,
          nextMessage,
        };
  },
  MessageAttempted: (
    s: ConversationState,
    e: MessageAttempted,
    at: DateTime.Utc,
  ): ConversationState => withStatus(s, e.messageId, { _tag: "Pending", attemptedAt: at }, at),
  MessageSent: (s: ConversationState, e: MessageSent, at: DateTime.Utc): ConversationState =>
    withStatus(
      s,
      e.messageId,
      { _tag: "Sent", at, platformReplyId: e.platformMessageId, permalink: null },
      at,
    ),
  MessageFailed: (s: ConversationState, e: MessageFailed, at: DateTime.Utc): ConversationState =>
    withStatus(s, e.messageId, { _tag: "Failed", at, reason: e.reason }, at),
  MessageUnconfirmed: (
    s: ConversationState,
    e: MessageUnconfirmed,
    at: DateTime.Utc,
  ): ConversationState =>
    withStatus(s, e.messageId, { _tag: "Unconfirmed", at, reason: e.reason }, at),
  MessageConfirmed: (
    s: ConversationState,
    e: MessageConfirmed,
    at: DateTime.Utc,
  ): ConversationState =>
    withStatus(
      s,
      e.messageId,
      e.found
        ? { _tag: "Sent", at, platformReplyId: null, permalink: null }
        : { _tag: "Failed", at, reason: "notSent" },
      at,
    ),
  ConversationMarkedRead: (
    s: ConversationState,
    e: ConversationMarkedRead,
    at: DateTime.Utc,
    seq?: number,
  ): ConversationState =>
    s._tag === "Known"
      ? { ...s, readAt: at, lastActivityAt: at }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          messages: [],
          readAt: at,
          lastActivityAt: at,
          ...carriedNextMessage(s, seq),
        },
  ConversationStatusChanged: (
    s: ConversationState,
    e: ConversationStatusChanged,
    at: DateTime.Utc,
    seq?: number,
  ): ConversationState =>
    s._tag === "Known"
      ? { ...s, lastActivityAt: at }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          messages: [],
          readAt: null,
          lastActivityAt: at,
          ...carriedNextMessage(s, seq),
        },
  ConversationAccepted: (
    s: ConversationState,
    e: ConversationAccepted,
    at: DateTime.Utc,
    seq?: number,
  ): ConversationState =>
    s._tag === "Known"
      ? { ...s, lastActivityAt: at }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          messages: [],
          readAt: null,
          lastActivityAt: at,
          ...carriedNextMessage(s, seq),
        },
  ConversationDeleted: (s: ConversationState): ConversationState => absentWithCounter(s),
  ConversationRemoved: (s: ConversationState): ConversationState => absentWithCounter(s),
};

/**
 * One conversation, as the workspace dealt with it: the messages it sent,
 * each sent once, and when a member last read it.
 */
export class Conversation extends Domain.Aggregate(
  "Conversation",
  {
    id: ConversationId,
    state: ConversationState,
    initial: { _tag: "Absent" },
    commands: [
      SendMessage,
      StartMessage,
      EndMessage,
      HandOverMessage,
      ConfirmMessage,
      MarkConversationRead,
      SetConversationStatus,
      AcceptConversation,
      DeleteConversation,
      RemoveConversation,
    ],
    keyOf: (command) => command.conversationId,
    decide: {
      SendMessage: Effect.fn(function* (s, cmd, { now, version }) {
        const facts = yield* ConversationFacts;
        yield* memberActing(sendMessages);
        if (facts._tag !== "Known")
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        const actor = yield* messagesActing(sendMessages, undefined, facts.applications);
        if (actor._tag !== "Member" || actor.workspaceId !== facts.workspaceId) {
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        }
        if (!facts.messagesOn) return yield* MessagesOff.make();
        if (facts.sending !== "available")
          return yield* MessagesUnavailable.make({ standing: facts.sending });
        // Meta's Human Agent tag is a person's own, in their session: the seven days for them alone.
        const humanAgent = facts.humanAgent && isInPerson(actor.via);
        const aggregateOutboundSinceLastInbound =
          s._tag !== "Known"
            ? 0
            : s.messages.filter(
                (message) =>
                  message.status._tag !== "Failed" &&
                  (facts.lastFromOthersAt === null ||
                    DateTime.toEpochMillis(message.writtenAt) >=
                      DateTime.toEpochMillis(facts.lastFromOthersAt)),
              ).length;
        const outboundSinceLastInbound = Math.max(
          facts.outboundSinceLastInbound ?? 0,
          aggregateOutboundSinceLastInbound,
        );
        const window = windowOf(
          facts.platform,
          facts.lastFromOthersAt,
          humanAgent,
          cmd.template !== undefined,
          outboundSinceLastInbound,
        );
        if (!windowOpen(window, now))
          return yield* WindowClosed.make({ closedAt: window._tag === "Until" ? window.at : null });
        const richPayload = {
          attachments: cmd.attachments,
          buttons: cmd.buttons,
          quickReplies: cmd.quickReplies,
          cards: cmd.cards,
          template: cmd.template,
        };
        const payloadError = validateRichPayload(facts.platform, cmd.text, richPayload);
        if (payloadError !== undefined) return yield* payloadError;
        // A message is held to the inbox's 5,000 characters (`maxMessageLength`, as a reply's) and the platform's.
        // Non-text messages carrying media attachments or template cards may omit `text`.
        if (!hasRichContent(richPayload) || cmd.text.trim().length > 0) {
          const refused = checkText(cmd.text, facts.maxLength);
          if (refused !== undefined) return yield* refused;
        }
        const waiting = s._tag === "Known" ? s.messages.find(blocks) : undefined;
        if (waiting !== undefined)
          return yield* MessagePending.make({ messageId: waiting.messageId });

        return [
          MessageWritten.make({
            messageId: messageIdOf(cmd.conversationId, nextMessageNumber(s, version)),
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            text: cmd.text,
            authorId: actor.via?._tag === "ApiKey" ? null : actor.userId,
            humanAgent,
            ...(cmd.attachments === undefined ? {} : { attachments: cmd.attachments }),
            ...(cmd.buttons === undefined ? {} : { buttons: cmd.buttons }),
            ...(cmd.quickReplies === undefined ? {} : { quickReplies: cmd.quickReplies }),
            ...(cmd.cards === undefined ? {} : { cards: cmd.cards }),
            ...(cmd.template === undefined ? {} : { template: cmd.template }),
          }),
        ];
      }),
      StartMessage: (s, cmd) => {
        const status = pendingOf(s, cmd.messageId);
        return status !== undefined && status.attemptedAt === null
          ? [MessageAttempted.make({ messageId: cmd.messageId })]
          : [];
      },
      EndMessage: (s, cmd) => {
        if (pendingOf(s, cmd.messageId) === undefined) return [];
        return Match.valueTags(cmd.outcome, {
          Sent: (outcome) => [
            MessageSent.make({
              messageId: cmd.messageId,
              platformMessageId: outcome.platformReplyId,
            }),
          ],
          Failed: (outcome) => [
            MessageFailed.make({ messageId: cmd.messageId, reason: outcome.reason }),
          ],
          Unconfirmed: (outcome) => [
            MessageUnconfirmed.make({ messageId: cmd.messageId, reason: outcome.reason }),
          ],
        });
      },
      HandOverMessage: (s, cmd) => {
        const status = pendingOf(s, cmd.messageId);
        return status !== undefined && status.attemptedAt === null
          ? [MessageFailed.make({ messageId: cmd.messageId, reason: "stranded" })]
          : [];
      },
      ConfirmMessage: Effect.fn(function* (s, cmd) {
        const facts = yield* ConversationFacts;
        yield* memberActing(sendMessages);
        if (s._tag !== "Known")
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        const actor = yield* messagesActing(
          sendMessages,
          undefined,
          facts._tag === "Known" ? facts.applications : [],
        );
        if (actor._tag !== "Member" || actor.workspaceId !== s.workspaceId) {
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        }
        const message = messageOf(s, cmd.messageId);
        if (message === undefined) return yield* MessageNotFound.make({ messageId: cmd.messageId });
        if (message.status._tag !== "Unconfirmed")
          return yield* NotUnconfirmed.make({ status: message.status._tag });

        return [MessageConfirmed.make({ messageId: cmd.messageId, found: cmd.found })];
      }),
      MarkConversationRead: Effect.fn(function* (s, cmd) {
        const facts = yield* ConversationFacts;
        yield* memberActing(readMessages);
        if (facts._tag !== "Known")
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        const actor = yield* messagesActing(readMessages, undefined, facts.applications);
        if (actor._tag !== "Member" || actor.workspaceId !== facts.workspaceId) {
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        }

        const readAt = s._tag === "Known" ? s.readAt : null;
        if (
          readAt !== null &&
          (facts.lastFromOthersAt === null ||
            DateTime.toEpochMillis(readAt) >= DateTime.toEpochMillis(facts.lastFromOthersAt))
        ) {
          return [];
        }
        return [
          ConversationMarkedRead.make({
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
          }),
        ];
      }),
      SetConversationStatus: Effect.fn(function* (_s, cmd) {
        const facts = yield* ConversationFacts;
        yield* memberActing(sendMessages);
        if (facts._tag !== "Known")
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        const actor = yield* messagesActing(sendMessages, undefined, facts.applications);
        if (actor._tag !== "Member" || actor.workspaceId !== facts.workspaceId) {
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        }

        return [
          ConversationStatusChanged.make({
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            status: cmd.status,
          }),
        ];
      }),
      AcceptConversation: Effect.fn(function* (_s, cmd) {
        const facts = yield* ConversationFacts;
        yield* memberActing(sendMessages);
        if (facts._tag !== "Known")
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        const actor = yield* messagesActing(sendMessages, undefined, facts.applications);
        if (actor._tag !== "Member" || actor.workspaceId !== facts.workspaceId) {
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        }

        return [
          ConversationAccepted.make({
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
          }),
        ];
      }),
      DeleteConversation: Effect.fn(function* (_s, cmd) {
        const facts = yield* ConversationFacts;
        yield* memberActing(sendMessages);
        if (facts._tag !== "Known")
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        const actor = yield* messagesActing(sendMessages, undefined, facts.applications);
        if (actor._tag !== "Member" || actor.workspaceId !== facts.workspaceId) {
          return yield* ConversationNotFound.make({ conversationId: cmd.conversationId });
        }

        return [
          ConversationDeleted.make({
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
          }),
        ];
      }),
      RemoveConversation: (s, _, { now }) =>
        s._tag === "Known" &&
        !s.messages.some((message) => message.status._tag === "Pending") &&
        DateTime.toEpochMillis(DateTime.addDuration(s.lastActivityAt, conversationsKeptFor)) <=
          DateTime.toEpochMillis(now)
          ? [ConversationRemoved.make({ socialAccountId: s.socialAccountId })]
          : [],
    },
    evolve: {
      MessageWritten: (s, e, { at }) => fold.MessageWritten(s, e, at),
      MessageAttempted: (s, e, { at }) => fold.MessageAttempted(s, e, at),
      MessageSent: (s, e, { at }) => fold.MessageSent(s, e, at),
      MessageFailed: (s, e, { at }) => fold.MessageFailed(s, e, at),
      MessageUnconfirmed: (s, e, { at }) => fold.MessageUnconfirmed(s, e, at),
      MessageConfirmed: (s, e, { at }) => fold.MessageConfirmed(s, e, at),
      ConversationMarkedRead: (s, e, { at, seq }) => fold.ConversationMarkedRead(s, e, at, seq),
      ConversationStatusChanged: (s, e, { at, seq }) =>
        fold.ConversationStatusChanged(s, e, at, seq),
      ConversationAccepted: (s, e, { at, seq }) => fold.ConversationAccepted(s, e, at, seq),
      ConversationDeleted: (s) => fold.ConversationDeleted(s),
      ConversationRemoved: (s) => fold.ConversationRemoved(s),
    },
    reply: {
      SendMessage: (s) => ({
        messageId:
          s._tag === "Known" ? s.messages[s.messages.length - 1]!.messageId : messageIdOf("", 0),
      }),
      StartMessage: (s, events) => {
        const attempted = events.find((e) => e._tag === "MessageAttempted");
        const message = attempted === undefined ? undefined : messageOf(s, attempted.messageId);
        return {
          call:
            s._tag === "Known" &&
            message?.status._tag === "Pending" &&
            message.status.attemptedAt !== null
              ? {
                  _tag: "Send" as const,
                  socialAccountId: s.socialAccountId,
                  startedAt: message.status.attemptedAt,
                }
              : { _tag: "Stop" as const },
        };
      },
    },
  },
  {
    description:
      "One conversation as the workspace dealt with it: the messages it sent, each once, and when it was read.",
  },
) {}
