import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AutomationTriggered } from "../src/Automation/AnswerComment.command.ts";
import { AutomationDmTriggered } from "../src/Automation/AnswerDirectMessage.command.ts";
import { Automation } from "../src/Automation/Automation.aggregate.ts";
import { AutomationId } from "../src/Automation/Automation.id.ts";
import { DmNotSupported } from "../src/Automation/DmNotSupported.rejection.ts";
import { InvalidAutomationAction } from "../src/Automation/InvalidAutomationAction.rejection.ts";
import {
  AutomationNotPossible,
  AutomationStarted,
  StartAutomation,
} from "../src/Automation/StartAutomation.command.ts";
import { Allowance } from "../src/Comment/Allowance.external.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { CommentId } from "../src/Comment/Comment.id.ts";
import { PrivateReplySent } from "../src/Comment/EndPrivateReply.command.ts";
import { ReplySent } from "../src/Comment/EndReply.command.ts";
import { privateReplyIdOf, replyIdOf } from "../src/Comment/Reply.id.ts";
import { PrivateReplyWritten } from "../src/Comment/ReplyPrivately.command.ts";
import { ReplyWritten } from "../src/Comment/ReplyWritten.event.ts";
import { PrivateReplyAttempted } from "../src/Comment/StartPrivateReply.command.ts";
import { ReplyAttempted } from "../src/Comment/StartReply.command.ts";
import { Conversation } from "../src/Conversation/Conversation.aggregate.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";
import { MessageSent } from "../src/Conversation/EndMessage.command.ts";
import { messageIdOf } from "../src/Conversation/Message.id.ts";
import { MessageWritten } from "../src/Conversation/SendMessage.command.ts";
import { MessageAttempted } from "../src/Conversation/StartMessage.command.ts";
import { Gate } from "../src/Gate.external.ts";
import { AutomationAttached } from "../src/SocialAccount/AutomationAttached.event.ts";
import { ConversationListed } from "../src/SocialAccount/ListConversation.command.ts";
import {
  MessagesRead,
  RecordMessagesRead,
} from "../src/SocialAccount/RecordMessagesRead.command.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { SocialAccountReplied } from "../src/SocialAccount/SocialAccountReplied.event.ts";
import { ThreadAdded } from "../src/SocialAccount/ThreadAdded.event.ts";
import { MessagesTurnedOn } from "../src/SocialAccount/TurnOnMessages.command.ts";
import { ThreadFollowed } from "../src/Thread/FollowThread.command.ts";
import { RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
import { Thread } from "../src/Thread/Thread.aggregate.ts";
import { ThreadId } from "../src/Thread/Thread.id.ts";
import { AutomationListed } from "../src/Workspace/AutomationListed.event.ts";
import {
  a1,
  answerer,
  as,
  at,
  automation,
  c1,
  c2,
  comment,
  fact,
  followed,
  makeStory,
  published,
  thread,
  threadId,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

const instagram = SocialAccountId.make("social-account-instagram");
const facebook = SocialAccountId.make("social-account-facebook");
const tiktok = SocialAccountId.make("social-account-tiktok");
const threads = SocialAccountId.make("social-account-threads");
const linkedin = SocialAccountId.make("social-account-linkedin");
const youtube = SocialAccountId.make("social-account-youtube");
const xAcc = SocialAccountId.make("social-account-x");
const igAccount = SocialAccount.ref(instagram);
const a2 = AutomationId.make("automation-2");
const auto2 = Automation.ref(a2);
const liveThreadId = ThreadId.make("ig-live-thread-1");
const liveThread = Thread.ref(liveThreadId);
const liveComment = CommentId.make("ig-live-c-1");
const convId = ConversationId.make("ig-story-conv-1");
const conv = Conversation.ref(convId);
const convId2 = ConversationId.make("ig-story-conv-2");
const conv2 = Conversation.ref(convId2);

describe("Slice 4: Instagram story/live triggers & cross-platform public auto-reply", () => {
  it.effect(
    "validates Instagram-only triggers, story trigger DM requirement, reply-only DM refusal across TikTok/Threads/LinkedIn, and keeps X and YouTube rejected",
    () => {
      const { story } = makeStory();
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        ...followed("facebook", facebook),
        ...followed("tiktok", tiktok),
        ...followed("threads", threads),
        ...followed("linkedin", linkedin),
        ...followed("youtube", youtube),
        ...followed("x", xAcc),
        as(answerer),
        // Empty triggers -> emptyTriggers
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            dm: { message: "Hi!" },
            triggers: [],
          }),
        ),
        Story.rejected(InvalidAutomationAction.make({ problem: "emptyTriggers" })),
        // Instagram-only trigger refused on Facebook
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: facebook },
            keywords: ["guide"],
            dm: { message: "Hi!" },
            triggers: ["story_reply"],
          }),
        ),
        Story.rejected(InvalidAutomationAction.make({ problem: "triggerInstagramOnly" })),
        // Story-only trigger without DM -> storyTriggerRequiresDm
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            commentReply: { variations: ["Public only"] },
            triggers: ["story_reply"],
          }),
        ),
        Story.rejected(InvalidAutomationAction.make({ problem: "storyTriggerRequiresDm" })),
        // DM fields refused on TikTok, Threads, LinkedIn, YouTube
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: tiktok },
            keywords: ["link"],
            dm: { message: "DM on TikTok" },
          }),
        ),
        Story.rejected(DmNotSupported.make({ platform: "tiktok" })),
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: threads },
            keywords: ["link"],
            dm: { message: "DM on Threads" },
          }),
        ),
        Story.rejected(DmNotSupported.make({ platform: "threads" })),
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: linkedin },
            keywords: ["link"],
            dm: { message: "DM on LinkedIn" },
          }),
        ),
        Story.rejected(DmNotSupported.make({ platform: "linkedin" })),
        // YouTube and X remain disallowed for automated comment replies
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: youtube },
            keywords: ["link"],
            commentReply: { variations: ["Reply on YouTube"] },
          }),
        ),
        Story.rejected(AutomationNotPossible.make({ platform: "youtube" })),
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: xAcc },
            keywords: ["link"],
            commentReply: { variations: ["Reply on X"] },
          }),
        ),
        Story.rejected(AutomationNotPossible.make({ platform: "x" })),
      );
    },
  );

  it.effect(
    "isolates Instagram live_comment vs comment triggers and fires live_comment rules only on live threads",
    () => {
      const { story } = makeStory([
        fact(c1, "link", {
          threadId,
          socialAccountId: instagram,
          authorKey: "u-post",
          writtenAt: at("2026-11-30T12:15:00Z"),
        }),
        fact(liveComment, "link", {
          threadId: liveThreadId,
          socialAccountId: instagram,
          authorKey: "u-live",
          writtenAt: at("2026-11-30T12:16:00Z"),
        }),
      ]);
      const p1 = privateReplyIdOf(c1, 1);
      const pLive = privateReplyIdOf(liveComment, 1);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.given(
          liveThread,
          ThreadFollowed.make({
            workspaceId: ws,
            socialAccountId: instagram,
            postId: null,
            platformPostId: "ig-live-media-1",
            platform: "instagram",
            publishedAt: at(published),
            windowEndsAt: at("2026-12-30T12:00:00Z"),
            nextReadAt: at(published),
            isLive: true,
          }),
        ),
        Story.given(
          igAccount,
          ThreadAdded.make({ workspaceId: ws, platform: "instagram", threadId: liveThreadId }),
        ),
        Story.clock("2026-11-30T12:10:00Z"),
        // Rule a1 listens ONLY to regular post `comment`
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["link"],
            reply: "",
            startedBy: userId,
            dm: { message: "Post comment DM" },
            commentReply: null,
            publicReplyPolicy: "never",
            triggers: ["comment"],
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        // Rule a2 listens ONLY to `live_comment`
        Story.given(
          auto2,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["link"],
            reply: "",
            startedBy: userId,
            dm: { message: "Live comment DM" },
            commentReply: null,
            publicReplyPolicy: "never",
            triggers: ["live_comment"],
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a2 })),
        Story.clock("2026-11-30T12:20:00Z"),
        // Regular post comment fires ONLY a1
        Story.when(
          RecordRead.make({
            threadId,
            result: { _tag: "Read", complete: true, seen: [c1], refreshBy: null },
          }),
        ),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:30:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(
          comment,
          PrivateReplyWritten.make({
            replyId: p1,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Post comment DM",
            authorId: userId,
            automationId: a1,
          }),
        ),
        Story.then(
          automation,
          AutomationTriggered.make({
            commentId: c1,
            replyId: p1,
            dmReplyId: p1,
            authorKey: "u-post",
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        Story.call("p1-claim", Allowance.claim, { claimId: `reply:${p1}` }),
        Story.succeed("p1-claim", Allowance.claim, {}),
        Story.then(comment, PrivateReplyAttempted.make({ replyId: p1 })),
        Story.call("p1-dm", Gate.replyPrivately, { commentId: c1, replyId: p1 }),
        Story.succeed("p1-dm", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "ig-dm-post",
          permalink: null,
        }),
        Story.then(
          comment,
          PrivateReplySent.make({ replyId: p1, platformMessageId: "ig-dm-post" }),
        ),
        // Live video comment fires ONLY a2
        Story.when(
          RecordRead.make({
            threadId: liveThreadId,
            result: { _tag: "Read", complete: true, seen: [liveComment], refreshBy: null },
          }),
        ),
        Story.then(
          liveThread,
          ThreadRead.make({
            complete: true,
            received: [liveComment],
            nextReadAt: at("2026-11-30T12:30:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(
          Comment.ref(liveComment),
          PrivateReplyWritten.make({
            replyId: pLive,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId: liveThreadId,
            text: "Live comment DM",
            authorId: userId,
            automationId: a2,
          }),
        ),
        Story.then(
          auto2,
          AutomationTriggered.make({
            commentId: liveComment,
            replyId: pLive,
            dmReplyId: pLive,
            authorKey: "u-live",
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 2 })),
        Story.call("pl-claim", Allowance.claim, { claimId: `reply:${pLive}` }),
        Story.succeed("pl-claim", Allowance.claim, {}),
        Story.then(Comment.ref(liveComment), PrivateReplyAttempted.make({ replyId: pLive })),
        Story.call("pl-dm", Gate.replyPrivately, { commentId: liveComment, replyId: pLive }),
        Story.succeed("pl-dm", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "ig-dm-live",
          permalink: null,
        }),
        Story.then(
          Comment.ref(liveComment),
          PrivateReplySent.make({ replyId: pLive, platformMessageId: "ig-dm-live" }),
        ),
      );
    },
  );

  it.effect(
    "fires Instagram story_reply and story_mention automations via MatchIndex trigger hints and delivers once via MessageDelivery",
    () => {
      const { story, memory } = makeStory();
      memory.conversations.conversations.set(convId, {
        conversationId: convId,
        workspaceId: ws,
        socialAccountId: instagram,
        platform: "instagram",
        platformConversationId: "ig-conv-story",
        participants: [{ platformId: "ig-u-9", handle: "@maya", displayName: "Maya" }],
        request: false,
        revision: "r1",
        lastMessageAt: at("2026-11-30T12:15:00Z"),
        lastFromOthersAt: at("2026-11-30T12:15:00Z"),
        unlistedAt: null,
      });
      memory.conversations.messages.set(`${convId}\u0000mid-story-reply`, {
        conversationId: convId,
        platformMessageId: "mid-story-reply",
        fromSocialAccount: false,
        senderId: "ig-u-9",
        text: "send guide",
        sentAt: at("2026-11-30T12:15:00Z"),
        files: 0,
      });
      memory.conversations.conversations.set(convId2, {
        conversationId: convId2,
        workspaceId: ws,
        socialAccountId: instagram,
        platform: "instagram",
        platformConversationId: "ig-conv-mention",
        participants: [{ platformId: "ig-u-10", handle: "@leo", displayName: "Leo" }],
        request: false,
        revision: "r2",
        lastMessageAt: at("2026-11-30T12:17:00Z"),
        lastFromOthersAt: at("2026-11-30T12:17:00Z"),
        unlistedAt: null,
      });
      memory.conversations.messages.set(`${convId2}\u0000mid-story-mention`, {
        conversationId: convId2,
        platformMessageId: "mid-story-mention",
        fromSocialAccount: false,
        senderId: "ig-u-10",
        text: "",
        sentAt: at("2026-11-30T12:17:00Z"),
        files: 1,
      });
      // Seed trigger hints as PlatformEvents/Sweeps would record them (zero PII).
      memory.messageTriggers.set(`${instagram}\u0000mid-story-reply`, "story_reply");
      memory.messageTriggers.set(`${instagram}\u0000mid-story-mention`, "story_mention");
      const m1 = messageIdOf(convId, 1);
      const m2 = messageIdOf(convId2, 1);

      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock("2026-11-30T12:08:00Z"),
        Story.given(
          igAccount,
          MessagesTurnedOn.make({ workspaceId: ws, platform: "instagram", by: userId }),
        ),
        Story.clock("2026-11-30T12:10:00Z"),
        // Rule a1: story_reply keyword rule
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            reply: "",
            startedBy: userId,
            dm: { message: "Thanks for replying to our story!" },
            commentReply: null,
            publicReplyPolicy: "never",
            triggers: ["story_reply"],
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        // Rule a2: story_mention catch-all rule (empty keywords)
        Story.given(
          auto2,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: [],
            reply: "",
            startedBy: userId,
            dm: { message: "Thanks for the shoutout!" },
            commentReply: null,
            publicReplyPolicy: "never",
            triggers: ["story_mention"],
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a2 })),
        Story.clock("2026-11-30T12:16:00Z"),
        Story.when(
          RecordMessagesRead.make({
            socialAccountId: instagram,
            result: {
              _tag: "Read",
              received: [convId],
              lastMessageAt: at("2026-11-30T12:15:00Z"),
            },
          }),
        ),
        // First message (mid-story-reply) triggers a1; second is blocked while m1 is pending
        Story.then(
          igAccount,
          MessagesRead.make({
            received: [convId],
            lastMessageAt: at("2026-11-30T12:15:00Z"),
            nextReadAt: at("2026-11-30T12:36:00Z"),
          }),
          SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 }),
          ConversationListed.make({ conversationId: convId }),
        ),
        Story.then(
          conv,
          MessageWritten.make({
            messageId: m1,
            workspaceId: ws,
            socialAccountId: instagram,
            text: "Thanks for replying to our story!",
            authorId: userId,
            automated: true,
          }),
        ),
        Story.then(
          automation,
          AutomationDmTriggered.make({
            dmKey: `${convId}/mid-story-reply`,
            conversationId: convId,
            messageId: m1,
            authorKey: `dm:${convId}`,
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.call("m1-claim", Allowance.claim, { claimId: `message:${m1}` }),
        Story.succeed("m1-claim", Allowance.claim, {}),
        Story.then(conv, MessageAttempted.make({ messageId: m1 })),
        Story.call("m1-send", Gate.sendMessage, { conversationId: convId, messageId: m1 }),
        Story.succeed("m1-send", Gate.sendMessage, {
          _tag: "Sent",
          platformReplyId: "ig-out-sr",
          permalink: null,
        }),
        Story.then(conv, MessageSent.make({ messageId: m1, platformMessageId: "ig-out-sr" })),
        // Next sweep delivers story_mention on convId2 -> triggers a2 (catch-all empty keywords) once!
        Story.clock("2026-11-30T12:18:00Z"),
        Story.when(
          RecordMessagesRead.make({
            socialAccountId: instagram,
            result: {
              _tag: "Read",
              received: [convId2],
              lastMessageAt: at("2026-11-30T12:17:00Z"),
            },
          }),
        ),
        Story.then(
          igAccount,
          MessagesRead.make({
            received: [convId2],
            lastMessageAt: at("2026-11-30T12:17:00Z"),
            nextReadAt: at("2026-11-30T12:38:00Z"),
          }),
          SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 2 }),
          ConversationListed.make({ conversationId: convId2 }),
        ),
        Story.then(
          conv2,
          MessageWritten.make({
            messageId: m2,
            workspaceId: ws,
            socialAccountId: instagram,
            text: "Thanks for the shoutout!",
            authorId: userId,
            automated: true,
          }),
        ),
        Story.then(
          auto2,
          AutomationDmTriggered.make({
            dmKey: `${convId2}/mid-story-mention`,
            conversationId: convId2,
            messageId: m2,
            authorKey: `dm:${convId2}`,
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.call("m2-claim", Allowance.claim, { claimId: `message:${m2}` }),
        Story.succeed("m2-claim", Allowance.claim, {}),
        Story.then(conv2, MessageAttempted.make({ messageId: m2 })),
        Story.call("m2-send", Gate.sendMessage, { conversationId: convId2, messageId: m2 }),
        Story.succeed("m2-send", Gate.sendMessage, {
          _tag: "Sent",
          platformReplyId: "ig-out-sm",
          permalink: null,
        }),
        Story.then(conv2, MessageSent.make({ messageId: m2, platformMessageId: "ig-out-sm" })),
      );
    },
  );

  it.effect(
    "runs public-reply-only comment automations end-to-end on TikTok, Threads, and LinkedIn via Delivery",
    () =>
      Effect.forEach(
        [
          ["tiktok", tiktok],
          ["threads", threads],
          ["linkedin", linkedin],
        ] as const,
        ([platform, account]) => {
          const { story } = makeStory([
            fact(c2, "link please!", {
              threadId,
              socialAccountId: account,
              authorKey: "u-tt-1",
              writtenAt: at("2026-11-30T12:15:00Z"),
            }),
          ]);
          const r1 = replyIdOf(c2, 1);
          return story(
            Story.clock(published),
            ...followed(platform, account),
            Story.clock("2026-11-30T12:10:00Z"),
            as(answerer),
            Story.when(
              StartAutomation.make({
                automationId: a1,
                workspaceId: ws,
                scope: { _tag: "SocialAccount", socialAccountId: account },
                keywords: ["link"],
                commentReply: { variations: ["Check our bio link!"] },
              }),
            ),
            Story.then(
              automation,
              AutomationStarted.make({
                workspaceId: ws,
                scope: { _tag: "SocialAccount", socialAccountId: account },
                keywords: ["link"],
                reply: "Check our bio link!",
                startedBy: userId,
                dm: null,
                commentReply: { variations: ["Check our bio link!"] },
                publicReplyPolicy: "always",
                matchMode: "word",
                repeatPolicy: { _tag: "Once" },
                platform,
              }),
            ),
            Story.then(workspace, AutomationListed.make({ automationId: a1 })),
            Story.then(SocialAccount.ref(account), AutomationAttached.make({ automationId: a1 })),
            Story.clock("2026-11-30T12:20:00Z"),
            Story.when(
              RecordRead.make({
                threadId,
                result: { _tag: "Read", complete: true, seen: [c2], refreshBy: null },
              }),
            ),
            Story.then(
              thread,
              ThreadRead.make({
                complete: true,
                received: [c2],
                nextReadAt: at("2026-11-30T12:30:00Z"),
                refreshBy: null,
              }),
            ),
            Story.then(
              Comment.ref(c2),
              ReplyWritten.make({
                replyId: r1,
                workspaceId: ws,
                socialAccountId: account,
                threadId,
                text: "Check our bio link!",
                authorId: userId,
                automationId: a1,
              }),
            ),
            Story.then(
              automation,
              AutomationTriggered.make({
                commentId: c2,
                replyId: r1,
                authorKey: "u-tt-1",
                day: "2026-11-30",
                repliesToday: 1,
              }),
            ),
            Story.then(
              SocialAccount.ref(account),
              SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 }),
            ),
            Story.call("tt-claim", Allowance.claim, { claimId: `reply:${r1}` }),
            Story.succeed("tt-claim", Allowance.claim, {}),
            Story.then(Comment.ref(c2), ReplyAttempted.make({ replyId: r1 })),
            Story.call("tt-reply", Gate.reply, { commentId: c2, replyId: r1 }),
            Story.succeed("tt-reply", Gate.reply, {
              _tag: "Sent",
              platformReplyId: "tt-r-1",
              permalink: null,
            }),
            Story.then(
              Comment.ref(c2),
              ReplySent.make({ replyId: r1, platformReplyId: "tt-r-1", permalink: null }),
            ),
          );
        },
        { concurrency: 1, discard: true },
      ),
  );
});
