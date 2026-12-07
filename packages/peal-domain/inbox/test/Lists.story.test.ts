import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { AutomationSkipped } from "../src/Automation/AnswerComment.command.ts";
import { AutomationNotFound } from "../src/Automation/AutomationNotFound.rejection.ts";
import { Matches } from "../src/Automation/Matches.query.ts";
import { AutomationStarted } from "../src/Automation/StartAutomation.command.ts";
import { ArchiveComment, CommentArchived } from "../src/Comment/ArchiveComment.command.ts";
import { Comments, ThreadNotFound } from "../src/Comment/Comments.query.ts";
import { ConsentNeeded } from "../src/Conversation/ConsentNeeded.rejection.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";
import { ConversationNotFound } from "../src/Conversation/ConversationNotFound.rejection.ts";
import { Conversations } from "../src/Conversation/Conversations.query.ts";
import { Messages } from "../src/Conversation/Messages.query.ts";
import { InvalidCursor } from "../src/Page.ts";
import { Threads } from "../src/Thread/Threads.query.ts";
import { ApplicationAllowed } from "../src/Workspace/AllowApplication.command.ts";
import {
  a1,
  as,
  at,
  automation,
  c1,
  c2,
  c3,
  comment,
  fact,
  facts,
  followed,
  makeStory,
  mastodon,
  otherWs,
  postId,
  threadId,
  workspace,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const reader = ["inbox:read"];
const answerer = ["inbox:read", "inbox:reply"];

describe("the threads' list", () => {
  it.effect(
    "counts the comments others wrote and those that wait; the account's own answer and an archive count as dealt with",
    () => {
      const { story } = makeStory([
        fact(c1, "First"),
        fact(c2, "Second"),
        fact(c3, "Thanks!", { fromSocialAccount: true, parentId: "status-comment-2" }),
      ]);
      return story(
        Story.clock("2026-11-30T12:30:00Z"),
        ...followed(),
        as(reader),
        Story.query(Threads, {}, [
          { threadId, postId, status: "reading", comments: 2, unanswered: 1 },
        ]),
        as(answerer),
        facts(),
        Story.when(ArchiveComment.make({ commentId: c1 })),
        Story.then(
          comment,
          CommentArchived.make({ workspaceId: ws, socialAccountId: mastodon, threadId }),
        ),
        as(reader),
        Story.query(Threads, {}, [{ threadId, comments: 2, unanswered: 0 }]),
        Story.query(Threads, { status: "ended" }, []),
      );
    },
  );

  it.effect("lists only the caller's workspace, and needs inbox:read", () =>
    makeStory([fact(c1, "First")]).story(
      ...followed(),
      as(reader, undefined, otherWs),
      Story.query(Threads, {}, []),
      as([]),
      Story.query(Threads, {}),
      Story.rejected(MissingPermission.make({ permission: "inbox:read" })),
    ),
  );

  it.effect("refuses a cursor it never gave", () =>
    makeStory().story(
      as(reader),
      Story.query(Threads, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(InvalidCursor.make()),
    ),
  );
});

describe("a thread's comments", () => {
  it.effect(
    "newest first, with whether each was answered or archived; the account's own are not listed",
    () =>
      makeStory([
        fact(c1, "First", { writtenAt: at("2026-11-30T12:05:00Z") }),
        fact(c2, "Second", { writtenAt: at("2026-11-30T12:06:00Z") }),
        fact(c3, "Thanks!", { fromSocialAccount: true, parentId: "status-comment-1" }),
      ]).story(
        ...followed(),
        as(reader),
        Story.query(Comments, { threadId }, [
          { commentId: c2, text: "Second", answered: false },
          { commentId: c1, text: "First", answered: true },
        ]),
      ),
  );

  it.effect("another workspace's thread reads as not found", () =>
    makeStory().story(
      ...followed(),
      as(reader, undefined, otherWs),
      Story.query(Comments, { threadId }),
      Story.rejected(ThreadNotFound.make({ threadId })),
    ),
  );
});

describe("an automation's matches", () => {
  const started = AutomationStarted.make({
    workspaceId: ws,
    scope: { _tag: "SocialAccount", socialAccountId: mastodon },
    keywords: ["price"],
    reply: "See our site.",
    startedBy: null,
  });

  it.effect("newest first, for its workspace's members only", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:00:00Z"),
      Story.given(
        automation,
        started,
        AutomationSkipped.make({ commentId: c2, reason: "samePerson" }),
      ),
      Story.clock("2026-11-30T12:05:00Z"),
      Story.given(automation, AutomationSkipped.make({ commentId: c1, reason: "samePerson" })),
      as(reader),
      Story.query(Matches, { automationId: a1 }, (rows) => {
        if (rows.map((row) => row.commentId).join() !== [c1, c2].join())
          throw new Error("the later match first expected");
      }),
      as(reader, undefined, otherWs),
      Story.query(Matches, { automationId: a1 }),
      Story.rejected(AutomationNotFound.make({ automationId: a1 })),
    ),
  );
});

describe("the conversations' lists", () => {
  const conversationId = ConversationId.make("conversation-1");
  const seeded = () => {
    const made = makeStory();
    made.memory.conversations.conversations.set(conversationId, {
      conversationId,
      workspaceId: ws,
      socialAccountId: mastodon,
      platform: "mastodon",
      platformConversationId: "c-1",
      participants: [{ platformId: "person-1", handle: "@person", displayName: null }],
      request: false,
      revision: null,
      lastMessageAt: at("2026-11-30T12:00:00Z"),
      lastFromOthersAt: at("2026-11-30T12:00:00Z"),
      unlistedAt: null,
    });
    made.memory.conversations.messages.set("m", {
      conversationId,
      platformMessageId: "dm-1",
      fromSocialAccount: false,
      senderId: "person-1",
      text: "Hello",
      sentAt: at("2026-11-30T12:00:00Z"),
      files: 0,
    });
    return made;
  };
  const messagesReader = ["messages:read"];

  it.effect("a member who may read messages lists them, unread; inbox:read alone does not", () =>
    seeded().story(
      as(messagesReader),
      Story.query(Conversations, {}, [{ conversationId, unread: true }]),
      Story.query(Messages, { conversationId }, [{ platformMessageId: "dm-1", text: "Hello" }]),
      as(reader),
      Story.query(Conversations, {}),
      Story.rejected(MissingPermission.make({ permission: "messages:read" })),
    ),
  );

  it.effect("an application reads them once the workspace allowed it", () =>
    seeded().story(
      as(messagesReader, { _tag: "OAuth", clientId: "client-synthetic" }),
      Story.query(Conversations, {}),
      Story.rejected(ConsentNeeded.make({ clientId: "client-synthetic" })),
      Story.given(workspace, ApplicationAllowed.make({ clientId: "client-synthetic" })),
      Story.query(Conversations, {}, [{ conversationId }]),
    ),
  );

  it.effect("another workspace's conversation reads as not found", () =>
    seeded().story(
      as(messagesReader, undefined, otherWs),
      Story.query(Conversations, {}, []),
      Story.query(Messages, { conversationId }),
      Story.rejected(ConversationNotFound.make({ conversationId })),
    ),
  );
});
