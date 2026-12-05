import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AutomationSkipped, AutomationTriggered } from "../src/Automation/AnswerComment.command.ts";
import { ChangeAutomation } from "../src/Automation/ChangeAutomation.command.ts";
import { DmNotSupported } from "../src/Automation/DmNotSupported.rejection.ts";
import { InvalidAutomationAction } from "../src/Automation/InvalidAutomationAction.rejection.ts";
import { AutomationPaused, PauseAutomation } from "../src/Automation/PauseAutomation.command.ts";
import { AutomationResumed, ResumeAutomation } from "../src/Automation/ResumeAutomation.command.ts";
import { AutomationStarted, StartAutomation } from "../src/Automation/StartAutomation.command.ts";
import { pickVariation } from "../src/Automation/Template.ts";
import { Allowance } from "../src/Comment/Allowance.external.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { CommentId } from "../src/Comment/Comment.id.ts";
import { PrivateReplySent } from "../src/Comment/EndPrivateReply.command.ts";
import { ReplySent } from "../src/Comment/EndReply.command.ts";
import { PrivateReplyFailed } from "../src/Comment/PrivateReplyFailed.event.ts";
import { privateReplyIdOf, replyIdOf } from "../src/Comment/Reply.id.ts";
import { PrivateReplyWritten } from "../src/Comment/ReplyPrivately.command.ts";
import { ReplyWritten } from "../src/Comment/ReplyWritten.event.ts";
import { PrivateReplyAttempted } from "../src/Comment/StartPrivateReply.command.ts";
import { ReplyAttempted } from "../src/Comment/StartReply.command.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { AutomationAttached } from "../src/SocialAccount/AutomationAttached.event.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { SocialAccountReplied } from "../src/SocialAccount/SocialAccountReplied.event.ts";
import { RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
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
  postId,
  published,
  socialAccount,
  thread,
  threadId,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

const instagram = SocialAccountId.make("social-account-instagram");
const facebook = SocialAccountId.make("social-account-facebook");
const igAccount = SocialAccount.ref(instagram);
const fbAccount = SocialAccount.ref(facebook);
const started = "2026-11-30T12:01:00Z";
const p1 = privateReplyIdOf(c1, 1);
const r1 = replyIdOf(c1, 1);

const readAt = (iso: string, seen: ReadonlyArray<CommentId>) =>
  [
    Story.clock(iso),
    Story.when(
      RecordRead.make({
        threadId,
        result: { _tag: "Read", complete: true, seen, refreshBy: null },
      }),
    ),
  ] as const;

const finishDmDelivery = (
  commentId: CommentId,
  replyId: typeof p1,
  platformMessageId: string,
  tag?: string,
) =>
  tag === undefined
    ? ([
        Story.call(Allowance.claim, { claimId: `reply:${replyId}` }),
        Story.succeed(Allowance.claim, {}),
        Story.then(Comment.ref(commentId), PrivateReplyAttempted.make({ replyId })),
        Story.call(Gate.replyPrivately, { replyId }),
        Story.succeed(Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: platformMessageId,
          permalink: null,
        }),
        Story.then(Comment.ref(commentId), PrivateReplySent.make({ replyId, platformMessageId })),
      ] as const)
    : ([
        Story.call(`${tag}-claim`, Allowance.claim, { claimId: `reply:${replyId}` }),
        Story.succeed(`${tag}-claim`, Allowance.claim, {}),
        Story.then(Comment.ref(commentId), PrivateReplyAttempted.make({ replyId })),
        Story.call(`${tag}-send`, Gate.replyPrivately, { replyId }),
        Story.succeed(`${tag}-send`, Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: platformMessageId,
          permalink: null,
        }),
        Story.then(Comment.ref(commentId), PrivateReplySent.make({ replyId, platformMessageId })),
      ] as const);

describe("comments-to-DM validation and platform compliance", () => {
  it.effect("refuses DM fields on reply-only platforms at creation and update", () =>
    makeStory().story(
      Story.clock(published),
      ...followed("mastodon", mastodon),
      Story.clock(started),
      as(answerer),
      Story.when(
        StartAutomation.make({
          automationId: a1,
          workspaceId: ws,
          scope: { _tag: "SocialAccount", socialAccountId: mastodon },
          keywords: ["guide"],
          dm: { message: "Check your DMs!" },
        }),
      ),
      Story.rejected(DmNotSupported.make({ platform: "mastodon" })),
      Story.when(
        StartAutomation.make({
          automationId: a1,
          workspaceId: ws,
          scope: { _tag: "SocialAccount", socialAccountId: mastodon },
          keywords: ["guide"],
          commentReply: { variations: ["Link in bio!"] },
        }),
      ),
      Story.then(
        automation,
        AutomationStarted.make({
          workspaceId: ws,
          scope: { _tag: "SocialAccount", socialAccountId: mastodon },
          keywords: ["guide"],
          reply: "Link in bio!",
          startedBy: userId,
          dm: null,
          commentReply: { variations: ["Link in bio!"] },
          publicReplyPolicy: "always",
          matchMode: "word",
          repeatPolicy: { _tag: "Once" },
          platform: "mastodon",
        }),
      ),
      Story.then(workspace, AutomationListed.make({ automationId: a1 })),
      Story.then(socialAccount, AutomationAttached.make({ automationId: a1 })),
      Story.when(
        ChangeAutomation.make({
          automationId: a1,
          dm: { message: "Try DM" },
        }),
      ),
      Story.rejected(DmNotSupported.make({ platform: "mastodon" })),
    ),
  );

  it.effect("refuses inconsistent publicReplyPolicy and variation combinations", () =>
    makeStory().story(
      Story.clock(published),
      ...followed("instagram", instagram),
      Story.clock(started),
      as(answerer),
      Story.when(
        StartAutomation.make({
          automationId: a1,
          workspaceId: ws,
          scope: { _tag: "SocialAccount", socialAccountId: instagram },
          keywords: ["guide"],
          dm: { message: "Check your DMs!" },
          publicReplyPolicy: "after_dm",
        }),
      ),
      Story.rejected(InvalidAutomationAction.make({ problem: "afterDmRequiresDmAndReply" })),
      Story.when(
        StartAutomation.make({
          automationId: a1,
          workspaceId: ws,
          scope: { _tag: "SocialAccount", socialAccountId: instagram },
          keywords: ["guide"],
          commentReply: { variations: ["Sent!"] },
          publicReplyPolicy: "never",
        }),
      ),
      Story.rejected(InvalidAutomationAction.make({ problem: "neverPolicyRequiresDm" })),
      Story.when(
        StartAutomation.make({
          automationId: a1,
          workspaceId: ws,
          scope: { _tag: "SocialAccount", socialAccountId: instagram },
          keywords: ["guide"],
          commentReply: { variations: Array.from({ length: 21 }, (_, i) => `Reply ${i}`) },
        }),
      ),
      Story.rejected(InvalidAutomationAction.make({ problem: "tooManyVariations" })),
    ),
  );
});

describe("automated DM delivery, after_dm ordering, and always policy", () => {
  it.effect(
    "DM-only rule on Instagram routes through PrivateDelivery, meters 1 outbound message, and keeps templates free of PII",
    () => {
      const { story } = makeStory([
        fact(c1, "Send me the GUIDE!", {
          socialAccountId: instagram,
          author: { platformId: "ig-42", handle: "@elena", displayName: "Elena Vance" },
        }),
      ]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "SocialAccount", socialAccountId: instagram },
            keywords: ["guide"],
            reply: "",
            startedBy: userId,
            dm: { message: "Hey {{first_name}}, here is the guide!" },
            commentReply: null,
            publicReplyPolicy: "never",
            matchMode: "word",
            repeatPolicy: { _tag: "Once" },
            platform: "instagram",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        ...readAt("2026-11-30T12:10:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:20:00Z"),
            refreshBy: null,
          }),
        ),
        // Event stores template only — never raw commenter PII ("Elena").
        Story.then(
          comment,
          PrivateReplyWritten.make({
            replyId: p1,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Hey {{first_name}}, here is the guide!",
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
            authorKey: `key-of-${c1}`,
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        ...finishDmDelivery(c1, p1, "mid-dm-1"),
      );
    },
  );

  it.effect(
    "after_dm ordering: public reply is written and sent ONLY after the automated DM succeeds",
    () => {
      const variations = ["Sent you a DM {{first_name}}!", "Check your inbox!"];
      const chosenReply = pickVariation(variations, c1);
      const { story } = makeStory([fact(c1, "link please", { socialAccountId: instagram })]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: ["link"],
            reply: variations[0]!,
            startedBy: userId,
            dm: { message: "Here is your link!" },
            commentReply: { variations },
            publicReplyPolicy: "after_dm",
            matchMode: "word",
            repeatPolicy: { _tag: "Once" },
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        ...readAt("2026-11-30T12:10:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:20:00Z"),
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
            text: "Here is your link!",
            authorId: userId,
            automationId: a1,
            followUpReplyText: chosenReply,
          }),
        ),
        Story.then(
          automation,
          AutomationTriggered.make({
            commentId: c1,
            replyId: p1,
            dmReplyId: p1,
            authorKey: `key-of-${c1}`,
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        ...finishDmDelivery(c1, p1, "mid-dm-2"),
        Story.then(
          comment,
          ReplyWritten.make({
            replyId: r1,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: chosenReply,
            authorId: userId,
            automationId: a1,
          }),
        ),
        Story.call(Allowance.claim, { claimId: `reply:${r1}` }),
        Story.succeed(Allowance.claim, {}),
        Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
        Story.call(Gate.reply, { replyId: r1 }),
        Story.succeed(Gate.reply, { _tag: "Sent", platformReplyId: "ig-reply-1", permalink: null }),
        Story.then(
          comment,
          ReplySent.make({ replyId: r1, platformReplyId: "ig-reply-1", permalink: null }),
        ),
      );
    },
  );

  it.effect(
    "after_dm: when the automated DM fails, the public reply never fires and billing refunds the DM unit",
    () => {
      const { story } = makeStory([fact(c1, "link please", { socialAccountId: facebook })]);
      return story(
        Story.clock(published),
        ...followed("facebook", facebook),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: ["link"],
            reply: "Check your DMs!",
            startedBy: userId,
            dm: { message: "Here is your link!" },
            commentReply: { variations: ["Check your DMs!"] },
            publicReplyPolicy: "after_dm",
            matchMode: "word",
            repeatPolicy: { _tag: "Once" },
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        ...readAt("2026-11-30T12:10:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:20:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(
          comment,
          PrivateReplyWritten.make({
            replyId: p1,
            workspaceId: ws,
            socialAccountId: facebook,
            threadId,
            text: "Here is your link!",
            authorId: userId,
            automationId: a1,
            followUpReplyText: "Check your DMs!",
          }),
        ),
        Story.then(
          automation,
          AutomationTriggered.make({
            commentId: c1,
            replyId: p1,
            dmReplyId: p1,
            authorKey: `key-of-${c1}`,
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(fbAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        Story.call(Allowance.claim, { claimId: `reply:${p1}` }),
        Story.succeed(Allowance.claim, {}),
        Story.then(comment, PrivateReplyAttempted.make({ replyId: p1 })),
        Story.call(Gate.replyPrivately, { replyId: p1 }),
        Story.fail(Gate.replyPrivately, ReplyRefused.make({ reason: "alreadyAnswered" })),
        Story.then(comment, PrivateReplyFailed.make({ replyId: p1, reason: "alreadyAnswered" })),
        Story.call(Allowance.release, { claimId: `reply:${p1}` }),
        Story.succeed(Allowance.release, {}),
        Story.then(comment),
      );
    },
  );

  it.effect("always policy writes and delivers both the DM and public reply independently", () => {
    const { story } = makeStory([fact(c1, "info", { socialAccountId: facebook })]);
    return story(
      Story.clock(published),
      ...followed("facebook", facebook),
      Story.clock(started),
      Story.given(
        automation,
        AutomationStarted.make({
          workspaceId: ws,
          scope: { _tag: "Post", postId },
          keywords: ["info"],
          reply: "Info on the way!",
          startedBy: userId,
          dm: { message: "Here is the info!" },
          commentReply: { variations: ["Info on the way!"] },
          publicReplyPolicy: "always",
          matchMode: "word",
          repeatPolicy: { _tag: "Once" },
        }),
      ),
      Story.given(workspace, AutomationListed.make({ automationId: a1 })),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(
        thread,
        ThreadRead.make({
          complete: true,
          received: [c1],
          nextReadAt: at("2026-11-30T12:20:00Z"),
          refreshBy: null,
        }),
      ),
      Story.then(
        comment,
        PrivateReplyWritten.make({
          replyId: p1,
          workspaceId: ws,
          socialAccountId: facebook,
          threadId,
          text: "Here is the info!",
          authorId: userId,
          automationId: a1,
        }),
        ReplyWritten.make({
          replyId: r1,
          workspaceId: ws,
          socialAccountId: facebook,
          threadId,
          text: "Info on the way!",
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
          publicReplyId: r1,
          authorKey: `key-of-${c1}`,
          day: "2026-11-30",
          repliesToday: 1,
        }),
      ),
      Story.then(fbAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
      // Both sagas claim outbound messages and deliver independently.
      Story.call("dm-claim", Allowance.claim, { claimId: `reply:${p1}` }),
      Story.call("pub-claim", Allowance.claim, { claimId: `reply:${r1}` }),
      Story.succeed("dm-claim", Allowance.claim, {}),
      Story.succeed("pub-claim", Allowance.claim, {}),
      Story.call("dm-send", Gate.replyPrivately, { replyId: p1 }),
      Story.call("pub-send", Gate.reply, { replyId: r1 }),
      Story.succeed("dm-send", Gate.replyPrivately, {
        _tag: "Sent",
        platformReplyId: "mid-always-1",
        permalink: null,
      }),
      Story.succeed("pub-send", Gate.reply, {
        _tag: "Sent",
        platformReplyId: "fb-reply-1",
        permalink: null,
      }),
      Story.then(
        comment,
        PrivateReplyAttempted.make({ replyId: p1 }),
        ReplyAttempted.make({ replyId: r1 }),
        PrivateReplySent.make({ replyId: p1, platformMessageId: "mid-always-1" }),
        ReplySent.make({ replyId: r1, platformReplyId: "fb-reply-1", permalink: null }),
      ),
    );
  });
});

describe("Meta rate-limit retry with durable backoff in PrivateDelivery", () => {
  it.effect("backs off 15s on rateLimited and succeeds on retry, then fires after_dm reply", () => {
    const { story } = makeStory([fact(c1, "promo", { socialAccountId: instagram })]);
    return story(
      Story.clock(published),
      ...followed("instagram", instagram),
      Story.clock(started),
      Story.given(
        automation,
        AutomationStarted.make({
          workspaceId: ws,
          scope: { _tag: "Post", postId },
          keywords: ["promo"],
          reply: "Sent!",
          startedBy: userId,
          dm: { message: "Use code PEAL20" },
          commentReply: { variations: ["Sent!"] },
          publicReplyPolicy: "after_dm",
        }),
      ),
      Story.given(workspace, AutomationListed.make({ automationId: a1 })),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(
        thread,
        ThreadRead.make({
          complete: true,
          received: [c1],
          nextReadAt: at("2026-11-30T12:20:00Z"),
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
          text: "Use code PEAL20",
          authorId: userId,
          automationId: a1,
          followUpReplyText: "Sent!",
        }),
      ),
      Story.then(
        automation,
        AutomationTriggered.make({
          commentId: c1,
          replyId: p1,
          dmReplyId: p1,
          authorKey: `key-of-${c1}`,
          day: "2026-11-30",
          repliesToday: 1,
        }),
      ),
      Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
      Story.call(Allowance.claim, { claimId: `reply:${p1}` }),
      Story.succeed(Allowance.claim, {}),
      Story.then(comment, PrivateReplyAttempted.make({ replyId: p1 })),
      // First attempt hits Meta rate limit (code 613 / 4).
      Story.call("attempt-1", Gate.replyPrivately, { replyId: p1 }),
      Story.fail("attempt-1", Gate.replyPrivately, ReplyRefused.make({ reason: "rateLimited" })),
      // Advance 15 seconds for durable backoff retry.
      Story.advance("15 seconds"),
      Story.call("attempt-2", Gate.replyPrivately, { replyId: p1 }),
      Story.succeed("attempt-2", Gate.replyPrivately, {
        _tag: "Sent",
        platformReplyId: "mid-after-retry",
        permalink: null,
      }),
      Story.then(
        comment,
        PrivateReplySent.make({ replyId: p1, platformMessageId: "mid-after-retry" }),
      ),
      // Public follow-up fires now that DM succeeded!
      Story.then(
        comment,
        ReplyWritten.make({
          replyId: r1,
          workspaceId: ws,
          socialAccountId: instagram,
          threadId,
          text: "Sent!",
          authorId: userId,
          automationId: a1,
        }),
      ),
      Story.call(Allowance.claim, { claimId: `reply:${r1}` }),
      Story.succeed(Allowance.claim, {}),
      Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
      Story.call(Gate.reply, { replyId: r1 }),
      Story.succeed(Gate.reply, { _tag: "Sent", platformReplyId: "ig-follow-1", permalink: null }),
      Story.then(
        comment,
        ReplySent.make({ replyId: r1, platformReplyId: "ig-follow-1", permalink: null }),
      ),
    );
  });

  it.effect(
    "fails with rateLimited and refunds outbound message after all 3 backoff retries exhaust",
    () => {
      const { story } = makeStory([fact(c1, "promo", { socialAccountId: instagram })]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: ["promo"],
            reply: "",
            startedBy: userId,
            dm: { message: "Use code PEAL20" },
            commentReply: null,
            publicReplyPolicy: "never",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        ...readAt("2026-11-30T12:10:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:20:00Z"),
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
            text: "Use code PEAL20",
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
            authorKey: `key-of-${c1}`,
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        Story.call(Allowance.claim, { claimId: `reply:${p1}` }),
        Story.succeed(Allowance.claim, {}),
        Story.then(comment, PrivateReplyAttempted.make({ replyId: p1 })),
        Story.call("try-0", Gate.replyPrivately, { replyId: p1 }),
        Story.fail("try-0", Gate.replyPrivately, ReplyRefused.make({ reason: "rateLimited" })),
        Story.advance("15 seconds"),
        Story.call("try-1", Gate.replyPrivately, { replyId: p1 }),
        Story.fail("try-1", Gate.replyPrivately, ReplyRefused.make({ reason: "rateLimited" })),
        Story.advance("60 seconds"),
        Story.call("try-2", Gate.replyPrivately, { replyId: p1 }),
        Story.fail("try-2", Gate.replyPrivately, ReplyRefused.make({ reason: "rateLimited" })),
        Story.advance("240 seconds"),
        Story.call("try-3", Gate.replyPrivately, { replyId: p1 }),
        Story.fail("try-3", Gate.replyPrivately, ReplyRefused.make({ reason: "rateLimited" })),
        Story.then(comment, PrivateReplyFailed.make({ replyId: p1, reason: "rateLimited" })),
        Story.call(Allowance.release, { claimId: `reply:${p1}` }),
        Story.succeed(Allowance.release, {}),
      );
    },
  );
});

describe("matching modes, catch-all, repeat policies, idempotency, and paused-window exclusion", () => {
  it.effect(
    "catch-all empty keywords matches every comment, and duplicate poll never fires twice",
    () => {
      const { story } = makeStory([fact(c1, "Awesome reel!", { socialAccountId: instagram })]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: [],
            reply: "",
            startedBy: userId,
            dm: { message: "Thanks for commenting!" },
            commentReply: null,
            publicReplyPolicy: "never",
            matchMode: "word",
            repeatPolicy: { _tag: "Once" },
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        ...readAt("2026-11-30T12:10:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:20:00Z"),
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
            text: "Thanks for commenting!",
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
            authorKey: `key-of-${c1}`,
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        ...finishDmDelivery(c1, p1, "mid-catchall-1"),
        // Second sweep sees the same comment again: received is empty, nothing fires again.
        ...readAt("2026-11-30T12:20:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [],
            nextReadAt: at("2026-11-30T12:30:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(automation),
      );
    },
  );

  it.effect(
    "cooldown repeatPolicy skips within cooldown hours and answers once cooldown expires",
    () => {
      const p3 = privateReplyIdOf(c3, 1);
      const { story } = makeStory([
        fact(c1, "pricing", {
          socialAccountId: instagram,
          authorKey: "author-alex",
          writtenAt: at("2026-11-30T12:05:00Z"),
        }),
        fact(c2, "pricing again", {
          socialAccountId: instagram,
          authorKey: "author-alex",
          writtenAt: at("2026-11-30T15:00:00Z"),
        }),
        fact(c3, "pricing tomorrow", {
          socialAccountId: instagram,
          authorKey: "author-alex",
          writtenAt: at("2026-12-01T13:00:00Z"),
        }),
      ]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: ["pricing"],
            reply: "",
            startedBy: userId,
            dm: { message: "Our plans start at $19." },
            commentReply: null,
            publicReplyPolicy: "never",
            matchMode: "contains",
            repeatPolicy: { _tag: "Cooldown", hours: 24 },
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        ...readAt("2026-11-30T12:10:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:20:00Z"),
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
            text: "Our plans start at $19.",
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
            authorKey: "author-alex",
            day: "2026-11-30",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 })),
        ...finishDmDelivery(c1, p1, "mid-cd-1"),
        // Second comment 3 hours later -> skipped with cooldown.
        ...readAt("2026-11-30T15:05:00Z", [c1, c2]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c2],
            nextReadAt: at("2026-11-30T15:15:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(automation, AutomationSkipped.make({ commentId: c2, reason: "cooldown" })),
        // Third comment 25 hours later -> cooldown elapsed, answered!
        ...readAt("2026-12-01T13:05:00Z", [c1, c2, c3]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c3],
            nextReadAt: at("2026-12-01T14:05:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(
          Comment.ref(c3),
          PrivateReplyWritten.make({
            replyId: p3,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Our plans start at $19.",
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
            authorKey: "author-alex",
            day: "2026-12-01",
            repliesToday: 1,
          }),
        ),
        Story.then(igAccount, SocialAccountReplied.make({ day: "2026-12-01", repliesToday: 1 })),
        ...finishDmDelivery(c3, p3, "mid-cd-3"),
      );
    },
  );

  it.effect(
    "always repeatPolicy answers multiple comments from the same author, and comments written while paused never fire after resume",
    () => {
      const p2 = privateReplyIdOf(c2, 1);
      const p3 = privateReplyIdOf(c3, 1);
      const { story } = makeStory([
        fact(c1, "yes", {
          socialAccountId: instagram,
          authorKey: "author-jordan",
          writtenAt: at("2026-11-30T12:30:00Z"), // Written while paused (12:15..13:00)
        }),
        fact(c2, "yes", {
          socialAccountId: instagram,
          authorKey: "author-jordan",
          writtenAt: at("2026-11-30T13:05:00Z"), // Written after resume (13:00)
        }),
        fact(c3, "yes", {
          socialAccountId: instagram,
          authorKey: "author-jordan",
          writtenAt: at("2026-11-30T13:06:00Z"), // Same author, exact match, repeatPolicy Always
        }),
      ]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: ["yes"],
            reply: "",
            startedBy: userId,
            dm: { message: "Got it!" },
            commentReply: null,
            publicReplyPolicy: "never",
            matchMode: "exact",
            repeatPolicy: { _tag: "Always" },
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        Story.clock("2026-11-30T12:15:00Z"),
        as(answerer),
        Story.when(PauseAutomation.make({ automationId: a1 })),
        Story.then(automation, AutomationPaused.make()),
        Story.clock("2026-11-30T13:00:00Z"),
        Story.when(ResumeAutomation.make({ automationId: a1 })),
        Story.then(automation, AutomationResumed.make({ answersFrom: at("2026-11-30T13:00:00Z") })),
        // Delayed sweep arrives at 13:10 with c1 (written during pause), c2, and c3.
        ...readAt("2026-11-30T13:10:00Z", [c1, c2, c3]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1, c2, c3],
            nextReadAt: at("2026-11-30T13:20:00Z"),
            refreshBy: null,
          }),
        ),
        // c1 is ignored (written while paused); c2 and c3 both fire for the same author!
        Story.then(Comment.ref(c1)),
        Story.then(
          Comment.ref(c2),
          PrivateReplyWritten.make({
            replyId: p2,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Got it!",
            authorId: userId,
            automationId: a1,
          }),
        ),
        Story.then(
          Comment.ref(c3),
          PrivateReplyWritten.make({
            replyId: p3,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Got it!",
            authorId: userId,
            automationId: a1,
          }),
        ),
        Story.then(
          automation,
          AutomationTriggered.make({
            commentId: c2,
            replyId: p2,
            dmReplyId: p2,
            authorKey: "author-jordan",
            day: "2026-11-30",
            repliesToday: 1,
          }),
          AutomationTriggered.make({
            commentId: c3,
            replyId: p3,
            dmReplyId: p3,
            authorKey: "author-jordan",
            day: "2026-11-30",
            repliesToday: 2,
          }),
        ),
        Story.then(
          igAccount,
          SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 }),
          SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 2 }),
        ),
        Story.call("c2-claim", Allowance.claim, { claimId: `reply:${p2}` }),
        Story.call("c3-claim", Allowance.claim, { claimId: `reply:${p3}` }),
        Story.succeed("c2-claim", Allowance.claim, {}),
        Story.succeed("c3-claim", Allowance.claim, {}),
        Story.call("c2-send", Gate.replyPrivately, { replyId: p2 }),
        Story.call("c3-send", Gate.replyPrivately, { replyId: p3 }),
        Story.succeed("c2-send", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "mid-a-2",
          permalink: null,
        }),
        Story.succeed("c3-send", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "mid-a-3",
          permalink: null,
        }),
        Story.then(
          Comment.ref(c2),
          PrivateReplyAttempted.make({ replyId: p2 }),
          PrivateReplySent.make({ replyId: p2, platformMessageId: "mid-a-2" }),
        ),
        Story.then(
          Comment.ref(c3),
          PrivateReplyAttempted.make({ replyId: p3 }),
          PrivateReplySent.make({ replyId: p3, platformMessageId: "mid-a-3" }),
        ),
      );
    },
  );

  it.effect(
    "skips DM automation with windowClosed when comment is past Meta's 7-day private reply window",
    () => {
      const { story } = makeStory([
        fact(c1, "link", {
          socialAccountId: instagram,
          writtenAt: at("2026-11-30T12:05:00Z"),
        }),
      ]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: ["link"],
            reply: "",
            startedBy: userId,
            dm: { message: "Late DM" },
            commentReply: null,
            publicReplyPolicy: "never",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        ...readAt("2026-12-07T12:00:00Z", [c1]),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-12-07T18:00:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(automation, AutomationSkipped.make({ commentId: c1, reason: "windowClosed" })),
        Story.then(comment),
      );
    },
  );
});
