import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountReplied } from "../src/SocialAccount/SocialAccountReplied.event.ts";
import { AutomationAttached } from "../src/SocialAccount/AutomationAttached.event.ts";
import { AutomationSkipped, AutomationTriggered } from "../src/Automation/AnswerComment.command.ts";
import { AutomationEnded } from "../src/Automation/AutomationEnded.event.ts";
import { AutomationNotFound } from "../src/Automation/AutomationNotFound.rejection.ts";
import { AutomationOver } from "../src/Automation/AutomationOver.rejection.ts";
import { AutomationChanged, ChangeAutomation } from "../src/Automation/ChangeAutomation.command.ts";
import { AutomationPaused, PauseAutomation } from "../src/Automation/PauseAutomation.command.ts";
import { AutomationResumed, ResumeAutomation } from "../src/Automation/ResumeAutomation.command.ts";
import {
  AutomationExists,
  AutomationNotPossible,
  AutomationStarted,
  InvalidKeywords,
  StartAutomation,
  TooManyAutomations,
} from "../src/Automation/StartAutomation.command.ts";
import { StopAutomation } from "../src/Automation/StopAutomation.command.ts";
import { maxRepliesPerDay, type Scope } from "../src/Automation/Trigger.ts";
import { Allowance, LimitReached } from "../src/Comment/Allowance.external.ts";
import { ReplyFailed } from "../src/Comment/ReplyFailed.event.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { ReplySent } from "../src/Comment/EndReply.command.ts";
import { Gate } from "../src/Gate.external.ts";
import { replyIdOf } from "../src/Comment/Reply.id.ts";
import { ReplyEmpty } from "../src/Comment/ReplyEmpty.rejection.ts";
import { ReplyWritten } from "../src/Comment/ReplyWritten.event.ts";
import { ReplyAttempted } from "../src/Comment/StartReply.command.ts";
import { CommentId } from "../src/Comment/Comment.id.ts";
import { RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
import { AutomationListed, AutomationUnlisted } from "../src/Workspace/AutomationListed.event.ts";
import { maxAutomations } from "../src/Workspace/Workspace.aggregate.ts";
import {
  a1,
  a2,
  socialAccount,
  answerer,
  as,
  at,
  automation,
  bluesky,
  c1,
  c2,
  c3,
  comment,
  fact,
  followed,
  makeStory,
  mastodon,
  otherWs,
  postId,
  published,
  reader,
  r1,
  thread,
  threadId,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

const { story } = makeStory();
const started = "2026-11-30T12:01:00Z";

const start = (scope: Scope = { _tag: "Post", postId }, keywords = ["Price", "  how MUCH "], automationId = a1) =>
  new StartAutomation({ automationId, workspaceId: ws, scope, keywords, reply: "See the link in our bio!" });

const automationStarted = (scope: Scope = { _tag: "Post", postId }, startedBy: typeof userId | null = userId) =>
  new AutomationStarted({
    workspaceId: ws,
    scope,
    keywords: ["price", "how much"],
    reply: "See the link in our bio!",
    startedBy,
  });

describe("starting an automation", () => {
  it.effect("an automation on a post starts, and counts toward its workspace's limit", () =>
    story(
      Story.clock(started),
      as(answerer),
      Story.when(start()),
      Story.then(automation, automationStarted()),
      Story.then(workspace, new AutomationListed({ automationId: a1 })),
      Story.when(start()),
      Story.then(automation),
    ),
  );

  it.effect("one on every post of a social account is attached to the social account, whose departure ends it", () =>
    story(
      Story.clock(started),
      ...followed(),
      as(answerer),
      Story.when(start({ _tag: "SocialAccount", socialAccountId: mastodon })),
      Story.then(automation, automationStarted({ _tag: "SocialAccount", socialAccountId: mastodon })),
      Story.then(workspace, new AutomationListed({ automationId: a1 })),
      Story.then(socialAccount, new AutomationAttached({ automationId: a1 })),
    ),
  );

  it.effect("an API key's automation has no starter to lose", () =>
    story(
      Story.clock(started),
      as(answerer, { _tag: "ApiKey", keyId: "key-1" }),
      Story.when(start()),
      Story.then(automation, automationStarted(undefined, null)),
      Story.then(workspace, new AutomationListed({ automationId: a1 })),
    ),
  );

  it.effect("is refused on a platform whose rules forbid an app to answer by itself", () =>
    story(
      Story.clock(started),
      ...followed("bluesky", bluesky),
      as(answerer),
      Story.when(start({ _tag: "SocialAccount", socialAccountId: bluesky })),
      Story.rejected(new AutomationNotPossible({ platform: "bluesky" })),
    ),
  );

  it.effect("is refused without keywords, with too many, or with one too long", () =>
    story(
      as(answerer),
      Story.when(start(undefined, ["  ", ""])),
      Story.rejected(new InvalidKeywords({ problem: "none" })),
      Story.when(start(undefined, Array.from({ length: 11 }, (_, i) => `word${i}`))),
      Story.rejected(new InvalidKeywords({ problem: "tooMany" })),
      Story.when(start(undefined, ["x".repeat(61)])),
      Story.rejected(new InvalidKeywords({ problem: "tooLong" })),
    ),
  );

  it.effect("is refused with an empty reply", () =>
    story(
      as(answerer),
      Story.when(new StartAutomation({ automationId: a1, workspaceId: ws, scope: { _tag: "Post", postId }, keywords: ["price"], reply: " " })),
      Story.rejected(new ReplyEmpty()),
    ),
  );

  it.effect("is refused past the workspace's hundred", () =>
    story(
      Story.given(
        workspace,
        ...Array.from({ length: maxAutomations }, (_, i) => new AutomationListed({ automationId: `automation-x${i}` as typeof a1 })),
      ),
      as(answerer),
      Story.when(start()),
      Story.rejected(new TooManyAutomations({ maximum: maxAutomations })),
    ),
  );

  it.effect("an id taken with other settings is refused", () =>
    story(
      Story.given(automation, automationStarted()),
      as(answerer),
      Story.when(start(undefined, ["other"])),
      Story.rejected(new AutomationExists({ automationId: a1 })),
    ),
  );

  it.effect("a reader, or a member of another workspace, may not start one", () =>
    story(
      as(reader),
      Story.when(start()),
      Story.rejected(new MissingPermission({ permission: "inbox:reply" })),
      as(answerer, undefined, otherWs, "user-of-ws-2"),
      Story.when(start()),
      Story.rejected(new MissingPermission({ permission: "inbox:reply" })),
    ),
  );
});

describe("changing, pausing and stopping an automation", () => {
  it.effect("its keywords and reply change; paused it answers nothing until resumed; stopped it is over", () =>
    story(
      Story.clock(started),
      Story.given(automation, automationStarted()),
      Story.given(workspace, new AutomationListed({ automationId: a1 })),
      as(answerer),
      Story.when(new ChangeAutomation({ automationId: a1, keywords: ["Cost"] })),
      Story.then(automation, new AutomationChanged({ keywords: ["cost"], reply: "See the link in our bio!" })),
      Story.when(new PauseAutomation({ automationId: a1 })),
      Story.then(automation, new AutomationPaused()),
      Story.when(new PauseAutomation({ automationId: a1 })),
      Story.then(automation),
      Story.advance("1 hour"),
      Story.when(new ResumeAutomation({ automationId: a1 })),
      Story.then(automation, new AutomationResumed({ answersFrom: at("2026-11-30T13:01:00Z") })),
      Story.when(new StopAutomation({ automationId: a1, workspaceId: ws })),
      Story.then(automation, new AutomationEnded({ reason: "stopped" })),
      Story.then(workspace, new AutomationUnlisted({ automationId: a1 })),
      Story.when(new StopAutomation({ automationId: a1, workspaceId: ws })),
      Story.then(automation),
      Story.when(new ResumeAutomation({ automationId: a1 })),
      Story.rejected(new AutomationOver({ reason: "stopped" })),
    ),
  );

  it.effect("another workspace's automation is not found", () =>
    story(
      Story.given(automation, automationStarted()),
      as(answerer, undefined, otherWs, "user-of-ws-2"),
      Story.when(new PauseAutomation({ automationId: a1 })),
      Story.rejected(new AutomationNotFound({ automationId: a1 })),
      Story.when(new StopAutomation({ automationId: a1, workspaceId: otherWs })),
      Story.rejected(new AutomationNotFound({ automationId: a1 })),
      Story.when(new ChangeAutomation({ automationId: a2, reply: "Hello" })),
      Story.rejected(new AutomationNotFound({ automationId: a2 })),
    ),
  );
});

// A thread of the post on Mastodon, followed at noon, and an automation on the post started a minute later.
const running = (scope: Scope = { _tag: "Post", postId }) => [
  Story.clock(published),
  ...followed(),
  Story.clock(started),
  Story.given(automation, automationStarted(scope)),
  Story.given(workspace, new AutomationListed({ automationId: a1 })),
] as const;

const readAt = (iso: string, seen: ReadonlyArray<CommentId>) => [
  Story.clock(iso),
  Story.when(new RecordRead({ threadId, result: { _tag: "Read", complete: true, seen, refreshBy: null } })),
] as const;

const triggered = (commentId: CommentId, n: number, key = `key-of-${commentId}`) =>
  new AutomationTriggered({ commentId, replyId: replyIdOf(commentId, 1), authorKey: key, day: "2026-11-30", repliesToday: n });

const writtenFor = (commentId: CommentId) =>
  new ReplyWritten({
    replyId: replyIdOf(commentId, 1),
    workspaceId: ws,
    socialAccountId: mastodon,
    threadId,
    text: "See the link in our bio!",
    authorId: userId,
    automationId: a1,
  });

describe("an automation answers the comments that hold its keywords", () => {
  it.effect("a matching comment is answered once, through the inbox's own replies; another is left alone", () => {
    const { story } = makeStory([fact(c1, "What's the PRICE?"), fact(c2, "Lovely colours"), fact(c3, "Our own note", { fromSocialAccount: true })]);
    return story(
      ...running(),
      ...readAt("2026-11-30T12:10:00Z", [c1, c2, c3]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1, c2, c3], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(comment, writtenFor(c1)),
      Story.then(automation, triggered(c1, 1)),
      Story.then(socialAccount, new SocialAccountReplied({ day: "2026-11-30", repliesToday: 1 })),
      Story.call(Allowance.claim, { claimId: `reply:${r1}` }),
      Story.succeed(Allowance.claim, {}),
      Story.then(comment, new ReplyAttempted({ replyId: r1 })),
      Story.call(Gate.reply, { replyId: r1 }),
      Story.succeed(Gate.reply, { _tag: "Sent", platformReplyId: "status-12", permalink: null }),
      Story.then(comment, new ReplySent({ replyId: r1, platformReplyId: "status-12", permalink: null })),
      Story.then(Comment.ref(c2)),
      Story.then(Comment.ref(c3)),
    );
  });

  it.effect("a comment written before it started, or while it was paused, is not answered", () => {
    const { story } = makeStory([fact(c1, "price?", { writtenAt: at("2026-11-30T12:00:30Z") })]);
    return story(
      ...running(),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation),
      Story.then(comment),
    );
  });

  it.effect("a paused automation answers nothing", () => {
    const { story } = makeStory([fact(c1, "price?")]);
    return story(
      ...running(),
      Story.given(automation, new AutomationPaused()),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation),
      Story.then(comment),
    );
  });

  it.effect("one on another post answers nothing here", () => {
    const { story } = makeStory([fact(c1, "price?")]);
    return story(
      ...running({ _tag: "Post", postId: "post-2" as typeof postId }),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation),
    );
  });

  it.effect("a comment someone already answered is left, and says why", () => {
    const { story } = makeStory([fact(c1, "price?")]);
    return story(
      ...running(),
      Story.given(
        comment,
        new ReplyWritten({ replyId: r1, workspaceId: ws, socialAccountId: mastodon, threadId, text: "Hi", authorId: userId, automationId: null }),
      ),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation, new AutomationSkipped({ commentId: c1, reason: "answered" })),
      Story.then(comment),
    );
  });

  it.effect("one person is answered once", () => {
    const { story } = makeStory([fact(c1, "price?", { authorKey: "key-of-sam" }), fact(c2, "and the price now?", { authorKey: "key-of-sam" })]);
    return story(
      ...running(),
      Story.given(automation, triggered(CommentId.make("comment-0"), 1, "key-of-sam")),
      ...readAt("2026-11-30T12:10:00Z", [c1, c2]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1, c2], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation, new AutomationSkipped({ commentId: c1, reason: "samePerson" }), new AutomationSkipped({ commentId: c2, reason: "samePerson" })),
    );
  });

  it.effect("at most 25 replies a day for one automation", () => {
    const { story } = makeStory([fact(c1, "price?")]);
    return story(
      ...running(),
      Story.given(
        automation,
        new AutomationTriggered({ commentId: CommentId.make("comment-0"), replyId: replyIdOf(CommentId.make("comment-0"), 1), authorKey: null, day: "2026-11-30", repliesToday: maxRepliesPerDay }),
      ),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation, new AutomationSkipped({ commentId: c1, reason: "dailyLimit" })),
    );
  });

  it.effect("at most 100 a day on one social account, every automation together", () => {
    const { story } = makeStory([fact(c1, "price?")]);
    return story(
      ...running(),
      Story.given(socialAccount, new SocialAccountReplied({ day: "2026-11-30", repliesToday: 100 })),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation, new AutomationSkipped({ commentId: c1, reason: "socialAccountLimit" })),
    );
  });

  it.effect("a day's count starts again the next UTC day", () => {
    const { story } = makeStory([fact(c1, "price?")]);
    return story(
      ...running(),
      Story.given(socialAccount, new SocialAccountReplied({ day: "2026-11-29", repliesToday: 100 })),
      Story.given(
        automation,
        new AutomationTriggered({ commentId: CommentId.make("comment-0"), replyId: replyIdOf(CommentId.make("comment-0"), 1), authorKey: null, day: "2026-11-29", repliesToday: 25 }),
      ),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(comment, writtenFor(c1)),
      Story.then(automation, triggered(c1, 1)),
      Story.then(socialAccount, new SocialAccountReplied({ day: "2026-11-30", repliesToday: 1 })),
      // Billing has no room: the reply fails, and nothing went out.
      Story.call(Allowance.claim, {}),
      Story.fail(Allowance.claim, new LimitReached({ reason: "spendCapReached" })),
      Story.then(comment, new ReplyFailed({ replyId: r1, reason: "limitReached" })),
      Story.call(Allowance.release, {}),
      Story.succeed(Allowance.release, {}),
    );
  });

  it.effect("never on a platform whose rules forbid it, even on a post's automation", () => {
    const { story } = makeStory([fact(c1, "price?", { socialAccountId: bluesky })]);
    return story(
      Story.clock(published),
      ...followed("bluesky", bluesky),
      Story.clock(started),
      Story.given(automation, automationStarted()),
      Story.given(workspace, new AutomationListed({ automationId: a1 })),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation),
      Story.then(comment),
    );
  });

  it.effect("its starter gone, it ends instead of answering", () => {
    const { story } = makeStory([fact(c1, "price?")], new Set([`${ws}/${userId}`]));
    return story(
      ...running(),
      ...readAt("2026-11-30T12:10:00Z", [c1]),
      Story.then(thread, new ThreadRead({ complete: true, received: [c1], nextReadAt: at("2026-11-30T12:20:00Z"), refreshBy: null })),
      Story.then(automation, new AutomationEnded({ reason: "starterGone" })),
      Story.then(workspace, new AutomationUnlisted({ automationId: a1 })),
      Story.then(comment),
    );
  });
});

