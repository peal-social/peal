import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Allowance, LimitReached } from "../src/Comment/Allowance.external.ts";
import { NotUnconfirmed } from "../src/Comment/ConfirmReply.command.ts";
import { ReplyEmpty } from "../src/Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../src/Comment/ReplyTooLong.rejection.ts";
import {
  AcceptConversation,
  ConversationAccepted,
} from "../src/Conversation/AcceptConversation.command.ts";
import {
  ConfirmMessage,
  MessageConfirmed,
  MessageNotFound,
} from "../src/Conversation/ConfirmMessage.command.ts";
import { ConsentNeeded } from "../src/Conversation/ConsentNeeded.rejection.ts";
import { Conversation } from "../src/Conversation/Conversation.aggregate.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";
import {
  type ConversationFactsValue,
  ConversationFacts,
} from "../src/Conversation/ConversationFacts.context.ts";
import { ConversationNotFound } from "../src/Conversation/ConversationNotFound.rejection.ts";
import { Conversations } from "../src/Conversation/Conversations.query.ts";
import {
  ConversationDeleted,
  DeleteConversation,
} from "../src/Conversation/DeleteConversation.command.ts";
import { MessageSent, MessageUnconfirmed } from "../src/Conversation/EndMessage.command.ts";
import {
  ConversationMarkedRead,
  MarkConversationRead,
} from "../src/Conversation/MarkConversationRead.command.ts";
import { messageIdOf } from "../src/Conversation/Message.id.ts";
import { MessageDelivery } from "../src/Conversation/MessageDelivery.saga.ts";
import { MessageFailed } from "../src/Conversation/MessageFailed.event.ts";
import { MessagesOff } from "../src/Conversation/MessagesOff.rejection.ts";
import { PayloadNotSupported } from "../src/Conversation/PayloadNotSupported.rejection.ts";
import type { RichMessagePayload } from "../src/Conversation/RichPayload.ts";
import {
  MessagePending,
  MessageWritten,
  SendMessage,
  WindowClosed,
} from "../src/Conversation/SendMessage.command.ts";
import {
  ConversationStatusChanged,
  SetConversationStatus,
} from "../src/Conversation/SetConversationStatus.command.ts";
import { MessageAttempted } from "../src/Conversation/StartMessage.command.ts";
import { UnreadCount } from "../src/Conversation/UnreadCount.query.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { type AccountFactsValue, AccountFacts } from "../src/SocialAccount/AccountFacts.context.ts";
import {
  ConversationListed,
  ConversationReleased,
} from "../src/SocialAccount/ListConversation.command.ts";
import { MessagesTurnedOff } from "../src/SocialAccount/MessagesTurnedOff.event.ts";
import { MessagesUnavailable } from "../src/SocialAccount/MessagesUnavailable.rejection.ts";
import { MessagesNudged, NudgeMessages } from "../src/SocialAccount/NudgeMessages.command.ts";
import {
  MessagesRead,
  MessagesReadPutOff,
  RecordMessagesRead,
} from "../src/SocialAccount/RecordMessagesRead.command.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { SocialAccountNotFound } from "../src/SocialAccount/SocialAccountNotFound.rejection.ts";
import { TurnOffMessages } from "../src/SocialAccount/TurnOffMessages.command.ts";
import { MessagesTurnedOn, TurnOnMessages } from "../src/SocialAccount/TurnOnMessages.command.ts";
import { AllowApplication, ApplicationAllowed } from "../src/Workspace/AllowApplication.command.ts";
import {
  ApplicationDisallowed,
  DisallowApplication,
} from "../src/Workspace/DisallowApplication.command.ts";
import { WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { SocialAccountAdded } from "../src/Workspace/SocialAccountAdded.event.ts";
import {
  as,
  at,
  makeStory,
  mastodon,
  otherWs,
  socialAccount,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const noon = "2026-11-30T12:00:00Z";
const inPerson = { _tag: "Session", secondFactor: false } as const;
const manager = ["messages:read", "messages:send", "messages:manage"];
const sender = ["messages:read", "messages:send"];
const instagram = SocialAccountId.make("social-account-instagram");

const accountFacts = (
  value: AccountFactsValue = {
    _tag: "Known",
    workspaceId: ws,
    platform: "mastodon",
    replying: "available",
    moderating: "unsupported",
    messaging: "available",
  },
) => Story.provide(AccountFacts, value);

const turnedOn = MessagesTurnedOn.make({ workspaceId: ws, platform: "mastodon", by: userId });
const turnOn = TurnOnMessages.make({ socialAccountId: mastodon, workspaceId: ws });

describe("turning a social account's messages on", () => {
  it.effect(
    "an owner in person turns them on: read at once, and the workspace learns of the social account",
    () => {
      const { story, memory } = makeStory();
      return story(
        Story.clock(noon),
        as(manager, inPerson),
        accountFacts(),
        Story.when(turnOn),
        Story.then(socialAccount, turnedOn),
        Story.then(workspace, SocialAccountAdded.make({ socialAccountId: mastodon })),
        Story.when(turnOn),
        Story.then(socialAccount),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => expect(memory.mailboxes.get(mastodon)?.nextReadAt).toEqual(at(noon))),
        ),
      );
    },
  );

  it.effect(
    "only in person: an API key, an application or staff acting as a member are refused",
    () =>
      makeStory().story(
        as(manager, { _tag: "ApiKey", keyId: "key-1" }),
        accountFacts(),
        Story.when(turnOn),
        Story.rejected(PersonRequired.make()),
        as(manager, { _tag: "OAuth", clientId: "client-synthetic" }),
        Story.when(turnOn),
        Story.rejected(PersonRequired.make()),
        as(manager, { _tag: "Session", secondFactor: false, impersonatedBy: userId }),
        Story.when(turnOn),
        Story.rejected(MissingPermission.make({ permission: "messages:manage" })),
      ),
  );

  it.effect("without messages:manage", () =>
    makeStory().story(
      as(sender, inPerson),
      accountFacts(),
      Story.when(turnOn),
      Story.rejected(MissingPermission.make({ permission: "messages:manage" })),
    ),
  );

  it.effect("another workspace's social account, or one not connected, reads as not found", () =>
    makeStory().story(
      as(manager, inPerson),
      accountFacts({
        _tag: "Known",
        workspaceId: otherWs,
        platform: "mastodon",
        replying: "available",
        moderating: "unsupported",
        messaging: "available",
      }),
      Story.when(turnOn),
      Story.rejected(SocialAccountNotFound.make({ socialAccountId: mastodon })),
      accountFacts({ _tag: "Unknown" }),
      Story.when(turnOn),
      Story.rejected(SocialAccountNotFound.make({ socialAccountId: mastodon })),
    ),
  );

  it.effect("an erased workspace turns nothing on", () =>
    makeStory().story(
      Story.given(workspace, WorkspaceErased.make({ socialAccounts: [], automations: [] })),
      as(manager, inPerson),
      accountFacts(),
      Story.when(turnOn),
      Story.rejected(SocialAccountNotFound.make({ socialAccountId: mastodon })),
    ),
  );

  it.effect("a sign-in without the messages, or a platform without them, cannot", () =>
    makeStory().story(
      as(manager, inPerson),
      accountFacts({
        _tag: "Known",
        workspaceId: ws,
        platform: "mastodon",
        replying: "available",
        moderating: "unsupported",
        messaging: "reconnect",
      }),
      Story.when(turnOn),
      Story.rejected(MessagesUnavailable.make({ standing: "reconnect" })),
      accountFacts({
        _tag: "Known",
        workspaceId: ws,
        platform: "youtube",
        replying: "available",
        moderating: "unsupported",
        messaging: "available",
      }),
      Story.when(turnOn),
      Story.rejected(MessagesUnavailable.make({ standing: "unsupported" })),
    ),
  );
});

describe("turning them off", () => {
  it.effect(
    "forgets the social account's conversations at once, and its schedule; off already, nothing",
    () => {
      const { story, memory } = makeStory();
      memory.conversations.conversations.set("conversation-1", {
        conversationId: ConversationId.make("conversation-1"),
        workspaceId: ws,
        socialAccountId: mastodon,
        platform: "mastodon",
        platformConversationId: "c-1",
        participants: [],
        request: false,
        revision: null,
        lastMessageAt: at(noon),
        lastFromOthersAt: at(noon),
        unlistedAt: null,
      });
      return story(
        Story.clock(noon),
        Story.given(socialAccount, turnedOn),
        as(manager, inPerson),
        accountFacts(),
        Story.when(TurnOffMessages.make({ socialAccountId: mastodon })),
        Story.then(socialAccount, MessagesTurnedOff.make({ reason: "member" })),
        // The platform is asked to stop telling the server of its messages.
        Story.call(Gate.stopMessages, { socialAccountId: mastodon }),
        Story.succeed(Gate.stopMessages, {}),
        Story.when(TurnOffMessages.make({ socialAccountId: mastodon })),
        Story.then(socialAccount),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            expect(memory.conversations.conversations.size).toBe(0);
            expect(memory.mailboxes.size).toBe(0);
          }),
        ),
      );
    },
  );

  it.effect("only in person", () =>
    makeStory().story(
      Story.given(socialAccount, turnedOn),
      as(manager, { _tag: "ApiKey", keyId: "key-1" }),
      accountFacts(),
      Story.when(TurnOffMessages.make({ socialAccountId: mastodon })),
      Story.rejected(PersonRequired.make()),
    ),
  );
});

describe("reading a social account's messages", () => {
  it.effect(
    "a read with a message from the last day is due again in 20 minutes, an older one in an hour",
    () =>
      makeStory().story(
        Story.clock(noon),
        Story.given(socialAccount, turnedOn),
        Story.when(
          RecordMessagesRead.make({
            socialAccountId: mastodon,
            result: {
              _tag: "Read",
              received: [ConversationId.make("conversation-1")],
              lastMessageAt: at("2026-11-30T11:50:00Z"),
            },
          }),
        ),
        Story.replied({ kept: true }),
        Story.then(
          socialAccount,
          MessagesRead.make({
            received: [ConversationId.make("conversation-1")],
            lastMessageAt: at("2026-11-30T11:50:00Z"),
            nextReadAt: at("2026-11-30T12:20:00Z"),
          }),
        ),
        Story.when(
          RecordMessagesRead.make({
            socialAccountId: mastodon,
            result: { _tag: "Read", received: [], lastMessageAt: at("2026-11-20T11:50:00Z") },
          }),
        ),
        Story.then(
          socialAccount,
          MessagesRead.make({
            received: [],
            lastMessageAt: at("2026-11-20T11:50:00Z"),
            nextReadAt: at("2026-11-30T13:00:00Z"),
          }),
        ),
      ),
  );

  it.effect("a read of messages turned off meanwhile is not kept", () =>
    makeStory().story(
      Story.when(
        RecordMessagesRead.make({
          socialAccountId: mastodon,
          result: { _tag: "Read", received: [], lastMessageAt: null },
        }),
      ),
      Story.replied({ kept: false }),
      Story.then(socialAccount),
    ),
  );

  it.effect(
    "a sign-in that no longer grants them turns them off: the switch never stays on unread",
    () =>
      makeStory().story(
        Story.given(socialAccount, turnedOn),
        Story.when(
          RecordMessagesRead.make({ socialAccountId: mastodon, result: { _tag: "Ungranted" } }),
        ),
        Story.replied({ kept: false }),
        Story.then(socialAccount, MessagesTurnedOff.make({ reason: "ungranted" })),
        // A platform that refuses to stop leaves things as they are: nothing kept.
        Story.call(Gate.stopMessages, { socialAccountId: mastodon }),
        Story.fail(Gate.stopMessages, ReplyRefused.make({ reason: "reconnectNeeded" })),
      ),
  );

  it.effect(
    "a platform's hold puts the read off, and an event never brings it before the hold",
    () =>
      makeStory().story(
        Story.clock(noon),
        Story.given(socialAccount, turnedOn),
        Story.when(
          RecordMessagesRead.make({
            socialAccountId: mastodon,
            result: { _tag: "PutOff", until: at("2026-11-30T14:00:00Z") },
          }),
        ),
        Story.then(
          socialAccount,
          MessagesReadPutOff.make({
            nextReadAt: at("2026-11-30T14:00:00Z"),
            notBefore: at("2026-11-30T14:00:00Z"),
          }),
        ),
        Story.when(NudgeMessages.make({ socialAccountId: mastodon })),
        Story.then(socialAccount),
      ),
  );

  it.effect(
    "a refused sign-in puts the read off without a hold: the account's next event, once reconnected, reads at once",
    () =>
      makeStory().story(
        Story.clock(noon),
        Story.given(socialAccount, turnedOn),
        Story.when(
          RecordMessagesRead.make({ socialAccountId: mastodon, result: { _tag: "Refused" } }),
        ),
        Story.replied({ kept: true }),
        Story.then(
          socialAccount,
          MessagesReadPutOff.make({ nextReadAt: at("2026-11-30T12:30:00Z"), notBefore: at(noon) }),
        ),
        Story.advance("3 minutes"),
        Story.when(NudgeMessages.make({ socialAccountId: mastodon })),
        Story.then(socialAccount, MessagesNudged.make({ nextReadAt: at("2026-11-30T12:03:00Z") })),
      ),
  );

  it.effect("a platform's event brings the next read to now; one already due records nothing", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(
        socialAccount,
        turnedOn,
        MessagesRead.make({
          received: [],
          lastMessageAt: null,
          nextReadAt: at("2026-11-30T13:00:00Z"),
        }),
      ),
      Story.advance("10 minutes"),
      Story.when(NudgeMessages.make({ socialAccountId: mastodon })),
      Story.then(socialAccount, MessagesNudged.make({ nextReadAt: at("2026-11-30T12:10:00Z") })),
      Story.when(NudgeMessages.make({ socialAccountId: mastodon })),
      Story.then(socialAccount),
    ),
  );

  it.effect("an event for messages that are off records nothing", () =>
    makeStory().story(
      Story.when(NudgeMessages.make({ socialAccountId: mastodon })),
      Story.then(socialAccount),
    ),
  );
});

describe("allowing an application to the workspace's messages", () => {
  it.effect("an owner in person allows it, and takes it back; twice records nothing", () =>
    makeStory().story(
      as(manager, inPerson),
      Story.when(AllowApplication.make({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace, ApplicationAllowed.make({ clientId: "client-synthetic" })),
      Story.when(AllowApplication.make({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace),
      Story.when(DisallowApplication.make({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace, ApplicationDisallowed.make({ clientId: "client-synthetic" })),
      Story.when(DisallowApplication.make({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace),
    ),
  );

  it.effect("never through a key or an application, nor in another workspace", () =>
    makeStory().story(
      as(manager, { _tag: "ApiKey", keyId: "key-1" }),
      Story.when(AllowApplication.make({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.rejected(PersonRequired.make()),
      as(manager, { _tag: "OAuth", clientId: "client-synthetic" }),
      Story.when(AllowApplication.make({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.rejected(PersonRequired.make()),
      as(manager, inPerson, otherWs),
      Story.when(AllowApplication.make({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.rejected(MissingPermission.make({ permission: "messages:manage" })),
    ),
  );
});

const conversationId = ConversationId.make("conversation-1");
const conversation = Conversation.ref(conversationId);
const m1 = messageIdOf(conversationId, 1);
const m2 = messageIdOf(conversationId, 2);

const knownConversation = (
  overrides: Partial<Extract<ConversationFactsValue, { _tag: "Known" }>> = {},
): ConversationFactsValue => ({
  _tag: "Known",
  workspaceId: ws,
  socialAccountId: mastodon,
  platform: "mastodon",
  sending: "available",
  maxLength: 500,
  lastFromOthersAt: at("2026-11-30T11:00:00Z"),
  messagesOn: true,
  applications: [],
  humanAgent: false,
  ...overrides,
});
const conversationFacts = (value: ConversationFactsValue = knownConversation()) =>
  Story.provide(ConversationFacts, value);

const written = (
  messageId = m1,
  text = "Thanks for writing!",
  authorId: typeof userId | null = userId,
) =>
  MessageWritten.make({
    messageId,
    workspaceId: ws,
    socialAccountId: mastodon,
    text,
    authorId,
    humanAgent: false,
  });
const claimOf = (messageId = m1) => ({
  claimId: `message:${messageId}`,
  workspaceId: ws,
  at: at(noon),
});
const callOf = (messageId = m1) => ({
  socialAccountId: mastodon,
  conversationId,
  messageId,
  startedAt: at(noon),
});
const sentOut = { _tag: "Sent" as const, platformReplyId: "status-9", permalink: null };
const claimed = [
  Story.call(Allowance.claim, claimOf()),
  Story.succeed(Allowance.claim, {}),
] as const;

const send = [
  Story.clock(noon),
  as(sender),
  conversationFacts(),
  Story.when(SendMessage.make({ conversationId, text: "Thanks for writing!" })),
  Story.replied({ messageId: m1 }),
  Story.then(conversation, written()),
  Story.then(socialAccount, ConversationListed.make({ conversationId })),
] as const;

/** Billing refuses the message's claim: it fails before any call, and nothing claimed is given back. */
const refusedByBilling = (messageId = m1) =>
  [
    Story.call(Allowance.claim, claimOf(messageId)),
    Story.fail(Allowance.claim, LimitReached.make({ reason: "monthFull" })),
    Story.then(conversation, MessageFailed.make({ messageId, reason: "limitReached" })),
  ] as const;

describe("a member sends a direct message", () => {
  it.effect(
    "it is written, its outbound message claimed, its attempt recorded before the call, and sent",
    () => {
      const { story } = makeStory();
      return story(
        ...send,
        ...claimed,
        Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
        Story.call(Gate.sendMessage, callOf()),
        Story.succeed(Gate.sendMessage, sentOut),
        Story.then(
          conversation,
          MessageSent.make({ messageId: m1, platformMessageId: "status-9" }),
        ),
        Story.saga(MessageDelivery, m1, { _tag: "Completed", result: undefined }),
      );
    },
  );

  it.effect("an application allowed by the workspace sends; one not allowed is refused", () =>
    makeStory().story(
      Story.clock(noon),
      as(sender, { _tag: "OAuth", clientId: "client-synthetic" }),
      conversationFacts(),
      Story.when(SendMessage.make({ conversationId, text: "Hi" })),
      Story.rejected(ConsentNeeded.make({ clientId: "client-synthetic" })),
      conversationFacts(knownConversation({ applications: ["client-synthetic"] })),
      Story.when(SendMessage.make({ conversationId, text: "Hi" })),
      Story.replied({ messageId: m1 }),
      Story.then(conversation, written(m1, "Hi")),
      Story.then(socialAccount, ConversationListed.make({ conversationId })),
      ...refusedByBilling(),
    ),
  );

  it.effect("the platform refuses it: failed, its message given back", () =>
    makeStory().story(
      ...send,
      ...claimed,
      Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
      Story.call(Gate.sendMessage, {}),
      Story.fail(Gate.sendMessage, ReplyRefused.make({ reason: "windowClosed" })),
      Story.then(conversation, MessageFailed.make({ messageId: m1, reason: "windowClosed" })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
    ),
  );

  it.effect("billing without room fails it before any call", () =>
    makeStory().story(
      ...send,
      Story.call(Allowance.claim, claimOf()),
      Story.fail(Allowance.claim, LimitReached.make({ reason: "spendCapReached" })),
      Story.then(conversation, MessageFailed.make({ messageId: m1, reason: "limitReached" })),
    ),
  );

  it.effect("an adapter that breaks during the call leaves it in doubt", () =>
    makeStory().story(
      ...send,
      ...claimed,
      Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
      Story.call(Gate.sendMessage, {}),
      Story.die(Gate.sendMessage, new Error("socket closed")),
      Story.then(
        conversation,
        MessageUnconfirmed.make({ messageId: m1, reason: "adapterFailure" }),
      ),
    ),
  );
});

describe("Meta's Human Agent tag", () => {
  it.effect(
    "lets a person, in person, answer up to seven days after the person's last message where the server holds it",
    () =>
      makeStory().story(
        Story.clock(noon),
        as(sender, inPerson),
        conversationFacts(
          knownConversation({
            platform: "instagram",
            socialAccountId: instagram,
            lastFromOthersAt: at("2026-11-27T12:00:00Z"),
            humanAgent: true,
          }),
        ),
        Story.when(SendMessage.make({ conversationId, text: "Sorry for the wait" })),
        Story.replied({ messageId: m1 }),
        Story.then(
          conversation,
          // Let go under the Human Agent tag, which its delivery reads.
          MessageWritten.make({
            messageId: m1,
            workspaceId: ws,
            socialAccountId: instagram,
            text: "Sorry for the wait",
            authorId: userId,
            humanAgent: true,
          }),
        ),
        Story.then(SocialAccount.ref(instagram), ConversationListed.make({ conversationId })),
        // Its delivery is the saga's, as any message's: here billing has no room, which ends it.
        ...refusedByBilling(),
      ),
  );
  it.effect(
    "is not the server's to give where it does not hold Meta's feature: the 24 hours stand",
    () =>
      makeStory().story(
        Story.clock(noon),
        as(sender, inPerson),
        conversationFacts(
          knownConversation({
            platform: "instagram",
            socialAccountId: instagram,
            lastFromOthersAt: at("2026-11-27T12:00:00Z"),
          }),
        ),
        Story.when(SendMessage.make({ conversationId, text: "Sorry for the wait" })),
        Story.rejected(WindowClosed.make({ closedAt: at("2026-11-28T11:59:00Z") })),
      ),
  );
});

describe("a message is refused before anything is written", () => {
  const refused = (
    facts: ConversationFactsValue,
    rejection:
      | MissingPermission
      | ConversationNotFound
      | MessagesOff
      | MessagesUnavailable
      | WindowClosed
      | ReplyEmpty
      | ReplyTooLong,
    text = "Hi",
    permissions = sender,
  ) =>
    makeStory().story(
      Story.clock(noon),
      as(permissions),
      conversationFacts(facts),
      Story.when(SendMessage.make({ conversationId, text })),
      Story.rejected(rejection),
    );

  it.effect("without messages:send", () =>
    refused(knownConversation(), MissingPermission.make({ permission: "messages:send" }), "Hi", [
      "messages:read",
    ]),
  );
  it.effect("to staff acting as a member", () =>
    makeStory().story(
      as(sender, { _tag: "Session", secondFactor: true, impersonatedBy: userId }),
      conversationFacts(),
      Story.when(SendMessage.make({ conversationId, text: "Hi" })),
      Story.rejected(MissingPermission.make({ permission: "messages:send" })),
    ),
  );
  it.effect("in a conversation the store does not hold", () =>
    refused({ _tag: "Unknown" }, ConversationNotFound.make({ conversationId })),
  );
  it.effect("in another workspace's conversation", () =>
    refused(
      knownConversation({ workspaceId: otherWs }),
      ConversationNotFound.make({ conversationId }),
    ),
  );
  it.effect("with the social account's messages off", () =>
    refused(knownConversation({ messagesOn: false }), MessagesOff.make()),
  );
  it.effect("on a social account that must be reconnected", () =>
    refused(
      knownConversation({ sending: "reconnect" }),
      MessagesUnavailable.make({ standing: "reconnect" }),
    ),
  );
  it.effect("in a Meta conversation nobody else wrote in: Meta never allows cold starts", () =>
    refused(
      knownConversation({
        platform: "instagram",
        socialAccountId: instagram,
        lastFromOthersAt: null,
      }),
      WindowClosed.make({ closedAt: null }),
    ),
  );
  it.effect("on a platform allowing outbound initiation (Mastodon), cold starts are allowed", () =>
    makeStory().story(
      Story.clock(noon),
      as(sender, inPerson),
      conversationFacts(knownConversation({ lastFromOthersAt: null })),
      Story.when(SendMessage.make({ conversationId, text: "Opening DM" })),
      Story.then(
        conversation,
        MessageWritten.make({
          messageId: m1,
          workspaceId: ws,
          socialAccountId: mastodon,
          text: "Opening DM",
          authorId: userId,
          humanAgent: false,
        }),
      ),
      Story.then(socialAccount, ConversationListed.make({ conversationId })),
      ...claimed,
      Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
      Story.call(Gate.sendMessage, {
        socialAccountId: mastodon,
        conversationId,
        messageId: m1,
        startedAt: at(noon),
      }),
      Story.succeed(Gate.sendMessage, {
        _tag: "Sent" as const,
        platformReplyId: "masto-open-1",
        permalink: null,
      }),
      Story.then(
        conversation,
        MessageSent.make({ messageId: m1, platformMessageId: "masto-open-1" }),
      ),
    ),
  );
  it.effect("on Meta's platforms, 24 hours after the person's last message, less a minute", () =>
    refused(
      knownConversation({
        platform: "instagram",
        socialAccountId: instagram,
        lastFromOthersAt: at("2026-11-29T12:00:30Z"),
      }),
      WindowClosed.make({ closedAt: at("2026-11-30T11:59:30Z") }),
    ),
  );
  it.effect(
    "with Meta's Human Agent tag, but from an API key, an application or a policy: the 24 hours stand",
    () =>
      Effect.gen(function* () {
        const late = knownConversation({
          platform: "instagram",
          socialAccountId: instagram,
          lastFromOthersAt: at("2026-11-28T12:00:00Z"),
          humanAgent: true,
          applications: ["client-synthetic"],
        });
        for (const via of [
          { _tag: "ApiKey", keyId: "key-1" } as const,
          { _tag: "OAuth", clientId: "client-synthetic" } as const,
          undefined,
        ]) {
          yield* makeStory().story(
            Story.clock(noon),
            as(sender, via),
            conversationFacts(late),
            Story.when(SendMessage.make({ conversationId, text: "Hi" })),
            Story.rejected(WindowClosed.make({ closedAt: at("2026-11-29T11:59:00Z") })),
          );
        }
      }),
  );
  it.effect(
    "with Meta's Human Agent tag in person, seven days after the person's last message, less a minute",
    () =>
      makeStory().story(
        Story.clock(noon),
        as(sender, inPerson),
        conversationFacts(
          knownConversation({
            platform: "instagram",
            socialAccountId: instagram,
            lastFromOthersAt: at("2026-11-23T12:00:30Z"),
            humanAgent: true,
          }),
        ),
        Story.when(SendMessage.make({ conversationId, text: "Hi" })),
        Story.rejected(WindowClosed.make({ closedAt: at("2026-11-30T11:59:30Z") })),
      ),
  );
  it.effect("when it is empty", () => refused(knownConversation(), ReplyEmpty.make(), "   "));
  it.effect("past the platform's length", () =>
    refused(knownConversation(), ReplyTooLong.make({ length: 501, maximum: 500 }), "x".repeat(501)),
  );
  it.effect("while another message is on its way", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written()),
      as(sender),
      conversationFacts(),
      Story.when(SendMessage.make({ conversationId, text: "Again" })),
      Story.rejected(MessagePending.make({ messageId: m1 })),
    ),
  );
});

const runAgain = Story.start(MessageDelivery, m1, { conversationId, messageId: m1 });

describe("a run that stops at any point never sends a message twice", () => {
  it.effect("stopped before its claim: it claims, and sends", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written()),
      runAgain,
      ...claimed,
      Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
      Story.call(Gate.sendMessage, callOf()),
      Story.succeed(Gate.sendMessage, sentOut),
      Story.then(conversation, MessageSent.make({ messageId: m1, platformMessageId: "status-9" })),
    ),
  );

  it.effect("stopped after its attempt was recorded: it is looked up, never sent", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written(), MessageAttempted.make({ messageId: m1 })),
      runAgain,
      ...claimed,
      Story.call(Gate.findMessage, callOf()),
      Story.succeed(Gate.findMessage, sentOut),
      Story.then(conversation, MessageSent.make({ messageId: m1, platformMessageId: "status-9" })),
    ),
  );

  it.effect("the answer was lost and the platform cannot say: in doubt", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written(), MessageAttempted.make({ messageId: m1 })),
      runAgain,
      ...claimed,
      Story.call(Gate.findMessage, callOf()),
      Story.succeed(Gate.findMessage, { _tag: "Unconfirmed", reason: "interrupted" }),
      Story.then(conversation, MessageUnconfirmed.make({ messageId: m1, reason: "interrupted" })),
    ),
  );

  it.effect("the platform proves nothing was made: failed, its message given back", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written(), MessageAttempted.make({ messageId: m1 })),
      runAgain,
      ...claimed,
      Story.call(Gate.findMessage, callOf()),
      Story.fail(Gate.findMessage, ReplyRefused.make({ reason: "platformUnavailable" })),
      Story.then(
        conversation,
        MessageFailed.make({ messageId: m1, reason: "platformUnavailable" }),
      ),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
    ),
  );

  it.effect("stopped after its end: nothing is called", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(
        conversation,
        written(),
        MessageAttempted.make({ messageId: m1 }),
        MessageSent.make({ messageId: m1, platformMessageId: "status-9" }),
      ),
      runAgain,
      Story.then(conversation),
      Story.saga(MessageDelivery, m1, { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect("one that never set out within the hour fails stranded, and its claim goes back", () =>
    makeStory().story(
      ...send,
      Story.call(Allowance.claim, claimOf()),
      Story.advance("1 hour"),
      Story.then(conversation, MessageFailed.make({ messageId: m1, reason: "stranded" })),
      // The refund gives back what the claim counts, whenever it lands; the run's own release then counts nothing.
      Story.call("refund", Allowance.release, claimOf()),
      Story.succeed("refund", Allowance.release, {}),
      Story.succeed(Allowance.claim, {}),
      Story.call("run", Allowance.release, claimOf()),
      Story.succeed("run", Allowance.release, {}),
      Story.then(conversation),
    ),
  );
});

describe("a member settles a message in doubt", () => {
  const inDoubt = [
    Story.clock(noon),
    Story.given(
      conversation,
      written(),
      MessageAttempted.make({ messageId: m1 }),
      MessageUnconfirmed.make({ messageId: m1, reason: "noResponse" }),
    ),
    as(sender),
    conversationFacts(),
  ] as const;

  it.effect("found, it is sent; then another may go", () =>
    makeStory().story(
      ...inDoubt,
      Story.when(SendMessage.make({ conversationId, text: "Again" })),
      Story.rejected(MessagePending.make({ messageId: m1 })),
      Story.when(ConfirmMessage.make({ conversationId, messageId: m1, found: true })),
      Story.then(conversation, MessageConfirmed.make({ messageId: m1, found: true })),
      Story.when(SendMessage.make({ conversationId, text: "Again" })),
      Story.replied({ messageId: m2 }),
      Story.then(conversation, written(m2, "Again")),
      Story.then(socialAccount, ConversationListed.make({ conversationId })),
      ...refusedByBilling(m2),
    ),
  );

  it.effect("not found, it never went out: its message is given back", () =>
    makeStory().story(
      ...inDoubt,
      Story.when(ConfirmMessage.make({ conversationId, messageId: m1, found: false })),
      Story.then(conversation, MessageConfirmed.make({ messageId: m1, found: false })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
    ),
  );

  it.effect("only a message in doubt, of this conversation", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written()),
      as(sender),
      conversationFacts(),
      Story.when(ConfirmMessage.make({ conversationId, messageId: m1, found: true })),
      Story.rejected(NotUnconfirmed.make({ status: "Pending" })),
      Story.when(ConfirmMessage.make({ conversationId, messageId: m2, found: true })),
      Story.rejected(MessageNotFound.make({ messageId: m2 })),
    ),
  );
});

describe("reading a conversation, and its retention", () => {
  it.effect(
    "a member marks it read; again before anyone writes, nothing; it goes 30 days after the last of it",
    () => {
      const { story, memory } = makeStory();
      return story(
        Story.clock(noon),
        as(["messages:read"]),
        conversationFacts(),
        Story.when(MarkConversationRead.make({ conversationId })),
        Story.then(
          conversation,
          ConversationMarkedRead.make({ workspaceId: ws, socialAccountId: mastodon }),
        ),
        Story.then(socialAccount, ConversationListed.make({ conversationId })),
        Story.when(MarkConversationRead.make({ conversationId })),
        Story.then(conversation),
        Story.advance("30 days"),
        // Removed, then its history dropped in the same step: what shows is its social account letting it go.
        Story.then(socialAccount, ConversationReleased.make({ conversationId })),
        Story.state(conversation, (s) => s._tag === "Absent"),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() =>
            expect(memory.conversations.reads.get(conversationId)).toEqual(at(noon)),
          ),
        ),
      );
    },
  );

  it.effect("an application without consent cannot mark it", () =>
    makeStory().story(
      as(["messages:read"], { _tag: "OAuth", clientId: "client-synthetic" }),
      conversationFacts(),
      Story.when(MarkConversationRead.make({ conversationId })),
      Story.rejected(ConsentNeeded.make({ clientId: "client-synthetic" })),
    ),
  );
});

describe("filtering conversations and counting unread conversations", () => {
  it.effect(
    "filters conversations by platform, status, unread, updatedSince, and folder, and counts unread per account",
    () => {
      const { story, memory } = makeStory();
      const convIg = ConversationId.make(`${instagram}/ig-conv-1`);
      const convMastodonReq = ConversationId.make(`${mastodon}/masto-req-1`);
      memory.conversations.conversations.set(conversationId, {
        conversationId,
        workspaceId: ws,
        socialAccountId: mastodon,
        platform: "mastodon",
        platformConversationId: "masto-1",
        participants: [{ platformId: "p1", handle: "@one", displayName: "One" }],
        request: false,
        revision: "r1",
        lastMessageAt: at(noon),
        lastFromOthersAt: at(noon),
        unlistedAt: null,
      });
      memory.conversations.conversations.set(convMastodonReq, {
        conversationId: convMastodonReq,
        workspaceId: ws,
        socialAccountId: mastodon,
        platform: "mastodon",
        platformConversationId: "masto-req-1",
        participants: [{ platformId: "p2", handle: "@two", displayName: "Two" }],
        request: true,
        revision: "r2",
        lastMessageAt: at("2026-11-29T12:00:00Z"),
        lastFromOthersAt: at("2026-11-29T12:00:00Z"),
        unlistedAt: null,
      });
      memory.conversations.conversations.set(convIg, {
        conversationId: convIg,
        workspaceId: ws,
        socialAccountId: instagram,
        platform: "instagram",
        platformConversationId: "ig-conv-1",
        participants: [{ platformId: "p3", handle: "@three", displayName: "Three" }],
        request: false,
        revision: "r3",
        lastMessageAt: at("2026-11-30T11:00:00Z"),
        lastFromOthersAt: at("2026-11-30T11:00:00Z"),
        unlistedAt: null,
      });
      memory.conversations.reads.set(convIg, at(noon));
      return story(
        Story.clock(noon),
        as(["messages:read"]),
        Story.query(Conversations, { platform: "instagram" }, [{ conversationId: convIg }]),
        Story.query(Conversations, { folder: "requests" }, [{ conversationId: convMastodonReq }]),
        Story.query(Conversations, { unread: true }, [
          { conversationId },
          { conversationId: convMastodonReq },
        ]),
        Story.query(Conversations, { status: "archived" }, []),
        Story.query(Conversations, { updatedSince: at("2026-11-30T00:00:00Z") }, [
          { conversationId },
          { conversationId: convIg },
        ]),
        Story.query(
          UnreadCount,
          {},
          {
            total: 2,
            bySocialAccount: [{ socialAccountId: mastodon, platform: "mastodon", count: 2 }],
          },
        ),
        Story.query(UnreadCount, { platform: "instagram" }, { total: 0, bySocialAccount: [] }),
        Story.query(
          UnreadCount,
          { socialAccountId: mastodon },
          {
            total: 2,
            bySocialAccount: [{ socialAccountId: mastodon, platform: "mastodon", count: 2 }],
          },
        ),
      );
    },
  );

  it.effect("an application without consent cannot read UnreadCount", () =>
    makeStory().story(
      as(["messages:read"], { _tag: "OAuth", clientId: "client-synthetic" }),
      Story.query(UnreadCount, {}),
      Story.rejected(ConsentNeeded.make({ clientId: "client-synthetic" })),
    ),
  );
});

describe("rich direct message payloads (attachments, buttons, quick replies, cards)", () => {
  const igFacts = (overrides: Partial<Extract<ConversationFactsValue, { _tag: "Known" }>> = {}) =>
    Story.provide(ConversationFacts, {
      _tag: "Known",
      workspaceId: ws,
      socialAccountId: instagram,
      platform: "instagram",
      sending: "available",
      maxLength: 1_000,
      lastFromOthersAt: at("2026-11-30T11:00:00Z"),
      messagesOn: true,
      applications: [],
      humanAgent: false,
      ...overrides,
    });
  /** Another Instagram message, with `rich`, written, claimed and sent as `platformMessageId`; the conversation is listed already. */
  const sentOnInstagram = (
    messageId: typeof m1,
    text: string,
    rich:
      | { readonly buttons: NonNullable<RichMessagePayload["buttons"]> }
      | { readonly cards: NonNullable<RichMessagePayload["cards"]> },
    platformMessageId: string,
  ) =>
    [
      Story.when(SendMessage.make({ conversationId, text, ...rich })),
      Story.then(
        conversation,
        MessageWritten.make({
          messageId,
          workspaceId: ws,
          socialAccountId: instagram,
          text,
          authorId: userId,
          humanAgent: false,
          ...rich,
        }),
      ),
      Story.then(SocialAccount.ref(instagram)),
      Story.call(Allowance.claim, claimOf(messageId)),
      Story.succeed(Allowance.claim, {}),
      Story.then(conversation, MessageAttempted.make({ messageId })),
      Story.call(Gate.sendMessage, {
        socialAccountId: instagram,
        conversationId,
        messageId,
        startedAt: at(noon),
      }),
      Story.succeed(Gate.sendMessage, {
        _tag: "Sent" as const,
        platformReplyId: platformMessageId,
        permalink: null,
      }),
      Story.then(conversation, MessageSent.make({ messageId, platformMessageId })),
    ] as const;

  it.effect(
    "allows attachment-only messages, buttons, quickReplies, and cards on Facebook/Instagram",
    () =>
      makeStory().story(
        Story.clock(noon),
        as(sender),
        igFacts(),
        Story.when(
          SendMessage.make({
            conversationId,
            text: "",
            attachments: [{ type: "image", attachmentUrl: "https://cdn.peal.example/photo.png" }],
            quickReplies: [{ title: "Yes", payload: "QR_YES" }],
          }),
        ),
        Story.then(
          conversation,
          MessageWritten.make({
            messageId: m1,
            workspaceId: ws,
            socialAccountId: instagram,
            text: "",
            authorId: userId,
            humanAgent: false,
            attachments: [{ type: "image", attachmentUrl: "https://cdn.peal.example/photo.png" }],
            quickReplies: [{ title: "Yes", payload: "QR_YES" }],
          }),
        ),
        Story.then(SocialAccount.ref(instagram), ConversationListed.make({ conversationId })),
        ...claimed,
        Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
        Story.call(Gate.sendMessage, {
          socialAccountId: instagram,
          conversationId,
          messageId: m1,
          startedAt: at(noon),
        }),
        Story.succeed(Gate.sendMessage, {
          _tag: "Sent" as const,
          platformReplyId: "ig-rich-1",
          permalink: null,
        }),
        Story.then(
          conversation,
          MessageSent.make({ messageId: m1, platformMessageId: "ig-rich-1" }),
        ),
        ...sentOnInstagram(
          m2,
          "Pick one",
          {
            buttons: [
              { type: "url", title: "Shop", url: "https://shop.peal.example" },
              { type: "postback", title: "Talk to us", payload: "TALK" },
            ],
          },
          "ig-rich-2",
        ),
        ...sentOnInstagram(
          messageIdOf(conversationId, 3),
          "",
          {
            cards: [
              {
                title: "Synthetic tee",
                subtitle: "Organic cotton",
                imageUrl: "https://cdn.peal.example/tee.png",
                buttons: [{ type: "postback", title: "Buy", payload: "BUY_TEE" }],
              },
            ],
          },
          "ig-rich-3",
        ),
      ),
  );

  it.effect(
    "enforces strict per-platform rich payload rules (phone button FB-only, file FB-only, interactive Meta-only, limits)",
    () =>
      makeStory().story(
        Story.clock(noon),
        as(sender),
        igFacts(),
        // Phone button is rejected on Instagram
        Story.when(
          SendMessage.make({
            conversationId,
            text: "Call us",
            buttons: [{ type: "phone", title: "Call", phoneNumber: "+14155550100" }],
          }),
        ),
        Story.rejected(
          PayloadNotSupported.make({
            platform: "instagram",
            reason: "Phone buttons are only supported on Facebook Messenger, not instagram.",
          }),
        ),
        // File attachment is rejected on Instagram
        Story.when(
          SendMessage.make({
            conversationId,
            text: "",
            attachments: [{ type: "file", attachmentUrl: "https://cdn.peal.example/brochure.pdf" }],
          }),
        ),
        Story.rejected(
          PayloadNotSupported.make({
            platform: "instagram",
            reason:
              'Attachment type "file" is not supported on instagram. Allowed: image, video, audio.',
          }),
        ),
        // More than three buttons is refused, even on Facebook
        igFacts({ platform: "facebook" }),
        Story.when(
          SendMessage.make({
            conversationId,
            text: "Pick one",
            buttons: ["A", "B", "C", "D"].map((title) => ({
              type: "postback" as const,
              title,
              payload: title,
            })),
          }),
        ),
        Story.rejected(
          PayloadNotSupported.make({
            platform: "facebook",
            reason: "buttons must include between 1 and 3 buttons.",
          }),
        ),
        // Phone button succeeds on Facebook
        Story.when(
          SendMessage.make({
            conversationId,
            text: "Call us",
            buttons: [{ type: "phone", title: "Call", phoneNumber: "+14155550100" }],
          }),
        ),
        Story.then(
          conversation,
          MessageWritten.make({
            messageId: m1,
            workspaceId: ws,
            socialAccountId: instagram,
            text: "Call us",
            authorId: userId,
            humanAgent: false,
            buttons: [{ type: "phone", title: "Call", phoneNumber: "+14155550100" }],
          }),
        ),
        Story.then(SocialAccount.ref(instagram), ConversationListed.make({ conversationId })),
        ...claimed,
        Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
        Story.call(Gate.sendMessage, {
          socialAccountId: instagram,
          conversationId,
          messageId: m1,
          startedAt: at(noon),
        }),
        Story.succeed(Gate.sendMessage, {
          _tag: "Sent" as const,
          platformReplyId: "fb-btn-1",
          permalink: null,
        }),
        Story.then(
          conversation,
          MessageSent.make({ messageId: m1, platformMessageId: "fb-btn-1" }),
        ),
        // Interactive payloads rejected on Mastodon
        conversationFacts(),
        Story.when(
          SendMessage.make({
            conversationId,
            text: "Pick one",
            quickReplies: [{ title: "Option A", payload: "A" }],
          }),
        ),
        Story.rejected(
          PayloadNotSupported.make({
            platform: "mastodon",
            reason:
              "Quick replies are only supported on Instagram, Facebook, and WhatsApp, not mastodon.",
          }),
        ),
      ),
  );
});

describe("conversation lifecycle controls and search", () => {
  it.effect("archives, reopens, accepts requests, searches, and deletes conversations", () => {
    const { story, memory } = makeStory();
    memory.conversations.conversations.set(conversationId, {
      conversationId,
      workspaceId: ws,
      socialAccountId: mastodon,
      platform: "mastodon",
      platformConversationId: "conv-1",
      participants: [{ platformId: "p-1", handle: "@carol", displayName: "Carol" }],
      status: "active",
      request: true,
      revision: "r1",
      lastMessageAt: at(noon),
      lastFromOthersAt: at(noon),
      unlistedAt: null,
    });
    memory.conversations.messages.set(`${conversationId}\u0000msg-1`, {
      conversationId,
      platformMessageId: "msg-1",
      fromSocialAccount: false,
      senderId: "p-1",
      text: "Hello about shipping",
      sentAt: at(noon),
      files: 0,
    });
    return story(
      Story.clock(noon),
      as(sender, inPerson),
      conversationFacts(),
      Story.query(
        UnreadCount,
        {},
        {
          total: 1,
          bySocialAccount: [{ socialAccountId: mastodon, platform: "mastodon", count: 1 }],
        },
      ),
      Story.when(SetConversationStatus.make({ conversationId, status: "archived" })),
      Story.then(
        conversation,
        ConversationStatusChanged.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          status: "archived",
        }),
      ),
      Story.query(UnreadCount, {}, { total: 0, bySocialAccount: [] }),
      Story.when(SetConversationStatus.make({ conversationId, status: "active" })),
      Story.then(
        conversation,
        ConversationStatusChanged.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          status: "active",
        }),
      ),
      Story.when(AcceptConversation.make({ conversationId })),
      Story.then(
        conversation,
        ConversationAccepted.make({ workspaceId: ws, socialAccountId: mastodon }),
      ),
      Story.query(Conversations, { q: "shipping" }, [
        {
          conversationId,
          socialAccountId: mastodon,
          platform: "mastodon",
          participants: [{ platformId: "p-1", handle: "@carol", displayName: "Carol" }],
          status: "active",
          request: false,
          lastMessageAt: at(noon),
          lastFromOthersAt: at(noon),
          readAt: null,
          unread: true,
        },
      ]),
      Story.when(DeleteConversation.make({ conversationId })),
      Story.then(
        conversation,
        ConversationDeleted.make({ workspaceId: ws, socialAccountId: mastodon }),
      ),
      Story.query(Conversations, {}, []),
    );
  });

  it.effect(
    "sending after DeleteConversation allocates a fresh monotonic message id and delivers cleanly",
    () =>
      makeStory().story(
        ...send,
        ...claimed,
        Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
        Story.call(Gate.sendMessage, callOf(m1)),
        Story.succeed(Gate.sendMessage, sentOut),
        Story.then(
          conversation,
          MessageSent.make({ messageId: m1, platformMessageId: "status-9" }),
        ),
        Story.saga(MessageDelivery, m1, { _tag: "Completed", result: undefined }),
        Story.when(DeleteConversation.make({ conversationId })),
        Story.then(
          conversation,
          ConversationDeleted.make({ workspaceId: ws, socialAccountId: mastodon }),
        ),
        Story.when(SendMessage.make({ conversationId, text: "Follow-up after delete" })),
        Story.replied({ messageId: m2 }),
        Story.then(conversation, written(m2, "Follow-up after delete")),
        Story.call(Allowance.claim, claimOf(m2)),
        Story.succeed(Allowance.claim, {}),
        Story.then(conversation, MessageAttempted.make({ messageId: m2 })),
        Story.call(Gate.sendMessage, callOf(m2)),
        Story.succeed(Gate.sendMessage, { ...sentOut, platformReplyId: "status-10" }),
        Story.then(
          conversation,
          MessageSent.make({ messageId: m2, platformMessageId: "status-10" }),
        ),
        Story.saga(MessageDelivery, m2, { _tag: "Completed", result: undefined }),
      ),
  );

  it.effect(
    "sending after 30-day RemoveConversation and DropConversation allocates a fresh message id and delivers cleanly",
    () => {
      const mAfterDrop = messageIdOf(conversationId, 5);
      const day30 = "2026-12-30T12:00:00Z";
      return makeStory().story(
        ...send,
        ...claimed,
        Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
        Story.call(Gate.sendMessage, callOf(m1)),
        Story.succeed(Gate.sendMessage, sentOut),
        Story.then(
          conversation,
          MessageSent.make({ messageId: m1, platformMessageId: "status-9" }),
        ),
        Story.saga(MessageDelivery, m1, { _tag: "Completed", result: undefined }),
        Story.advance("30 days"),
        Story.then(socialAccount, ConversationReleased.make({ conversationId })),
        Story.state(conversation, (s) => s._tag === "Absent"),
        conversationFacts(knownConversation({ lastFromOthersAt: at(day30) })),
        Story.when(SendMessage.make({ conversationId, text: "Follow-up after retention drop" })),
        Story.replied({ messageId: mAfterDrop }),
        Story.then(socialAccount, ConversationListed.make({ conversationId })),
        Story.call(Allowance.claim, {
          claimId: `message:${mAfterDrop}`,
          workspaceId: ws,
          at: at(day30),
        }),
        Story.succeed(Allowance.claim, {}),
        Story.call(Gate.sendMessage, {
          socialAccountId: mastodon,
          conversationId,
          messageId: mAfterDrop,
          startedAt: at(day30),
        }),
        Story.succeed(Gate.sendMessage, { ...sentOut, platformReplyId: "status-11" }),
        Story.saga(MessageDelivery, mAfterDrop, { _tag: "Completed", result: undefined }),
        Story.state(
          conversation,
          (s) =>
            s._tag === "Known" &&
            s.messages.length === 1 &&
            s.messages[0]?.messageId === mAfterDrop &&
            s.messages[0]?.status._tag === "Sent",
        ),
      );
    },
  );

  it.effect("announces message.failed with IDs and reason only when delivery fails", () => {
    const { story, told } = makeStory();
    return story(
      Story.clock(noon),
      as(sender, inPerson),
      conversationFacts(),
      Story.when(SendMessage.make({ conversationId, text: "Will fail" })),
      Story.then(
        conversation,
        MessageWritten.make({
          messageId: m1,
          workspaceId: ws,
          socialAccountId: mastodon,
          text: "Will fail",
          authorId: userId,
          humanAgent: false,
        }),
      ),
      Story.then(socialAccount, ConversationListed.make({ conversationId })),
      ...claimed,
      Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
      Story.call(Gate.sendMessage, {
        socialAccountId: mastodon,
        conversationId,
        messageId: m1,
        startedAt: at(noon),
      }),
      Story.fail(Gate.sendMessage, ReplyRefused.make({ reason: "windowClosed" })),
      Story.then(conversation, MessageFailed.make({ messageId: m1, reason: "windowClosed" })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          const failed = told.find((fact) => fact._tag === "MessageFailed");
          expect(failed).toBeDefined();
          expect(failed?._tag === "MessageFailed" ? failed.reason : null).toBe("windowClosed");
          expect(JSON.stringify(failed)).not.toContain("Will fail");
        }),
      ),
    );
  });
});

describe("WhatsApp 24-hour window and template enforcement", () => {
  const waAccount = SocialAccountId.make("social-account-whatsapp");
  const waFacts = (overrides: Partial<Extract<ConversationFactsValue, { _tag: "Known" }>> = {}) =>
    conversationFacts(
      knownConversation({
        platform: "whatsapp",
        socialAccountId: waAccount,
        maxLength: 4_096,
        ...overrides,
      }),
    );

  it.effect(
    "blocks free-text outside 24h (even with humanAgent) and on cold starts, while allowing approved templates",
    () =>
      makeStory().story(
        Story.clock(noon),
        as(sender, inPerson),
        // Cold conversation without template -> WindowClosed
        waFacts({ lastFromOthersAt: null }),
        Story.when(SendMessage.make({ conversationId, text: "Unsolicited free text" })),
        Story.rejected(WindowClosed.make({ closedAt: null })),
        // Outside 24h (30h ago) even with humanAgent=true -> WindowClosed
        waFacts({ lastFromOthersAt: at("2026-11-29T06:00:00Z"), humanAgent: true }),
        Story.when(SendMessage.make({ conversationId, text: "Late free text" })),
        Story.rejected(WindowClosed.make({ closedAt: at("2026-11-30T05:59:00Z") })),
        // Approved template outside 24h -> allowed!
        Story.when(
          SendMessage.make({
            conversationId,
            text: "",
            template: { name: "reengage", language: "en_US" },
          }),
        ),
        Story.then(
          conversation,
          MessageWritten.make({
            messageId: m1,
            workspaceId: ws,
            socialAccountId: waAccount,
            text: "",
            authorId: userId,
            humanAgent: true,
            template: { name: "reengage", language: "en_US" },
          }),
        ),
        Story.then(SocialAccount.ref(waAccount), ConversationListed.make({ conversationId })),
        ...claimed,
        Story.then(conversation, MessageAttempted.make({ messageId: m1 })),
        Story.call(Gate.sendMessage, {
          socialAccountId: waAccount,
          conversationId,
          messageId: m1,
          startedAt: at(noon),
        }),
        Story.succeed(Gate.sendMessage, {
          _tag: "Sent" as const,
          platformReplyId: "wamid.tpl.1",
          permalink: null,
        }),
        Story.then(
          conversation,
          MessageSent.make({ messageId: m1, platformMessageId: "wamid.tpl.1" }),
        ),
        // URL button rejected on WhatsApp (reply buttons only)
        waFacts({ lastFromOthersAt: at("2026-11-30T11:30:00Z") }),
        Story.when(
          SendMessage.make({
            conversationId,
            text: "Visit us",
            buttons: [{ type: "url", title: "Site", url: "https://peal.social" }],
          }),
        ),
        Story.rejected(
          PayloadNotSupported.make({
            platform: "whatsapp",
            reason:
              "WhatsApp interactive buttons only support `postback` reply buttons; use a template for URL buttons.",
          }),
        ),
      ),
  );
});

describe("TikTok Business 48-hour and 10-message window enforcement", () => {
  const ttAccount = SocialAccountId.make("sa-tiktok-dm");
  const ttFacts = (overrides: {
    readonly lastFromOthersAt: DateTime.Utc | null;
    readonly outboundSinceLastInbound?: number;
  }) =>
    Story.provide(ConversationFacts, {
      _tag: "Known",
      workspaceId: ws,
      socialAccountId: ttAccount,
      platform: "tiktok",
      sending: "available",
      maxLength: 5_000,
      lastFromOthersAt: overrides.lastFromOthersAt,
      messagesOn: true,
      applications: [],
      humanAgent: true,
      ...(overrides.outboundSinceLastInbound === undefined
        ? {}
        : { outboundSinceLastInbound: overrides.outboundSinceLastInbound }),
    });

  /** A TikTok message written, claimed and sent as `platformMessageId`; `listed` when its conversation is listed first. */
  const sentOnTikTok = (
    messageId: typeof m1,
    text: string,
    platformMessageId: string,
    ...listed: ReadonlyArray<ConversationListed>
  ) =>
    [
      Story.when(SendMessage.make({ conversationId, text })),
      Story.then(
        conversation,
        MessageWritten.make({
          messageId,
          workspaceId: ws,
          socialAccountId: ttAccount,
          text,
          authorId: userId,
          humanAgent: true,
        }),
      ),
      Story.then(SocialAccount.ref(ttAccount), ...listed),
      Story.call(Allowance.claim, claimOf(messageId)),
      Story.succeed(Allowance.claim, {}),
      Story.then(conversation, MessageAttempted.make({ messageId })),
      Story.call(Gate.sendMessage, {
        socialAccountId: ttAccount,
        conversationId,
        messageId,
        startedAt: at(noon),
      }),
      Story.succeed(Gate.sendMessage, {
        _tag: "Sent" as const,
        platformReplyId: platformMessageId,
        permalink: null,
      }),
      Story.then(conversation, MessageSent.make({ messageId, platformMessageId })),
    ] as const;

  it.effect(
    "blocks cold starts, enforces 48h expiry (even with humanAgent), caps consecutive outbound messages at 10, and resets after a new inbound message",
    () =>
      makeStory().story(
        as(manager, inPerson),
        Story.clock(at(noon)),
        // 1. Cold start is strictly refused
        ttFacts({ lastFromOthersAt: null }),
        Story.when(SendMessage.make({ conversationId, text: "Cold hello" })),
        Story.rejected(WindowClosed.make({ closedAt: null })),
        // 2. Expired past 48 hours (even with humanAgent: true) is refused
        ttFacts({ lastFromOthersAt: at("2026-11-28T11:58:00Z") }),
        Story.when(SendMessage.make({ conversationId, text: "Late reply" })),
        Story.rejected(WindowClosed.make({ closedAt: at("2026-11-30T11:57:00Z") })),
        // 3. Inside 48 hours with 9 consecutive outbound messages already sent -> the 10th goes
        ttFacts({ lastFromOthersAt: at("2026-11-29T12:00:00Z"), outboundSinceLastInbound: 9 }),
        ...sentOnTikTok(
          m1,
          "10th consecutive reply",
          "tt-msg-10",
          ConversationListed.make({ conversationId }),
        ),
        // 4. With 10 already sent -> the 11th is refused
        ttFacts({ lastFromOthersAt: at("2026-11-29T12:00:00Z"), outboundSinceLastInbound: 10 }),
        Story.when(SendMessage.make({ conversationId, text: "11th consecutive reply" })),
        Story.rejected(WindowClosed.make({ closedAt: null })),
        // 5. After a new inbound message resets the count to 0 -> allowed
        ttFacts({ lastFromOthersAt: at("2026-11-30T11:30:00Z"), outboundSinceLastInbound: 0 }),
        ...sentOnTikTok(m2, "Welcome back!", "tt-msg-ok"),
      ),
  );
});
