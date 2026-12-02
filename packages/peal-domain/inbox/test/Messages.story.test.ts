import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Allowance, LimitReached } from "../src/Comment/Allowance.external.ts";
import { NotUnconfirmed } from "../src/Comment/ConfirmReply.command.ts";
import { ReplyEmpty } from "../src/Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../src/Comment/ReplyTooLong.rejection.ts";
import { ConfirmMessage, MessageConfirmed, MessageNotFound } from "../src/Conversation/ConfirmMessage.command.ts";
import { ConsentNeeded } from "../src/Conversation/ConsentNeeded.rejection.ts";
import { Conversation } from "../src/Conversation/Conversation.aggregate.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";
import { type ConversationFactsValue, ConversationFacts } from "../src/Conversation/ConversationFacts.context.ts";
import { ConversationNotFound } from "../src/Conversation/ConversationNotFound.rejection.ts";
import { MessageSent, MessageUnconfirmed } from "../src/Conversation/EndMessage.command.ts";
import { ConversationMarkedRead, MarkConversationRead } from "../src/Conversation/MarkConversationRead.command.ts";
import { messageIdOf } from "../src/Conversation/Message.id.ts";
import { MessageDelivery } from "../src/Conversation/MessageDelivery.saga.ts";
import { MessageFailed } from "../src/Conversation/MessageFailed.event.ts";
import { MessagesOff } from "../src/Conversation/MessagesOff.rejection.ts";
import { MessagePending, MessageWritten, SendMessage, WindowClosed } from "../src/Conversation/SendMessage.command.ts";
import { MessageAttempted } from "../src/Conversation/StartMessage.command.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { type AccountFactsValue, AccountFacts } from "../src/SocialAccount/AccountFacts.context.ts";
import { ConversationListed, ConversationReleased } from "../src/SocialAccount/ListConversation.command.ts";
import { MessagesTurnedOff } from "../src/SocialAccount/MessagesTurnedOff.event.ts";
import { MessagesUnavailable } from "../src/SocialAccount/MessagesUnavailable.rejection.ts";
import { MessagesNudged, NudgeMessages } from "../src/SocialAccount/NudgeMessages.command.ts";
import { MessagesRead, MessagesReadPutOff, RecordMessagesRead } from "../src/SocialAccount/RecordMessagesRead.command.ts";
import { SocialAccountNotFound } from "../src/SocialAccount/SocialAccountNotFound.rejection.ts";
import { TurnOffMessages } from "../src/SocialAccount/TurnOffMessages.command.ts";
import { MessagesTurnedOn, TurnOnMessages } from "../src/SocialAccount/TurnOnMessages.command.ts";
import { AllowApplication, ApplicationAllowed } from "../src/Workspace/AllowApplication.command.ts";
import { ApplicationDisallowed, DisallowApplication } from "../src/Workspace/DisallowApplication.command.ts";
import { WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { SocialAccountAdded } from "../src/Workspace/SocialAccountAdded.event.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { as, at, makeStory, mastodon, otherWs, socialAccount, userId, workspace, ws } from "./fixtures.ts";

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
) =>
  Story.provide(AccountFacts, value);

const turnedOn = new MessagesTurnedOn({ workspaceId: ws, platform: "mastodon", by: userId });
const turnOn = new TurnOnMessages({ socialAccountId: mastodon, workspaceId: ws });

describe("turning a social account's messages on", () => {
  it.effect("an owner in person turns them on: read at once, and the workspace learns of the social account", () => {
    const { story, memory } = makeStory();
    return story(
      Story.clock(noon),
      as(manager, inPerson),
      accountFacts(),
      Story.when(turnOn),
      Story.then(socialAccount, turnedOn),
      Story.then(workspace, new SocialAccountAdded({ socialAccountId: mastodon })),
      Story.when(turnOn),
      Story.then(socialAccount),
    ).pipe(Effect.tap(() => Effect.sync(() => expect(memory.mailboxes.get(mastodon)?.nextReadAt).toEqual(at(noon)))));
  });

  it.effect("only in person: an API key, an application or staff acting as a member are refused", () =>
    makeStory().story(
      as(manager, { _tag: "ApiKey", keyId: "key-1" }),
      accountFacts(),
      Story.when(turnOn),
      Story.rejected(new PersonRequired()),
      as(manager, { _tag: "OAuth", clientId: "client-synthetic" }),
      Story.when(turnOn),
      Story.rejected(new PersonRequired()),
      as(manager, { _tag: "Session", secondFactor: false, impersonatedBy: userId }),
      Story.when(turnOn),
      Story.rejected(new MissingPermission({ permission: "messages:manage" })),
    ),
  );

  it.effect("without messages:manage", () =>
    makeStory().story(
      as(sender, inPerson),
      accountFacts(),
      Story.when(turnOn),
      Story.rejected(new MissingPermission({ permission: "messages:manage" })),
    ),
  );

  it.effect("another workspace's social account, or one not connected, reads as not found", () =>
    makeStory().story(
      as(manager, inPerson),
      accountFacts({ _tag: "Known", workspaceId: otherWs, platform: "mastodon", replying: "available", moderating: "unsupported", messaging: "available" }),
      Story.when(turnOn),
      Story.rejected(new SocialAccountNotFound({ socialAccountId: mastodon })),
      accountFacts({ _tag: "Unknown" }),
      Story.when(turnOn),
      Story.rejected(new SocialAccountNotFound({ socialAccountId: mastodon })),
    ),
  );

  it.effect("an erased workspace turns nothing on", () =>
    makeStory().story(
      Story.given(workspace, new WorkspaceErased({ socialAccounts: [], automations: [] })),
      as(manager, inPerson),
      accountFacts(),
      Story.when(turnOn),
      Story.rejected(new SocialAccountNotFound({ socialAccountId: mastodon })),
    ),
  );

  it.effect("a sign-in without the messages, or a platform without them, cannot", () =>
    makeStory().story(
      as(manager, inPerson),
      accountFacts({ _tag: "Known", workspaceId: ws, platform: "mastodon", replying: "available", moderating: "unsupported", messaging: "reconnect" }),
      Story.when(turnOn),
      Story.rejected(new MessagesUnavailable({ standing: "reconnect" })),
      accountFacts({ _tag: "Known", workspaceId: ws, platform: "x", replying: "available", moderating: "unsupported", messaging: "available" }),
      Story.when(turnOn),
      Story.rejected(new MessagesUnavailable({ standing: "unsupported" })),
    ),
  );
});

describe("turning them off", () => {
  it.effect("forgets the social account's conversations at once, and its schedule; off already, nothing", () => {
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
      Story.when(new TurnOffMessages({ socialAccountId: mastodon })),
      Story.then(socialAccount, new MessagesTurnedOff({ reason: "member" })),
      // The platform is asked to stop telling the server of its messages.
      Story.call(Gate.stopMessages, { socialAccountId: mastodon }),
      Story.succeed(Gate.stopMessages, {}),
      Story.when(new TurnOffMessages({ socialAccountId: mastodon })),
      Story.then(socialAccount),
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          expect(memory.conversations.conversations.size).toBe(0);
          expect(memory.mailboxes.size).toBe(0);
        }),
      ),
    );
  });

  it.effect("only in person", () =>
    makeStory().story(
      Story.given(socialAccount, turnedOn),
      as(manager, { _tag: "ApiKey", keyId: "key-1" }),
      accountFacts(),
      Story.when(new TurnOffMessages({ socialAccountId: mastodon })),
      Story.rejected(new PersonRequired()),
    ),
  );
});

describe("reading a social account's messages", () => {
  it.effect("a read with a message from the last day is due again in 20 minutes, an older one in an hour", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(socialAccount, turnedOn),
      Story.when(
        new RecordMessagesRead({
          socialAccountId: mastodon,
          result: { _tag: "Read", received: [ConversationId.make("conversation-1")], lastMessageAt: at("2026-11-30T11:50:00Z") },
        }),
      ),
      Story.replied({ kept: true }),
      Story.then(
        socialAccount,
        new MessagesRead({
          received: [ConversationId.make("conversation-1")],
          lastMessageAt: at("2026-11-30T11:50:00Z"),
          nextReadAt: at("2026-11-30T12:20:00Z"),
        }),
      ),
      Story.when(
        new RecordMessagesRead({
          socialAccountId: mastodon,
          result: { _tag: "Read", received: [], lastMessageAt: at("2026-11-20T11:50:00Z") },
        }),
      ),
      Story.then(
        socialAccount,
        new MessagesRead({ received: [], lastMessageAt: at("2026-11-20T11:50:00Z"), nextReadAt: at("2026-11-30T13:00:00Z") }),
      ),
    ),
  );

  it.effect("a read of messages turned off meanwhile is not kept", () =>
    makeStory().story(
      Story.when(new RecordMessagesRead({ socialAccountId: mastodon, result: { _tag: "Read", received: [], lastMessageAt: null } })),
      Story.replied({ kept: false }),
      Story.then(socialAccount),
    ),
  );

  it.effect("a sign-in that no longer grants them turns them off: the switch never stays on unread", () =>
    makeStory().story(
      Story.given(socialAccount, turnedOn),
      Story.when(new RecordMessagesRead({ socialAccountId: mastodon, result: { _tag: "Ungranted" } })),
      Story.replied({ kept: false }),
      Story.then(socialAccount, new MessagesTurnedOff({ reason: "ungranted" })),
      // A platform that refuses to stop leaves things as they are: nothing kept.
      Story.call(Gate.stopMessages, { socialAccountId: mastodon }),
      Story.fail(Gate.stopMessages, new ReplyRefused({ reason: "reconnectNeeded" })),
    ),
  );

  it.effect("a platform's hold puts the read off, and an event never brings it before the hold", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(socialAccount, turnedOn),
      Story.when(
        new RecordMessagesRead({ socialAccountId: mastodon, result: { _tag: "PutOff", until: at("2026-11-30T14:00:00Z") } }),
      ),
      Story.then(
        socialAccount,
        new MessagesReadPutOff({ nextReadAt: at("2026-11-30T14:00:00Z"), notBefore: at("2026-11-30T14:00:00Z") }),
      ),
      Story.when(new NudgeMessages({ socialAccountId: mastodon })),
      Story.then(socialAccount),
    ),
  );

  it.effect("a refused sign-in puts the read off without a hold: the account's next event, once reconnected, reads at once", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(socialAccount, turnedOn),
      Story.when(new RecordMessagesRead({ socialAccountId: mastodon, result: { _tag: "Refused" } })),
      Story.replied({ kept: true }),
      Story.then(socialAccount, new MessagesReadPutOff({ nextReadAt: at("2026-11-30T12:30:00Z"), notBefore: at(noon) })),
      Story.advance("3 minutes"),
      Story.when(new NudgeMessages({ socialAccountId: mastodon })),
      Story.then(socialAccount, new MessagesNudged({ nextReadAt: at("2026-11-30T12:03:00Z") })),
    ),
  );

  it.effect("a platform's event brings the next read to now; one already due records nothing", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(
        socialAccount,
        turnedOn,
        new MessagesRead({ received: [], lastMessageAt: null, nextReadAt: at("2026-11-30T13:00:00Z") }),
      ),
      Story.advance("10 minutes"),
      Story.when(new NudgeMessages({ socialAccountId: mastodon })),
      Story.then(socialAccount, new MessagesNudged({ nextReadAt: at("2026-11-30T12:10:00Z") })),
      Story.when(new NudgeMessages({ socialAccountId: mastodon })),
      Story.then(socialAccount),
    ),
  );

  it.effect("an event for messages that are off records nothing", () =>
    makeStory().story(Story.when(new NudgeMessages({ socialAccountId: mastodon })), Story.then(socialAccount)),
  );
});

describe("allowing an application to the workspace's messages", () => {
  it.effect("an owner in person allows it, and takes it back; twice records nothing", () =>
    makeStory().story(
      as(manager, inPerson),
      Story.when(new AllowApplication({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace, new ApplicationAllowed({ clientId: "client-synthetic" })),
      Story.when(new AllowApplication({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace),
      Story.when(new DisallowApplication({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace, new ApplicationDisallowed({ clientId: "client-synthetic" })),
      Story.when(new DisallowApplication({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.then(workspace),
    ),
  );

  it.effect("never through a key or an application, nor in another workspace", () =>
    makeStory().story(
      as(manager, { _tag: "OAuth", clientId: "client-synthetic" }),
      Story.when(new AllowApplication({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.rejected(new PersonRequired()),
      as(manager, inPerson, otherWs),
      Story.when(new AllowApplication({ workspaceId: ws, clientId: "client-synthetic" })),
      Story.rejected(new MissingPermission({ permission: "messages:manage" })),
    ),
  );
});

const conversationId = ConversationId.make("conversation-1");
const conversation = Conversation.ref(conversationId);
const m1 = messageIdOf(conversationId, 1);
const m2 = messageIdOf(conversationId, 2);

const knownConversation = (overrides: Partial<Extract<ConversationFactsValue, { _tag: "Known" }>> = {}): ConversationFactsValue => ({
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
const conversationFacts = (value: ConversationFactsValue = knownConversation()) => Story.provide(ConversationFacts, value);

const written = (messageId = m1, text = "Thanks for writing!", authorId: typeof userId | null = userId) =>
  new MessageWritten({ messageId, workspaceId: ws, socialAccountId: mastodon, text, authorId, humanAgent: false });
const claimOf = (messageId = m1) => ({ claimId: `message:${messageId}`, workspaceId: ws, at: at(noon) });
const callOf = (messageId = m1) => ({ socialAccountId: mastodon, conversationId, messageId, startedAt: at(noon) });
const sentOut = { _tag: "Sent" as const, platformReplyId: "status-9", permalink: null };
const claimed = [Story.call(Allowance.claim, claimOf()), Story.succeed(Allowance.claim, {})] as const;

const send = [
  Story.clock(noon),
  as(sender),
  conversationFacts(),
  Story.when(new SendMessage({ conversationId, text: "Thanks for writing!" })),
  Story.replied({ messageId: m1 }),
  Story.then(conversation, written()),
  Story.then(socialAccount, new ConversationListed({ conversationId })),
] as const;

/** Billing refuses the message's claim: it fails before any call, and nothing claimed is given back. */
const refusedByBilling = (messageId = m1) =>
  [
    Story.call(Allowance.claim, claimOf(messageId)),
    Story.fail(Allowance.claim, new LimitReached({ reason: "monthFull" })),
    Story.then(conversation, new MessageFailed({ messageId, reason: "limitReached" })),
  ] as const;

describe("a member sends a direct message", () => {
  it.effect("it is written, its outbound message claimed, its attempt recorded before the call, and sent", () => {
    const { story } = makeStory();
    return story(
      ...send,
      ...claimed,
      Story.then(conversation, new MessageAttempted({ messageId: m1 })),
      Story.call(Gate.sendMessage, callOf()),
      Story.succeed(Gate.sendMessage, sentOut),
      Story.then(conversation, new MessageSent({ messageId: m1, platformMessageId: "status-9" })),
      Story.saga(MessageDelivery, m1, { _tag: "Completed", result: undefined }),
    );
  });

  it.effect("an application allowed by the workspace sends; one not allowed is refused", () =>
    makeStory().story(
      Story.clock(noon),
      as(sender, { _tag: "OAuth", clientId: "client-synthetic" }),
      conversationFacts(),
      Story.when(new SendMessage({ conversationId, text: "Hi" })),
      Story.rejected(new ConsentNeeded({ clientId: "client-synthetic" })),
      conversationFacts(knownConversation({ applications: ["client-synthetic"] })),
      Story.when(new SendMessage({ conversationId, text: "Hi" })),
      Story.replied({ messageId: m1 }),
      Story.then(conversation, written(m1, "Hi")),
      Story.then(socialAccount, new ConversationListed({ conversationId })),
      ...refusedByBilling(),
    ),
  );

  it.effect("the platform refuses it: failed, its message given back", () =>
    makeStory().story(
      ...send,
      ...claimed,
      Story.then(conversation, new MessageAttempted({ messageId: m1 })),
      Story.call(Gate.sendMessage, {}),
      Story.fail(Gate.sendMessage, new ReplyRefused({ reason: "windowClosed" })),
      Story.then(conversation, new MessageFailed({ messageId: m1, reason: "windowClosed" })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
    ),
  );

  it.effect("billing without room fails it before any call", () =>
    makeStory().story(
      ...send,
      Story.call(Allowance.claim, claimOf()),
      Story.fail(Allowance.claim, new LimitReached({ reason: "spendCapReached" })),
      Story.then(conversation, new MessageFailed({ messageId: m1, reason: "limitReached" })),
    ),
  );

  it.effect("an adapter that breaks during the call leaves it in doubt", () =>
    makeStory().story(
      ...send,
      ...claimed,
      Story.then(conversation, new MessageAttempted({ messageId: m1 })),
      Story.call(Gate.sendMessage, {}),
      Story.die(Gate.sendMessage, new Error("socket closed")),
      Story.then(conversation, new MessageUnconfirmed({ messageId: m1, reason: "adapterFailure" })),
    ),
  );
});

describe("Meta's Human Agent tag", () => {
  it.effect("lets a person, in person, answer up to seven days after the person's last message where the server holds it", () =>
    makeStory().story(
      Story.clock(noon),
      as(sender, inPerson),
      conversationFacts(
        knownConversation({ platform: "instagram", socialAccountId: instagram, lastFromOthersAt: at("2026-11-27T12:00:00Z"), humanAgent: true }),
      ),
      Story.when(new SendMessage({ conversationId, text: "Sorry for the wait" })),
      Story.replied({ messageId: m1 }),
      Story.then(
        conversation,
        // Let go under the Human Agent tag, which its delivery reads.
        new MessageWritten({ messageId: m1, workspaceId: ws, socialAccountId: instagram, text: "Sorry for the wait", authorId: userId, humanAgent: true }),
      ),
      Story.then(SocialAccount.ref(instagram), new ConversationListed({ conversationId })),
      // Its delivery is the saga's, as any message's: here billing has no room, which ends it.
      ...refusedByBilling(),
    ),
  );
  it.effect("is not the server's to give where it does not hold Meta's feature: the 24 hours stand", () =>
    makeStory().story(
      Story.clock(noon),
      as(sender, inPerson),
      conversationFacts(knownConversation({ platform: "instagram", socialAccountId: instagram, lastFromOthersAt: at("2026-11-27T12:00:00Z") })),
      Story.when(new SendMessage({ conversationId, text: "Sorry for the wait" })),
      Story.rejected(new WindowClosed({ closedAt: at("2026-11-28T11:59:00Z") })),
    ),
  );
});

describe("a message is refused before anything is written", () => {
  const refused = (facts: ConversationFactsValue, rejection: unknown, text = "Hi", permissions = sender) =>
    makeStory().story(
      Story.clock(noon),
      as(permissions),
      conversationFacts(facts),
      Story.when(new SendMessage({ conversationId, text })),
      Story.rejected(rejection as never),
    );

  it.effect("without messages:send", () =>
    refused(knownConversation(), new MissingPermission({ permission: "messages:send" }), "Hi", ["messages:read"]),
  );
  it.effect("to staff acting as a member", () =>
    makeStory().story(
      as(sender, { _tag: "Session", secondFactor: true, impersonatedBy: userId }),
      conversationFacts(),
      Story.when(new SendMessage({ conversationId, text: "Hi" })),
      Story.rejected(new MissingPermission({ permission: "messages:send" })),
    ),
  );
  it.effect("in a conversation the store does not hold", () =>
    refused({ _tag: "Unknown" }, new ConversationNotFound({ conversationId })),
  );
  it.effect("in another workspace's conversation", () =>
    refused(knownConversation({ workspaceId: otherWs }), new ConversationNotFound({ conversationId })),
  );
  it.effect("with the social account's messages off", () => refused(knownConversation({ messagesOn: false }), new MessagesOff()));
  it.effect("on a social account that must be reconnected", () =>
    refused(knownConversation({ sending: "reconnect" }), new MessagesUnavailable({ standing: "reconnect" })),
  );
  it.effect("in a conversation nobody else wrote in: Peal never starts one", () =>
    refused(knownConversation({ lastFromOthersAt: null }), new WindowClosed({ closedAt: null })),
  );
  it.effect("on Meta's platforms, 24 hours after the person's last message, less a minute", () =>
    refused(
      knownConversation({ platform: "instagram", socialAccountId: instagram, lastFromOthersAt: at("2026-11-29T12:00:30Z") }),
      new WindowClosed({ closedAt: at("2026-11-30T11:59:30Z") }),
    ),
  );
  it.effect("with Meta's Human Agent tag, but from an API key, an application or a policy: the 24 hours stand", () =>
    Effect.gen(function* () {
      const late = knownConversation({ platform: "instagram", socialAccountId: instagram, lastFromOthersAt: at("2026-11-28T12:00:00Z"), humanAgent: true, applications: ["client-synthetic"] });
      for (const via of [{ _tag: "ApiKey", keyId: "key-1" } as const, { _tag: "OAuth", clientId: "client-synthetic" } as const, undefined]) {
        yield* makeStory().story(
          Story.clock(noon),
          as(sender, via),
          conversationFacts(late),
          Story.when(new SendMessage({ conversationId, text: "Hi" })),
          Story.rejected(new WindowClosed({ closedAt: at("2026-11-29T11:59:00Z") })),
        );
      }
    }),
  );
  it.effect("with Meta's Human Agent tag in person, seven days after the person's last message, less a minute", () =>
    makeStory().story(
      Story.clock(noon),
      as(sender, inPerson),
      conversationFacts(
        knownConversation({ platform: "instagram", socialAccountId: instagram, lastFromOthersAt: at("2026-11-23T12:00:30Z"), humanAgent: true }),
      ),
      Story.when(new SendMessage({ conversationId, text: "Hi" })),
      Story.rejected(new WindowClosed({ closedAt: at("2026-11-30T11:59:30Z") })),
    ),
  );
  it.effect("when it is empty", () => refused(knownConversation(), new ReplyEmpty(), "   "));
  it.effect("past the platform's length", () =>
    refused(knownConversation(), new ReplyTooLong({ length: 501, maximum: 500 }), "x".repeat(501)),
  );
  it.effect("while another message is on its way", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written()),
      as(sender),
      conversationFacts(),
      Story.when(new SendMessage({ conversationId, text: "Again" })),
      Story.rejected(new MessagePending({ messageId: m1 })),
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
      Story.then(conversation, new MessageAttempted({ messageId: m1 })),
      Story.call(Gate.sendMessage, callOf()),
      Story.succeed(Gate.sendMessage, sentOut),
      Story.then(conversation, new MessageSent({ messageId: m1, platformMessageId: "status-9" })),
    ),
  );

  it.effect("stopped after its attempt was recorded: it is looked up, never sent", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written(), new MessageAttempted({ messageId: m1 })),
      runAgain,
      ...claimed,
      Story.call(Gate.findMessage, callOf()),
      Story.succeed(Gate.findMessage, sentOut),
      Story.then(conversation, new MessageSent({ messageId: m1, platformMessageId: "status-9" })),
    ),
  );

  it.effect("the answer was lost and the platform cannot say: in doubt", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written(), new MessageAttempted({ messageId: m1 })),
      runAgain,
      ...claimed,
      Story.call(Gate.findMessage, callOf()),
      Story.succeed(Gate.findMessage, { _tag: "Unconfirmed", reason: "interrupted" }),
      Story.then(conversation, new MessageUnconfirmed({ messageId: m1, reason: "interrupted" })),
    ),
  );

  it.effect("the platform proves nothing was made: failed, its message given back", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(conversation, written(), new MessageAttempted({ messageId: m1 })),
      runAgain,
      ...claimed,
      Story.call(Gate.findMessage, callOf()),
      Story.fail(Gate.findMessage, new ReplyRefused({ reason: "platformUnavailable" })),
      Story.then(conversation, new MessageFailed({ messageId: m1, reason: "platformUnavailable" })),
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
        new MessageAttempted({ messageId: m1 }),
        new MessageSent({ messageId: m1, platformMessageId: "status-9" }),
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
      Story.then(conversation, new MessageFailed({ messageId: m1, reason: "stranded" })),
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
      new MessageAttempted({ messageId: m1 }),
      new MessageUnconfirmed({ messageId: m1, reason: "noResponse" }),
    ),
    as(sender),
    conversationFacts(),
  ] as const;

  it.effect("found, it is sent; then another may go", () =>
    makeStory().story(
      ...inDoubt,
      Story.when(new SendMessage({ conversationId, text: "Again" })),
      Story.rejected(new MessagePending({ messageId: m1 })),
      Story.when(new ConfirmMessage({ conversationId, messageId: m1, found: true })),
      Story.then(conversation, new MessageConfirmed({ messageId: m1, found: true })),
      Story.when(new SendMessage({ conversationId, text: "Again" })),
      Story.replied({ messageId: m2 }),
      Story.then(conversation, written(m2, "Again")),
      Story.then(socialAccount, new ConversationListed({ conversationId })),
      ...refusedByBilling(m2),
    ),
  );

  it.effect("not found, it never went out: its message is given back", () =>
    makeStory().story(
      ...inDoubt,
      Story.when(new ConfirmMessage({ conversationId, messageId: m1, found: false })),
      Story.then(conversation, new MessageConfirmed({ messageId: m1, found: false })),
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
      Story.when(new ConfirmMessage({ conversationId, messageId: m1, found: true })),
      Story.rejected(new NotUnconfirmed({ status: "Pending" })),
      Story.when(new ConfirmMessage({ conversationId, messageId: m2, found: true })),
      Story.rejected(new MessageNotFound({ messageId: m2 })),
    ),
  );
});

describe("reading a conversation, and its retention", () => {
  it.effect("a member marks it read; again before anyone writes, nothing; it goes 30 days after the last of it", () => {
    const { story, memory } = makeStory();
    return story(
      Story.clock(noon),
      as(["messages:read"]),
      conversationFacts(),
      Story.when(new MarkConversationRead({ conversationId })),
      Story.then(conversation, new ConversationMarkedRead({ workspaceId: ws, socialAccountId: mastodon })),
      Story.then(socialAccount, new ConversationListed({ conversationId })),
      Story.when(new MarkConversationRead({ conversationId })),
      Story.then(conversation),
      Story.advance("30 days"),
      // Removed, then its history dropped in the same step: what shows is its social account letting it go.
      Story.then(socialAccount, new ConversationReleased({ conversationId })),
      Story.state(conversation, (s) => s._tag === "Absent"),
    ).pipe(Effect.tap(() => Effect.sync(() => expect(memory.conversations.reads.get(conversationId)).toEqual(at(noon)))));
  });

  it.effect("an application without consent cannot mark it", () =>
    makeStory().story(
      as(["messages:read"], { _tag: "OAuth", clientId: "client-synthetic" }),
      conversationFacts(),
      Story.when(new MarkConversationRead({ conversationId })),
      Story.rejected(new ConsentNeeded({ clientId: "client-synthetic" })),
    ),
  );
});
