import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import {
  likedAs,
  moderatedAs,
  youtubeModerationStatusOf,
} from "../src/Comment/Comment.aggregate.ts";
import {
  CommentReacted,
  CommentReactionFailed,
} from "../src/Comment/EndCommentReaction.command.ts";
import { CommentModerated } from "../src/Comment/EndModeration.command.ts";
import {
  ModerateComment,
  ModerationRequested,
  ModerationUnavailable,
} from "../src/Comment/ModerateComment.command.ts";
import { ReactionPending } from "../src/Comment/ReactionPending.rejection.ts";
import { ReactionUnavailable } from "../src/Comment/ReactionUnavailable.rejection.ts";
import { CommentReactionRequested, ReactToComment } from "../src/Comment/ReactToComment.command.ts";
import { CommentGone, ReplyToComment } from "../src/Comment/ReplyToComment.command.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { Abilities } from "../src/SocialAccount/Abilities.query.ts";
import { AccountFacts, type AccountFactsValue } from "../src/SocialAccount/AccountFacts.context.ts";
import { PostReacted, PostReactionFailed } from "../src/Thread/EndPostReaction.command.ts";
import { PostReactionRequested, ReactToPost } from "../src/Thread/ReactToPost.command.ts";
import { ThreadFacts, type ThreadFactsState } from "../src/Thread/ThreadFacts.context.ts";
import {
  answerer,
  as,
  c1,
  comment,
  facts,
  followed,
  known,
  makeStory,
  mastodon,
  reader,
  thread,
  threadId,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const threadFactsOf = (
  overrides: Partial<Extract<ThreadFactsState, { _tag: "Known" }>> = {},
): ThreadFactsState => ({
  _tag: "Known",
  workspaceId: ws,
  socialAccountId: mastodon,
  platform: "facebook",
  commenting: "available",
  liking: "available",
  maxLength: 5_000,
  ...overrides,
});

const accountFactsOf = (
  overrides: Partial<Extract<AccountFactsValue, { _tag: "Known" }>> = {},
): AccountFactsValue => ({
  _tag: "Known",
  workspaceId: ws,
  platform: "instagram",
  replying: "available",
  moderating: "available",
  liking: "available",
  messaging: "available",
  ...overrides,
});

const commentReactCall = (action: "like" | "unlike") => ({
  socialAccountId: mastodon,
  commentId: c1,
  action,
});

const moderateCall = (
  action: "hide" | "unhide" | "delete" | "publish" | "holdForReview" | "reject",
) => ({
  socialAccountId: mastodon,
  commentId: c1,
  action,
});

describe("comment likes and unlikes", () => {
  it.effect("likes and unlikes a comment via the gate, ignoring idempotent repeats", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      facts(known({ platform: "facebook", liking: "available" })),
      Story.when(ReactToComment.make({ commentId: c1, action: "like" })),
      Story.then(
        comment,
        CommentReactionRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "like",
        }),
      ),
      Story.call(Gate.reactComment, commentReactCall("like")),
      Story.succeed(Gate.reactComment, {}),
      Story.then(comment, CommentReacted.make({ action: "like" })),
      Story.state(comment, (s) => {
        assert.strictEqual(likedAs(s), true);
      }),
      // Idempotent repeat records nothing and does not call the gate again.
      Story.when(ReactToComment.make({ commentId: c1, action: "like" })),
      Story.then(comment),
      Story.when(ReactToComment.make({ commentId: c1, action: "unlike" })),
      Story.then(
        comment,
        CommentReactionRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "unlike",
        }),
      ),
      Story.call(Gate.reactComment, commentReactCall("unlike")),
      Story.succeed(Gate.reactComment, {}),
      Story.then(comment, CommentReacted.make({ action: "unlike" })),
      Story.state(comment, (s) => {
        assert.strictEqual(likedAs(s), false);
      }),
      // Unliking again is an idempotent no-op.
      Story.when(ReactToComment.make({ commentId: c1, action: "unlike" })),
      Story.then(comment),
    ),
  );

  it.effect("rejects comment likes when unsupported, Instagram Login, gone, or pending", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      // Unsupported platform (YouTube).
      facts(known({ platform: "youtube", liking: "available" })),
      Story.when(ReactToComment.make({ commentId: c1, action: "like" })),
      Story.rejected(ReactionUnavailable.make({ standing: "unsupported" })),
      // Supported platform (Instagram), but standing reports unsupported (Instagram Login).
      facts(known({ platform: "instagram", liking: "unsupported" })),
      Story.when(ReactToComment.make({ commentId: c1, action: "like" })),
      Story.rejected(ReactionUnavailable.make({ standing: "unsupported" })),
      // Reconnect needed.
      facts(known({ platform: "x", liking: "reconnect" })),
      Story.when(ReactToComment.make({ commentId: c1, action: "like" })),
      Story.rejected(ReactionUnavailable.make({ standing: "reconnect" })),
      // Comment no longer shown.
      facts(known({ platform: "x", liking: "available", shown: false })),
      Story.when(ReactToComment.make({ commentId: c1, action: "like" })),
      Story.rejected(CommentGone.make({ commentId: c1 })),
      // Already pending reaction.
      facts(known({ platform: "x", liking: "available" })),
      Story.given(
        comment,
        CommentReactionRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "like",
        }),
      ),
      Story.when(ReactToComment.make({ commentId: c1, action: "unlike" })),
      Story.rejected(ReactionPending.make({ action: "like" })),
    ),
  );

  it.effect("records CommentReactionFailed when the gate refuses", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      facts(known({ platform: "linkedin", liking: "available" })),
      Story.when(ReactToComment.make({ commentId: c1, action: "like" })),
      Story.then(
        comment,
        CommentReactionRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "like",
        }),
      ),
      Story.call(Gate.reactComment, commentReactCall("like")),
      Story.fail(Gate.reactComment, ReplyRefused.make({ reason: "refused" })),
      Story.then(comment, CommentReactionFailed.make({ action: "like", reason: "refused" })),
      Story.state(comment, (s) => {
        assert.strictEqual(likedAs(s), false);
      }),
    ),
  );
});

describe("post likes and unlikes", () => {
  it.effect("likes and unlikes a post via the gate and rejects unsupported platforms", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      ...followed(),
      as(answerer),
      Story.provide(ThreadFacts, threadFactsOf({ platform: "bluesky", liking: "available" })),
      Story.when(ReactToPost.make({ threadId, action: "like" })),
      Story.then(
        thread,
        PostReactionRequested.make({ workspaceId: ws, socialAccountId: mastodon, action: "like" }),
      ),
      Story.call(Gate.reactPost, {
        socialAccountId: mastodon,
        threadId,
        action: "like",
      }),
      Story.succeed(Gate.reactPost, {}),
      Story.then(thread, PostReacted.make({ action: "like" })),
      // Idempotent repeat.
      Story.when(ReactToPost.make({ threadId, action: "like" })),
      Story.then(thread),
      Story.when(ReactToPost.make({ threadId, action: "unlike" })),
      Story.then(
        thread,
        PostReactionRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          action: "unlike",
        }),
      ),
      Story.call(Gate.reactPost, {
        socialAccountId: mastodon,
        threadId,
        action: "unlike",
      }),
      Story.succeed(Gate.reactPost, {}),
      Story.then(thread, PostReacted.make({ action: "unlike" })),
      // Unsupported platforms (YouTube, TikTok).
      Story.provide(ThreadFacts, threadFactsOf({ platform: "youtube", liking: "available" })),
      Story.when(ReactToPost.make({ threadId, action: "like" })),
      Story.rejected(ReactionUnavailable.make({ standing: "unsupported" })),
      Story.provide(ThreadFacts, threadFactsOf({ platform: "tiktok", liking: "available" })),
      Story.when(ReactToPost.make({ threadId, action: "like" })),
      Story.rejected(ReactionUnavailable.make({ standing: "unsupported" })),
    ),
  );

  it.effect("records PostReactionFailed when the gate refuses", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      ...followed(),
      as(answerer),
      Story.provide(ThreadFacts, threadFactsOf({ platform: "x", liking: "available" })),
      Story.when(ReactToPost.make({ threadId, action: "like" })),
      Story.then(
        thread,
        PostReactionRequested.make({ workspaceId: ws, socialAccountId: mastodon, action: "like" }),
      ),
      Story.call(Gate.reactPost, {
        socialAccountId: mastodon,
        threadId,
        action: "like",
      }),
      Story.fail(Gate.reactPost, ReplyRefused.make({ reason: "rateLimited" })),
      Story.then(thread, PostReactionFailed.make({ action: "like", reason: "rateLimited" })),
    ),
  );
});

describe("expanded moderation support and explicit YouTube statuses", () => {
  it.effect(
    "YouTube sets published, heldForReview, and rejected statuses in person; rejects API/MCP callers and non-YouTube",
    () =>
      makeStory().story(
        Story.clock("2026-11-30T12:30:00Z"),
        as(answerer, { _tag: "Session", secondFactor: false }),
        // Non-YouTube rejects explicit YouTube statuses.
        facts(known({ platform: "facebook", moderating: "available" })),
        Story.when(ModerateComment.make({ commentId: c1, action: "holdForReview" })),
        Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
        // YouTube rejects API key and OAuth/MCP callers for comment replies and moderation.
        as(answerer, { _tag: "OAuth", clientId: "mcp-synthetic" }),
        facts(known({ platform: "youtube", moderating: "available" })),
        Story.when(ModerateComment.make({ commentId: c1, action: "holdForReview" })),
        Story.rejected(PersonRequired.make()),
        Story.when(ReplyToComment.make({ commentId: c1, text: "Thanks!" })),
        Story.rejected(PersonRequired.make()),
        as(answerer, { _tag: "ApiKey", keyId: "key-synthetic" }),
        Story.when(ReplyToComment.make({ commentId: c1, text: "Thanks!" })),
        Story.rejected(PersonRequired.make()),
        // YouTube allows holdForReview -> reject -> publish in person.
        as(answerer, { _tag: "Session", secondFactor: false }),
        facts(known({ platform: "youtube", moderating: "available" })),
        Story.when(ModerateComment.make({ commentId: c1, action: "holdForReview" })),
        Story.then(
          comment,
          ModerationRequested.make({
            workspaceId: ws,
            socialAccountId: mastodon,
            threadId,
            action: "holdForReview",
          }),
        ),
        Story.call(Gate.moderate, moderateCall("holdForReview")),
        Story.succeed(Gate.moderate, {}),
        Story.then(comment, CommentModerated.make({ action: "holdForReview" })),
        Story.state(comment, (s) => {
          assert.strictEqual(youtubeModerationStatusOf(s), "heldForReview");
          assert.strictEqual(moderatedAs(s), "hidden");
        }),
        Story.when(ModerateComment.make({ commentId: c1, action: "reject" })),
        Story.then(
          comment,
          ModerationRequested.make({
            workspaceId: ws,
            socialAccountId: mastodon,
            threadId,
            action: "reject",
          }),
        ),
        Story.call(Gate.moderate, moderateCall("reject")),
        Story.succeed(Gate.moderate, {}),
        Story.then(comment, CommentModerated.make({ action: "reject" })),
        Story.state(comment, (s) => {
          assert.strictEqual(youtubeModerationStatusOf(s), "rejected");
          assert.strictEqual(moderatedAs(s), "hidden");
        }),
        Story.when(ModerateComment.make({ commentId: c1, action: "publish" })),
        Story.then(
          comment,
          ModerationRequested.make({
            workspaceId: ws,
            socialAccountId: mastodon,
            threadId,
            action: "publish",
          }),
        ),
        Story.call(Gate.moderate, moderateCall("publish")),
        Story.succeed(Gate.moderate, {}),
        Story.then(comment, CommentModerated.make({ action: "publish" })),
        Story.state(comment, (s) => {
          assert.strictEqual(youtubeModerationStatusOf(s), "published");
          assert.strictEqual(moderatedAs(s), null);
        }),
      ),
  );

  it.effect("deleteOwn platforms allow deleting own comments and reject deleting others", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      // X: hide allowed; delete rejected for others.
      facts(known({ platform: "x", moderating: "available", fromSocialAccount: false })),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.then(
        comment,
        ModerationRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "hide",
        }),
      ),
      Story.call(Gate.moderate, moderateCall("hide")),
      Story.succeed(Gate.moderate, {}),
      Story.then(comment, CommentModerated.make({ action: "hide" })),
      // Threads: delete rejected for others.
      facts(known({ platform: "threads", moderating: "available", fromSocialAccount: false })),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      // Bluesky: delete rejected for others.
      facts(known({ platform: "bluesky", moderating: "available", fromSocialAccount: false })),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      // Mastodon: hide rejected; delete rejected for others, allowed for own.
      facts(known({ platform: "mastodon", moderating: "available", fromSocialAccount: false })),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      facts(known({ platform: "mastodon", moderating: "available", fromSocialAccount: true })),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.then(
        comment,
        ModerationRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "delete",
        }),
      ),
      Story.call(Gate.moderate, moderateCall("delete")),
      Story.succeed(Gate.moderate, {}),
      Story.then(comment, CommentModerated.make({ action: "delete" })),
    ),
  );

  it.effect("LinkedIn deletes any comment on org pages and rejects hide", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      facts(known({ platform: "linkedin", moderating: "available", fromSocialAccount: false })),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.then(
        comment,
        ModerationRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "delete",
        }),
      ),
      Story.call(Gate.moderate, moderateCall("delete")),
      Story.succeed(Gate.moderate, {}),
      Story.then(comment, CommentModerated.make({ action: "delete" })),
    ),
  );

  it.effect("Abilities reports deleteOwn, likeComment, and likePost accurately per platform", () =>
    makeStory().story(
      as(reader),
      Story.provide(AccountFacts, accountFactsOf({ platform: "x", liking: "available" })),
      Story.query(Abilities, { socialAccountId: mastodon }, (row) => {
        assert.strictEqual(row.hide, "available");
        assert.strictEqual(row.delete, "unsupported");
        assert.strictEqual(row.deleteOwn, "available");
        assert.strictEqual(row.likeComment, "available");
        assert.strictEqual(row.likePost, "available");
      }),
      Story.provide(AccountFacts, accountFactsOf({ platform: "instagram", liking: "unsupported" })),
      Story.query(Abilities, { socialAccountId: mastodon }, (row) => {
        assert.strictEqual(row.delete, "available");
        assert.strictEqual(row.likeComment, "unsupported");
        assert.strictEqual(row.likePost, "unsupported");
      }),
      Story.provide(AccountFacts, accountFactsOf({ platform: "linkedin", liking: "available" })),
      Story.query(Abilities, { socialAccountId: mastodon }, (row) => {
        assert.strictEqual(row.hide, "unsupported");
        assert.strictEqual(row.delete, "available");
        assert.strictEqual(row.likeComment, "available");
        assert.strictEqual(row.likePost, "available");
      }),
    ),
  );
});
