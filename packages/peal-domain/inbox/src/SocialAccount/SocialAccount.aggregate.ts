import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberInPerson } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { AutomationId } from "../Automation/Automation.id.ts";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { manageMessages } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { AccountFacts } from "./AccountFacts.context.ts";
import { AutomationAttached } from "./AutomationAttached.event.ts";
import { ForgetSocialAccount, SocialAccountGone } from "./ForgetSocialAccount.command.ts";
import {
  ConversationListed,
  ConversationReleased,
  ListConversation,
  ReleaseConversation,
} from "./ListConversation.command.ts";
import { later, Mailbox, mailboxIntervalOf, messagesPutOffFor } from "./Mailbox.ts";
import { MessagesTurnedOff } from "./MessagesTurnedOff.event.ts";
import { MessagesNudged, NudgeMessages } from "./NudgeMessages.command.ts";
import {
  MessagesRead,
  MessagesReadPutOff,
  RecordMessagesRead,
} from "./RecordMessagesRead.command.ts";
import { ReleaseThread, ThreadReleased } from "./ReleaseThread.command.ts";
import { SocialAccountNotFound } from "./SocialAccountNotFound.rejection.ts";
import { SocialAccountReplied } from "./SocialAccountReplied.event.ts";
import { ThreadAdded } from "./ThreadAdded.event.ts";
import { TurnOffMessages } from "./TurnOffMessages.command.ts";
import { MessagesTurnedOn } from "./TurnOnMessages.command.ts";

/**
 * A connected social account as the inbox follows it (the social accounts
 * model owns the social account itself): `unknown` until its first thread
 * or its messages, `followed`, or `gone` for good once it left its
 * workspace. Its messages are `Off` until a member turns them on.
 */
export const SocialAccountState = Schema.Struct({
  status: Schema.Literals(["unknown", "followed", "gone"]),
  workspaceId: Schema.NullOr(WorkspaceId),
  platform: Schema.NullOr(Platform),
  threads: Schema.Array(ThreadId),
  /** The automations that answer every post of the social account. */
  automations: Schema.Array(AutomationId),
  /** The UTC day `repliesToday` counts, `YYYY-MM-DD`. */
  day: Schema.NullOr(Schema.String),
  repliesToday: Schema.Int,
  messages: Mailbox,
  /** The conversations the workspace acted in: what its departure and erasure remove. */
  conversations: Schema.Array(ConversationId),
});
export type SocialAccountState = typeof SocialAccountState.Type;

/** The most replies every automation together writes on one social account a UTC day. */
export const maxSocialAccountRepliesPerDay = 100;

/** Replies automations wrote on the social account on `day`. */
export const repliesOn = (s: SocialAccountState, day: string): number =>
  s.day === day ? s.repliesToday : 0;

/** Whether the social account's messages are on in `workspaceId`. */
export const messagesOnIn = (s: SocialAccountState, workspaceId: WorkspaceId): boolean =>
  s.status !== "gone" && s.messages._tag === "On" && s.messages.workspaceId === workspaceId;

/** The social account of the caller's workspace, for a member who may manage its messages, in person. */
const ownAccount = Effect.fn(function* (socialAccountId: SocialAccountId) {
  const facts = yield* AccountFacts;
  const actor = yield* memberActing(manageMessages);
  if (
    facts._tag !== "Known" ||
    actor._tag !== "Member" ||
    actor.workspaceId !== facts.workspaceId
  ) {
    return yield* SocialAccountNotFound.make({ socialAccountId });
  }
  yield* memberInPerson(manageMessages, facts.workspaceId);

  return facts;
});

/**
 * What the inbox follows on one connected account: its threads, the
 * automations that answer all its posts, how many replies automations
 * wrote on it today, and its messages: whether they are read, and when
 * next. Its departure ends all of them.
 */
export class SocialAccount extends Domain.Aggregate(
  "SocialAccount",
  {
    id: SocialAccountId,
    state: SocialAccountState,
    initial: {
      status: "unknown",
      workspaceId: null,
      platform: null,
      threads: [],
      automations: [],
      day: null,
      repliesToday: 0,
      messages: { _tag: "Off" },
      conversations: [],
    },
    events: [ThreadAdded, AutomationAttached, SocialAccountReplied, MessagesTurnedOn],
    commands: [
      ForgetSocialAccount,
      ReleaseThread,
      TurnOffMessages,
      RecordMessagesRead,
      NudgeMessages,
      ListConversation,
      ReleaseConversation,
    ],
    keyOf: (command) => command.socialAccountId,
    decide: {
      ForgetSocialAccount: (s) =>
        s.status === "gone"
          ? []
          : [
              SocialAccountGone.make({
                platform: s.platform,
                threads: s.threads,
                automations: s.automations,
              }),
            ],
      ReleaseThread: (s, cmd) =>
        s.threads.includes(cmd.threadId) ? [ThreadReleased.make({ threadId: cmd.threadId })] : [],
      TurnOffMessages: Effect.fn(function* (s, cmd) {
        const facts = yield* ownAccount(cmd.socialAccountId);

        return messagesOnIn(s, facts.workspaceId)
          ? [MessagesTurnedOff.make({ reason: "member" })]
          : [];
      }),
      RecordMessagesRead: (s, cmd, { now }) => {
        if (s.status === "gone" || s.messages._tag !== "On") return [];
        const result = cmd.result;
        switch (result._tag) {
          case "Ungranted":
            return [MessagesTurnedOff.make({ reason: "ungranted" })];
          case "PutOff": {
            const until = later(
              DateTime.addDuration(now, messagesPutOffFor),
              result.until ?? DateTime.addDuration(now, messagesPutOffFor),
            );
            return [MessagesReadPutOff.make({ nextReadAt: until, notBefore: until })];
          }
          case "Refused":
            return [
              MessagesReadPutOff.make({
                nextReadAt: DateTime.addDuration(now, messagesPutOffFor),
                notBefore: now,
              }),
            ];
          case "Read":
            return [
              MessagesRead.make({
                received: result.received,
                lastMessageAt: result.lastMessageAt,
                nextReadAt: DateTime.addDuration(now, mailboxIntervalOf(result.lastMessageAt, now)),
              }),
            ];
        }
      },
      NudgeMessages: (s, _, { now }) => {
        if (s.status === "gone" || s.messages._tag !== "On") return [];
        const hold = s.messages.notBefore;
        const at = hold === null ? now : later(now, hold);
        return DateTime.toEpochMillis(s.messages.nextReadAt) <= DateTime.toEpochMillis(at)
          ? []
          : [MessagesNudged.make({ nextReadAt: at })];
      },
      ListConversation: (s, cmd) =>
        s.conversations.includes(cmd.conversationId)
          ? []
          : [ConversationListed.make({ conversationId: cmd.conversationId })],
      ReleaseConversation: (s, cmd) =>
        s.conversations.includes(cmd.conversationId)
          ? [ConversationReleased.make({ conversationId: cmd.conversationId })]
          : [],
    },
    evolve: {
      ThreadAdded: (s, e) =>
        s.status === "gone"
          ? s
          : {
              ...s,
              status: "followed" as const,
              workspaceId: e.workspaceId,
              platform: e.platform,
              threads: [...s.threads, e.threadId],
            },
      AutomationAttached: (s, e) =>
        s.automations.includes(e.automationId)
          ? s
          : { ...s, automations: [...s.automations, e.automationId] },
      SocialAccountReplied: (s, e) => ({ ...s, day: e.day, repliesToday: e.repliesToday }),
      SocialAccountGone: (s) => ({
        ...s,
        status: "gone" as const,
        messages: { _tag: "Off" as const },
      }),
      ThreadReleased: (s, e) => ({ ...s, threads: s.threads.filter((id) => id !== e.threadId) }),
      MessagesTurnedOn: (s, e, { at }) =>
        s.status === "gone"
          ? s
          : {
              ...s,
              status: "followed" as const,
              workspaceId: e.workspaceId,
              platform: e.platform,
              messages: {
                _tag: "On" as const,
                workspaceId: e.workspaceId,
                turnedOnBy: e.by,
                nextReadAt: at,
                notBefore: null,
                lastMessageAt: null,
              },
            },
      MessagesTurnedOff: (s) => ({ ...s, messages: { _tag: "Off" as const } }),
      MessagesRead: (s, e) =>
        s.messages._tag === "On"
          ? {
              ...s,
              messages: {
                ...s.messages,
                nextReadAt: e.nextReadAt,
                notBefore: null,
                lastMessageAt: e.lastMessageAt,
              },
            }
          : s,
      MessagesReadPutOff: (s, e) =>
        s.messages._tag === "On"
          ? { ...s, messages: { ...s.messages, nextReadAt: e.nextReadAt, notBefore: e.notBefore } }
          : s,
      MessagesNudged: (s, e) =>
        s.messages._tag === "On"
          ? { ...s, messages: { ...s.messages, nextReadAt: e.nextReadAt } }
          : s,
      ConversationListed: (s, e) => ({
        ...s,
        conversations: [...s.conversations, e.conversationId],
      }),
      ConversationReleased: (s, e) => ({
        ...s,
        conversations: s.conversations.filter((id) => id !== e.conversationId),
      }),
    },
    reply: {
      RecordMessagesRead: (s) => ({ kept: s.status !== "gone" && s.messages._tag === "On" }),
    },
  },
  {
    description:
      "A connected social account as the inbox follows it: its threads, its automations, today's automated replies, and whether its messages are read.",
  },
) {}
