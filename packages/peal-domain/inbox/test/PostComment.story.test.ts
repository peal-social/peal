import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Allowance } from "../src/Comment/Allowance.external.ts";
import { ArchiveComment, CommentArchived } from "../src/Comment/ArchiveComment.command.ts";
import { AttachmentNotSupported } from "../src/Comment/AttachmentNotSupported.rejection.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { Comments, ThreadNotFound } from "../src/Comment/Comments.query.ts";
import { NotUnconfirmed, ReplyNotFound } from "../src/Comment/ConfirmReply.command.ts";
import { ReplySent } from "../src/Comment/EndReply.command.ts";
import { ReplyId } from "../src/Comment/Reply.id.ts";
import { ReplyEmpty } from "../src/Comment/ReplyEmpty.rejection.ts";
import {
  ReplyPending,
  ReplyToComment,
  ReplyUnavailable,
} from "../src/Comment/ReplyToComment.command.ts";
import { ReplyTooLong } from "../src/Comment/ReplyTooLong.rejection.ts";
import { ReplyWritten } from "../src/Comment/ReplyWritten.event.ts";
import { ReplyAttempted } from "../src/Comment/StartReply.command.ts";
import { Gate } from "../src/Gate.external.ts";
import { CommentOnPost, PostCommentWritten } from "../src/Thread/CommentOnPost.command.ts";
import {
  ConfirmPostComment,
  PostCommentConfirmed,
} from "../src/Thread/ConfirmPostComment.command.ts";
import { PostCommentSent, PostCommentUnconfirmed } from "../src/Thread/EndPostComment.command.ts";
import { PostCommentAttempted } from "../src/Thread/StartPostComment.command.ts";
import { ThreadFacts, type ThreadFactsState } from "../src/Thread/ThreadFacts.context.ts";
import { Threads } from "../src/Thread/Threads.query.ts";
import {
  answerer,
  as,
  at,
  c1,
  c2,
  c3,
  comment,
  fact,
  facts,
  followed,
  known,
  makeStory,
  mastodon,
  otherWs,
  postId,
  reader,
  thread,
  threadId,
  userId,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const facebook = SocialAccountId.make("social-account-facebook");
const postCommentId1 = ReplyId.make(`${threadId}#post-1`);
const nowIso = "2026-11-30T12:10:00Z";

const threadKnown = (
  overrides: Partial<Extract<ThreadFactsState, { _tag: "Known" }>> = {},
): ThreadFactsState => ({
  _tag: "Known",
  workspaceId: ws,
  socialAccountId: mastodon,
  platform: "mastodon",
  commenting: "available",
  maxLength: 500,
  ...overrides,
});

const threadFacts = (value: ThreadFactsState = threadKnown()) => Story.provide(ThreadFacts, value);

describe("posting a top-level comment on a post", () => {
  it.effect("writes, claims, attempts before calling, and sends once", () =>
    makeStory().story(
      Story.clock(nowIso),
      ...followed(),
      as(answerer),
      threadFacts(),
      Story.when(CommentOnPost.make({ threadId, text: "First comment!" })),
      Story.replied({ replyId: postCommentId1 }),
      Story.then(
        thread,
        PostCommentWritten.make({
          replyId: postCommentId1,
          workspaceId: ws,
          socialAccountId: mastodon,
          text: "First comment!",
          authorId: userId,
        }),
      ),
      Story.call(Allowance.claim, {
        claimId: `reply:${postCommentId1}`,
        workspaceId: ws,
        at: at(nowIso),
      }),
      Story.succeed(Allowance.claim, {}),
      Story.then(thread, PostCommentAttempted.make({ replyId: postCommentId1 })),
      Story.call(Gate.commentOnPost, {
        socialAccountId: mastodon,
        threadId,
        replyId: postCommentId1,
        startedAt: at(nowIso),
      }),
      Story.succeed(Gate.commentOnPost, {
        _tag: "Sent",
        platformReplyId: "platform-top-1",
        permalink: "https://mastodon.example/statuses/platform-top-1",
      }),
      Story.then(
        thread,
        PostCommentSent.make({
          replyId: postCommentId1,
          platformReplyId: "platform-top-1",
          permalink: "https://mastodon.example/statuses/platform-top-1",
        }),
      ),
    ),
  );

  it.effect("leaves unknown outcome unconfirmed and lets a member confirm it", () =>
    makeStory().story(
      Story.clock(nowIso),
      ...followed(),
      as(answerer),
      threadFacts(),
      Story.when(CommentOnPost.make({ threadId, text: "Ambiguous comment" })),
      Story.then(
        thread,
        PostCommentWritten.make({
          replyId: postCommentId1,
          workspaceId: ws,
          socialAccountId: mastodon,
          text: "Ambiguous comment",
          authorId: userId,
        }),
      ),
      Story.call(Allowance.claim, {
        claimId: `reply:${postCommentId1}`,
        workspaceId: ws,
        at: at(nowIso),
      }),
      Story.succeed(Allowance.claim, {}),
      Story.then(thread, PostCommentAttempted.make({ replyId: postCommentId1 })),
      Story.call(Gate.commentOnPost, {
        socialAccountId: mastodon,
        threadId,
        replyId: postCommentId1,
        startedAt: at(nowIso),
      }),
      Story.succeed(Gate.commentOnPost, { _tag: "Unconfirmed", reason: "noResponse" }),
      Story.then(
        thread,
        PostCommentUnconfirmed.make({ replyId: postCommentId1, reason: "noResponse" }),
      ),
      // While unconfirmed, a second top-level comment is blocked.
      Story.when(CommentOnPost.make({ threadId, text: "Second try" })),
      Story.rejected(ReplyPending.make({ replyId: postCommentId1 })),
      // Settling as not found marks it failed and refunds the allowance.
      Story.when(ConfirmPostComment.make({ threadId, replyId: postCommentId1, found: false })),
      Story.then(thread, PostCommentConfirmed.make({ replyId: postCommentId1, found: false })),
      Story.call(Allowance.release, {
        claimId: `reply:${postCommentId1}`,
        workspaceId: ws,
        at: at(nowIso),
      }),
      Story.succeed(Allowance.release, {}),
      // Settling again is rejected as not unconfirmed.
      Story.when(ConfirmPostComment.make({ threadId, replyId: postCommentId1, found: true })),
      Story.rejected(NotUnconfirmed.make({ status: "Failed" })),
      // Confirming an unknown reply id is rejected.
      Story.when(
        ConfirmPostComment.make({ threadId, replyId: ReplyId.make("missing"), found: true }),
      ),
      Story.rejected(ReplyNotFound.make({ replyId: ReplyId.make("missing") })),
    ),
  );

  it.effect("accepts Facebook HTTPS attachmentUrl and rejects non-Facebook or non-HTTPS", () =>
    makeStory().story(
      Story.clock(nowIso),
      ...followed("facebook", facebook),
      as(answerer),
      threadFacts(
        threadKnown({
          socialAccountId: facebook,
          platform: "facebook",
          maxLength: 8_000,
        }),
      ),
      // HTTP URL is rejected.
      Story.when(
        CommentOnPost.make({
          threadId,
          text: "With photo",
          attachmentUrl: "http://example.com/photo.jpg",
        }),
      ),
      Story.rejected(AttachmentNotSupported.make({ platform: "facebook" })),
      // HTTPS URL on Facebook succeeds.
      Story.when(
        CommentOnPost.make({
          threadId,
          text: "With photo",
          attachmentUrl: "https://cdn.example.com/photo.jpg",
        }),
      ),
      Story.then(
        thread,
        PostCommentWritten.make({
          replyId: postCommentId1,
          workspaceId: ws,
          socialAccountId: facebook,
          text: "With photo",
          authorId: userId,
          attachmentUrl: "https://cdn.example.com/photo.jpg",
        }),
      ),
      Story.call(Allowance.claim, {
        claimId: `reply:${postCommentId1}`,
        workspaceId: ws,
        at: at(nowIso),
      }),
      Story.succeed(Allowance.claim, {}),
      Story.then(thread, PostCommentAttempted.make({ replyId: postCommentId1 })),
      Story.call(Gate.commentOnPost, {
        socialAccountId: facebook,
        threadId,
        replyId: postCommentId1,
        startedAt: at(nowIso),
      }),
      Story.succeed(Gate.commentOnPost, {
        _tag: "Sent",
        platformReplyId: "fb-top-1",
        permalink: null,
      }),
      Story.then(
        thread,
        PostCommentSent.make({
          replyId: postCommentId1,
          platformReplyId: "fb-top-1",
          permalink: null,
        }),
      ),
    ),
  );

  it.effect("refuses empty, too long, unavailable, unauthorized, or wrong-workspace calls", () =>
    makeStory().story(
      Story.clock(nowIso),
      ...followed(),
      as(reader),
      threadFacts(),
      Story.when(CommentOnPost.make({ threadId, text: "Hi" })),
      Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
      as(answerer),
      Story.when(CommentOnPost.make({ threadId, text: "   " })),
      Story.rejected(ReplyEmpty.make()),
      Story.when(CommentOnPost.make({ threadId, text: "x".repeat(501) })),
      Story.rejected(ReplyTooLong.make({ length: 501, maximum: 500 })),
      threadFacts(threadKnown({ commenting: "reconnect" })),
      Story.when(CommentOnPost.make({ threadId, text: "Hi" })),
      Story.rejected(ReplyUnavailable.make({ standing: "reconnect" })),
      threadFacts(),
      Story.when(
        CommentOnPost.make({
          threadId,
          text: "Hi",
          attachmentUrl: "https://cdn.example.com/photo.jpg",
        }),
      ),
      Story.rejected(AttachmentNotSupported.make({ platform: "mastodon" })),
      as(answerer, undefined, otherWs),
      Story.when(CommentOnPost.make({ threadId, text: "Hi" })),
      Story.rejected(ThreadNotFound.make({ threadId })),
    ),
  );
});

describe("Facebook attachmentUrl on ReplyToComment", () => {
  const r1 = ReplyId.make(`${c1}#1`);
  it.effect("accepts HTTPS attachmentUrl on Facebook and rejects on Mastodon", () =>
    makeStory([fact(c1, "Nice post!")]).story(
      Story.clock(nowIso),
      ...followed("facebook", facebook),
      as(answerer),
      facts(known({ platform: "mastodon" })),
      Story.when(
        ReplyToComment.make({
          commentId: c1,
          text: "Here you go",
          attachmentUrl: "https://cdn.example.com/pic.png",
        }),
      ),
      Story.rejected(AttachmentNotSupported.make({ platform: "mastodon" })),
      facts(known({ platform: "facebook", socialAccountId: facebook, maxLength: 8_000 })),
      Story.when(
        ReplyToComment.make({
          commentId: c1,
          text: "Here you go",
          attachmentUrl: "https://cdn.example.com/pic.png",
        }),
      ),
      Story.then(
        comment,
        ReplyWritten.make({
          replyId: r1,
          workspaceId: ws,
          socialAccountId: facebook,
          threadId,
          text: "Here you go",
          authorId: userId,
          automationId: null,
          attachmentUrl: "https://cdn.example.com/pic.png",
        }),
      ),
      Story.call(Allowance.claim, {
        claimId: `reply:${r1}`,
        workspaceId: ws,
        at: at(nowIso),
      }),
      Story.succeed(Allowance.claim, {}),
      Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
      Story.call(Gate.reply, {
        socialAccountId: facebook,
        commentId: c1,
        replyId: r1,
        startedAt: at(nowIso),
      }),
      Story.succeed(Gate.reply, { _tag: "Sent", platformReplyId: "fb-reply-1", permalink: null }),
      Story.then(
        comment,
        ReplySent.make({
          replyId: r1,
          platformReplyId: "fb-reply-1",
          permalink: null,
        }),
      ),
    ),
  );
});

describe("extended thread filters and includeOwn comments", () => {
  it.effect(
    "filters by platform, postId, minComments, since, inboxStatus and lists own replies when requested",
    () =>
      makeStory([
        fact(c1, "First", { writtenAt: at("2026-11-30T12:05:00Z") }),
        fact(c2, "Second", { writtenAt: at("2026-11-30T12:10:00Z") }),
        fact(c3, "Our reply", {
          fromSocialAccount: true,
          parentId: "status-comment-1",
          writtenAt: at("2026-11-30T12:12:00Z"),
        }),
      ]).story(
        Story.clock("2026-11-30T12:30:00Z"),
        ...followed(),
        as(reader),
        Story.query(
          Threads,
          { platform: "mastodon", postId, minComments: 2, inboxStatus: "open" },
          [{ threadId, postId, platformPostId: "status-post-1", comments: 2, openComments: 2 }],
        ),
        Story.query(Threads, { platform: "facebook" }, []),
        Story.query(Threads, { postId: PostId.make("other-post") }, []),
        Story.query(Threads, { minComments: 3 }, []),
        Story.query(Threads, { since: at("2026-11-30T12:09:00Z") }, [{ threadId }]),
        Story.query(Threads, { since: at("2026-11-30T12:11:00Z") }, []),
        Story.query(Threads, { inboxStatus: "archived" }, []),
        Story.query(Comments, { threadId, includeOwn: true }, [
          { commentId: c3, fromSocialAccount: true },
          { commentId: c2, fromSocialAccount: false },
          { commentId: c1, fromSocialAccount: false },
        ]),
        // Archive both comments -> thread becomes archived.
        as(answerer),
        facts(),
        Story.when(ArchiveComment.make({ commentId: c1 })),
        Story.then(
          comment,
          CommentArchived.make({ workspaceId: ws, socialAccountId: mastodon, threadId }),
        ),
        Story.when(ArchiveComment.make({ commentId: c2 })),
        Story.then(
          Comment.ref(c2),
          CommentArchived.make({ workspaceId: ws, socialAccountId: mastodon, threadId }),
        ),
        as(reader),
        Story.query(Threads, { inboxStatus: "open" }, []),
        Story.query(Threads, { inboxStatus: "archived" }, [{ threadId, openComments: 0 }]),
      ),
  );
});
