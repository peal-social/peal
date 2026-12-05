import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AutomationSkipped, AutomationTriggered } from "../src/Automation/AnswerComment.command.ts";
import { AutomationDmTriggered } from "../src/Automation/AnswerDirectMessage.command.ts";
import { Automation } from "../src/Automation/Automation.aggregate.ts";
import { AutomationId } from "../src/Automation/Automation.id.ts";
import { DmNotSupported } from "../src/Automation/DmNotSupported.rejection.ts";
import { InvalidAutomationAction } from "../src/Automation/InvalidAutomationAction.rejection.ts";
import { Matches } from "../src/Automation/Matches.query.ts";
import { AutomationPaused, PauseAutomation } from "../src/Automation/PauseAutomation.command.ts";
import { AutomationStarted, StartAutomation } from "../src/Automation/StartAutomation.command.ts";
import { Allowance } from "../src/Comment/Allowance.external.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { CommentId } from "../src/Comment/Comment.id.ts";
import { CommentReacted } from "../src/Comment/EndCommentReaction.command.ts";
import { CommentModerated } from "../src/Comment/EndModeration.command.ts";
import { PrivateReplySent } from "../src/Comment/EndPrivateReply.command.ts";
import { ModerationRequested } from "../src/Comment/ModerateComment.command.ts";
import { CommentReactionRequested } from "../src/Comment/ReactToComment.command.ts";
import { privateReplyIdOf } from "../src/Comment/Reply.id.ts";
import { PrivateReplyWritten } from "../src/Comment/ReplyPrivately.command.ts";
import { PrivateReplyAttempted } from "../src/Comment/StartPrivateReply.command.ts";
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
  c3,
  comment,
  fact,
  followed,
  makeStory,
  mastodon,
  published,
  reader,
  thread,
  threadId,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

const instagram = SocialAccountId.make("social-account-instagram");
const facebook = SocialAccountId.make("social-account-facebook");
const igAccount = SocialAccount.ref(instagram);
const igExtThreadId = ThreadId.make("ext-ig-thread-1");
const igExtThread = Thread.ref(igExtThreadId);
const igOtherThreadId = ThreadId.make("ext-ig-thread-2");
const igOtherThread = Thread.ref(igOtherThreadId);
const convId = ConversationId.make("conv-ig-1");
const conv = Conversation.ref(convId);
const a2 = AutomationId.make("automation-2");
const auto2 = Automation.ref(a2);
const cOther = CommentId.make("comment-other");

const followedExternal = (tId: ThreadId, platformPostId: string) => [
  Story.given(
    Thread.ref(tId),
    ThreadFollowed.make({
      workspaceId: ws,
      socialAccountId: instagram,
      postId: null,
      platformPostId,
      platform: "instagram",
      publishedAt: at(published),
      windowEndsAt: at("2026-12-30T12:00:00Z"),
      nextReadAt: at(published),
    }),
  ),
  Story.given(
    igAccount,
    ThreadAdded.make({ workspaceId: ws, platform: "instagram", threadId: tId }),
  ),
];

describe("Slice 3: rich DM payloads, follower gate, side-effects, external scope, precedence & alsoMatchInDms", () => {
  it.effect(
    "validates rich DM payloads, follower gate platform restriction, side-effects, and alsoMatchInDms",
    () => {
      const { story } = makeStory();
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        ...followed("facebook", facebook),
        ...followed("mastodon", mastodon),
        as(answerer),
        // 1. buttons + cards mutually exclusive -> InvalidAutomationAction
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            dm: {
              message: "Pick one",
              buttons: [{ type: "url", title: "Open", url: "https://example.com" }],
              cards: [{ title: "Card 1" }],
            },
          }),
        ),
        Story.rejected(
          InvalidAutomationAction.make({ problem: "buttonsAndCardsMutuallyExclusive" }),
        ),
        // 2. invalid button URL -> InvalidAutomationAction
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            dm: {
              message: "Open",
              buttons: [{ type: "url", title: "Open", url: "javascript:alert(1)" }],
            },
          }),
        ),
        Story.rejected(InvalidAutomationAction.make({ problem: "invalidButton" })),
        // 3. follower gate refused on Facebook (Instagram only)
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: facebook },
            keywords: ["guide"],
            dm: { message: "Hi!" },
            audience: "followers_only",
          }),
        ),
        Story.rejected(InvalidAutomationAction.make({ problem: "followerGateInstagramOnly" })),
        // 4. like side-effect refused on Mastodon
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: mastodon },
            keywords: ["guide"],
            commentReply: { variations: ["Hi!"] },
            actions: ["like"],
          }),
        ),
        Story.rejected(InvalidAutomationAction.make({ problem: "sideEffectNotSupported" })),
        // 5. alsoMatchInDms refused on Mastodon (DmNotSupported) and without dm on Instagram
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: mastodon },
            keywords: ["guide"],
            commentReply: { variations: ["Hi!"] },
            alsoMatchInDms: true,
          }),
        ),
        Story.rejected(DmNotSupported.make({ platform: "mastodon" })),
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            commentReply: { variations: ["Hi!"] },
            alsoMatchInDms: true,
          }),
        ),
        Story.rejected(InvalidAutomationAction.make({ problem: "alsoMatchInDmsRequiresDm" })),
      );
    },
  );

  it.effect(
    "enforces Instagram follower gate (logging gated for non-followers) and executes rich DM + like & hide side-effects for followers",
    () => {
      const { story } = makeStory([
        fact(c1, "send me the guide please", {
          socialAccountId: instagram,
          authorKey: "author-non-follower",
          writtenAt: at("2026-11-30T12:15:00Z"),
        }),
        fact(c2, "guide please!", {
          socialAccountId: instagram,
          authorKey: "author-follower",
          writtenAt: at("2026-11-30T12:16:00Z"),
        }),
      ]);
      const dmButtons = [
        { type: "url" as const, title: "Get Guide", url: "https://example.com/guide" },
        { type: "postback" as const, title: "More info", payload: "MORE_INFO" },
      ];
      const dmQuickReplies = [{ title: "Yes please", payload: "YES" }];
      const p2 = privateReplyIdOf(c2, 1);

      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock("2026-11-30T12:10:00Z"),
        as(answerer),
        Story.when(
          StartAutomation.make({
            automationId: a1,
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            dm: {
              message: "Here is your link!",
              buttons: dmButtons,
              quickReplies: dmQuickReplies,
            },
            audience: "followers_only",
            actions: ["like", "hide"],
          }),
        ),
        Story.then(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            reply: "",
            startedBy: userId,
            dm: {
              message: "Here is your link!",
              buttons: dmButtons,
              quickReplies: dmQuickReplies,
            },
            commentReply: null,
            publicReplyPolicy: "never",
            matchMode: "word",
            repeatPolicy: { _tag: "Once" },
            audience: "followers_only",
            actions: ["like", "hide"],
            platform: "instagram",
          }),
        ),
        Story.then(workspace, AutomationListed.make({ automationId: a1 })),
        Story.then(igAccount, AutomationAttached.make({ automationId: a1 })),
        Story.clock("2026-11-30T12:20:00Z"),
        Story.when(
          RecordRead.make({
            threadId,
            result: { _tag: "Read", complete: true, seen: [c1, c2], refreshBy: null },
          }),
        ),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1, c2],
            nextReadAt: at("2026-11-30T12:30:00Z"),
            refreshBy: null,
          }),
        ),
        // Triggering calls Gate.checkFollower for c1 (NotFollowing) and c2 (Following).
        Story.call("check-c1", Gate.checkFollower, {
          socialAccountId: instagram,
          commentId: c1,
        }),
        Story.succeed("check-c1", Gate.checkFollower, { _tag: "NotFollowing" }),
        Story.call("check-c2", Gate.checkFollower, {
          socialAccountId: instagram,
          commentId: c2,
        }),
        Story.succeed("check-c2", Gate.checkFollower, { _tag: "Following" }),
        // c1 -> AutomationSkipped(notFollower); c2 -> PrivateReplyWritten + like + hide!
        Story.then(
          automation,
          AutomationSkipped.make({ commentId: c1, reason: "notFollower" }),
          AutomationTriggered.make({
            commentId: c2,
            replyId: p2,
            dmReplyId: p2,
            authorKey: "author-follower",
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(
          Comment.ref(c2),
          PrivateReplyWritten.make({
            replyId: p2,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Here is your link!",
            authorId: userId,
            automationId: a1,
            dmPayload: { buttons: dmButtons, quickReplies: dmQuickReplies },
          }),
          CommentReactionRequested.make({
            action: "like",
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
          }),
          ModerationRequested.make({
            action: "hide",
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        // Settle side-effects and private DM delivery.
        Story.call("c2-claim", Allowance.claim, { claimId: `reply:${p2}` }),
        Story.call("c2-like", Gate.reactComment, {
          socialAccountId: instagram,
          commentId: c2,
          action: "like",
        }),
        Story.call("c2-hide", Gate.moderate, {
          socialAccountId: instagram,
          commentId: c2,
          action: "hide",
        }),
        Story.succeed("c2-claim", Allowance.claim, {}),
        Story.succeed("c2-like", Gate.reactComment, {}),
        Story.succeed("c2-hide", Gate.moderate, {}),
        Story.then(
          Comment.ref(c2),
          PrivateReplyAttempted.make({ replyId: p2 }),
          CommentReacted.make({ action: "like" }),
          CommentModerated.make({ action: "hide" }),
        ),
        Story.call("c2-dm", Gate.replyPrivately, { commentId: c2, replyId: p2 }),
        Story.succeed("c2-dm", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "ig-dm-1",
          permalink: null,
        }),
        Story.then(
          Comment.ref(c2),
          PrivateReplySent.make({ replyId: p2, platformMessageId: "ig-dm-1" }),
        ),
        as(reader),
        Story.query(Matches, { automationId: a1, status: "gated" }, (rows) => {
          assert.strictEqual(rows.length, 1);
          assert.strictEqual(rows[0]?.commentId, c1);
          assert.strictEqual(rows[0]?.status, "gated");
          assert.strictEqual(rows[0]?.failureCode, "notFollower");
        }),
        Story.query(Matches, { automationId: a1, status: "sent" }, (rows) => {
          assert.strictEqual(rows.length, 1);
          assert.strictEqual(rows[0]?.commentId, c2);
          assert.strictEqual(rows[0]?.status, "sent");
        }),
      );
    },
  );

  it.effect(
    "supports external platformPostId scoping with per-post precedence over account-wide rules (and resumes account-wide when paused)",
    () => {
      const { story } = makeStory([
        fact(c1, "guide", {
          threadId: igExtThreadId,
          socialAccountId: instagram,
          authorKey: "u-1",
          writtenAt: at("2026-11-30T12:15:00Z"),
        }),
        fact(cOther, "guide", {
          threadId: igOtherThreadId,
          socialAccountId: instagram,
          authorKey: "u-2",
          writtenAt: at("2026-11-30T12:16:00Z"),
        }),
        fact(c3, "guide", {
          threadId: igExtThreadId,
          socialAccountId: instagram,
          authorKey: "u-3",
          writtenAt: at("2026-11-30T12:35:00Z"),
        }),
      ]);
      const p1 = privateReplyIdOf(c1, 1);
      const pOther = privateReplyIdOf(cOther, 1);
      const p3 = privateReplyIdOf(c3, 1);

      return story(
        Story.clock(published),
        ...followedExternal(igExtThreadId, "ig-media-ext-1"),
        ...followedExternal(igOtherThreadId, "ig-media-ext-2"),
        Story.clock("2026-11-30T12:10:00Z"),
        as(answerer),
        // Account-wide rule a1
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            reply: "",
            startedBy: userId,
            dm: { message: "Account-wide DM" },
            commentReply: null,
            publicReplyPolicy: "never",
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        // Per-post external rule a2 on ig-media-ext-1
        Story.given(
          auto2,
          AutomationStarted.make({
            workspaceId: ws,
            scope: {
              _tag: "PlatformPost",
              socialAccountId: instagram,
              platformPostId: "ig-media-ext-1",
            },
            keywords: ["guide"],
            reply: "",
            startedBy: userId,
            dm: { message: "Post-specific DM" },
            commentReply: null,
            publicReplyPolicy: "never",
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a2 })),
        Story.clock("2026-11-30T12:20:00Z"),
        // On ig-media-ext-1, ONLY per-post rule a2 fires (account-wide a1 yields).
        Story.when(
          RecordRead.make({
            threadId: igExtThreadId,
            result: { _tag: "Read", complete: true, seen: [c1], refreshBy: null },
          }),
        ),
        Story.then(
          igExtThread,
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
            threadId: igExtThreadId,
            text: "Post-specific DM",
            authorId: userId,
            automationId: a2,
          }),
        ),
        Story.then(
          auto2,
          AutomationTriggered.make({
            commentId: c1,
            replyId: p1,
            dmReplyId: p1,
            authorKey: "u-1",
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
          platformReplyId: "ig-dm-p1",
          permalink: null,
        }),
        Story.then(comment, PrivateReplySent.make({ replyId: p1, platformMessageId: "ig-dm-p1" })),
        // On ig-media-ext-2 (no per-post rule), account-wide a1 fires!
        Story.when(
          RecordRead.make({
            threadId: igOtherThreadId,
            result: { _tag: "Read", complete: true, seen: [cOther], refreshBy: null },
          }),
        ),
        Story.then(
          igOtherThread,
          ThreadRead.make({
            complete: true,
            received: [cOther],
            nextReadAt: at("2026-11-30T12:30:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(
          Comment.ref(cOther),
          PrivateReplyWritten.make({
            replyId: pOther,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId: igOtherThreadId,
            text: "Account-wide DM",
            authorId: userId,
            automationId: a1,
          }),
        ),
        Story.then(
          automation,
          AutomationTriggered.make({
            commentId: cOther,
            replyId: pOther,
            dmReplyId: pOther,
            authorKey: "u-2",
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 2 })),
        Story.call("po-claim", Allowance.claim, { claimId: `reply:${pOther}` }),
        Story.succeed("po-claim", Allowance.claim, {}),
        Story.then(Comment.ref(cOther), PrivateReplyAttempted.make({ replyId: pOther })),
        Story.call("po-dm", Gate.replyPrivately, { commentId: cOther, replyId: pOther }),
        Story.succeed("po-dm", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "ig-dm-po",
          permalink: null,
        }),
        Story.then(
          Comment.ref(cOther),
          PrivateReplySent.make({ replyId: pOther, platformMessageId: "ig-dm-po" }),
        ),
        // Pause per-post rule a2 -> account-wide a1 resumes on ig-media-ext-1!
        Story.clock("2026-11-30T12:30:00Z"),
        Story.when(PauseAutomation.make({ automationId: a2 })),
        Story.then(auto2, AutomationPaused.make()),
        Story.clock("2026-11-30T12:40:00Z"),
        Story.when(
          RecordRead.make({
            threadId: igExtThreadId,
            result: { _tag: "Read", complete: true, seen: [c1, c3], refreshBy: null },
          }),
        ),
        Story.then(
          igExtThread,
          ThreadRead.make({
            complete: true,
            received: [c3],
            nextReadAt: at("2026-11-30T12:50:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(
          Comment.ref(c3),
          PrivateReplyWritten.make({
            replyId: p3,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId: igExtThreadId,
            text: "Account-wide DM",
            authorId: userId,
            automationId: a1,
          }),
        ),
        Story.then(
          automation,
          AutomationTriggered.make({
            commentId: c3,
            replyId: p3,
            dmReplyId: p3,
            authorKey: "u-3",
            day: "2026-11-30",
            repliesToday: 2,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 3 })),
        Story.call("p3-claim", Allowance.claim, { claimId: `reply:${p3}` }),
        Story.succeed("p3-claim", Allowance.claim, {}),
        Story.then(Comment.ref(c3), PrivateReplyAttempted.make({ replyId: p3 })),
        Story.call("p3-dm", Gate.replyPrivately, { commentId: c3, replyId: p3 }),
        Story.succeed("p3-dm", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "ig-dm-p3",
          permalink: null,
        }),
        Story.then(
          Comment.ref(c3),
          PrivateReplySent.make({ replyId: p3, platformMessageId: "ig-dm-p3" }),
        ),
      );
    },
  );

  it.effect(
    "matches incoming DMs when alsoMatchInDms is enabled, routes through MessageDelivery with rich payload, and stays idempotent",
    () => {
      const { story, memory } = makeStory();
      memory.conversations.conversations.set(convId, {
        conversationId: convId,
        workspaceId: ws,
        socialAccountId: instagram,
        platform: "instagram",
        platformConversationId: "ig-conv-1",
        participants: [{ platformId: "ig-user-1", handle: "@noah", displayName: "Noah Reed" }],
        request: false,
        revision: "rev-1",
        lastMessageAt: at("2026-11-30T12:15:00Z"),
        lastFromOthersAt: at("2026-11-30T12:15:00Z"),
        unlistedAt: null,
      });
      memory.conversations.messages.set(`${convId}\u0000msg-before`, {
        conversationId: convId,
        platformMessageId: "msg-before",
        fromSocialAccount: false,
        senderId: "ig-user-1",
        text: "guide",
        sentAt: at("2026-11-30T12:05:00Z"),
        files: 0,
      });
      memory.conversations.messages.set(`${convId}\u0000msg-after`, {
        conversationId: convId,
        platformMessageId: "msg-after",
        fromSocialAccount: false,
        senderId: "ig-user-1",
        text: "can I get the guide?",
        sentAt: at("2026-11-30T12:15:00Z"),
        files: 0,
      });
      const cards = [
        {
          title: "Hey {{first_name}}!",
          subtitle: "Your guide",
          defaultUrl: "https://example.com/guide",
        },
      ];
      const m1 = messageIdOf(convId, 1);

      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock("2026-11-30T12:08:00Z"),
        Story.given(
          igAccount,
          MessagesTurnedOn.make({
            workspaceId: ws,
            platform: "instagram",
            by: userId,
          }),
        ),
        as([...answerer, "messages:read", "messages:send"]),
        Story.clock("2026-11-30T12:10:00Z"),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            reply: "",
            startedBy: userId,
            dm: { message: "Here is the guide!", cards },
            commentReply: null,
            publicReplyPolicy: "never",
            alsoMatchInDms: true,
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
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
            text: "Here is the guide!",
            authorId: userId,
            automated: true,
            dmPayload: { cards },
          }),
        ),
        Story.then(
          automation,
          AutomationDmTriggered.make({
            dmKey: `${convId}/msg-after`,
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
          platformReplyId: "ig-dm-out-1",
          permalink: null,
        }),
        Story.then(conv, MessageSent.make({ messageId: m1, platformMessageId: "ig-dm-out-1" })),
        // Duplicate sweep delivery must never trigger a second DM!
        Story.clock("2026-11-30T12:18:00Z"),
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
        Story.then(
          igAccount,
          MessagesRead.make({
            received: [convId],
            lastMessageAt: at("2026-11-30T12:15:00Z"),
            nextReadAt: at("2026-11-30T12:38:00Z"),
          }),
        ),
      );
    },
  );
});
