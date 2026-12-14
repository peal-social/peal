import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { memberInPerson } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { AttachmentNotSupported } from "../Comment/AttachmentNotSupported.rejection.ts";
import { checkText, Reaction } from "../Comment/Comment.aggregate.ts";
import { CommentId } from "../Comment/Comment.id.ts";
import { ThreadNotFound } from "../Comment/Comments.query.ts";
import { NotUnconfirmed, ReplyNotFound } from "../Comment/ConfirmReply.command.ts";
import { ReactionPending } from "../Comment/ReactionPending.rejection.ts";
import { ReactionUnavailable } from "../Comment/ReactionUnavailable.rejection.ts";
import { ReplyId } from "../Comment/Reply.id.ts";
import { blocks, Reply, type ReplyStatus, webAddress } from "../Comment/Reply.ts";
import { ReplyPending, ReplyUnavailable } from "../Comment/ReplyToComment.command.ts";
import { replyInInbox } from "../Permissions.ts";
import { likePostAllowed, Platform } from "../Platform.ts";
import { nextReadOf, putOffFor } from "./Cadence.ts";
import { CloseThread } from "./CloseThread.command.ts";
import { CommentOnPost, PostCommentWritten } from "./CommentOnPost.command.ts";
import { ConfirmPostComment, PostCommentConfirmed } from "./ConfirmPostComment.command.ts";
import {
  EndPostComment,
  PostCommentFailed,
  PostCommentSent,
  PostCommentUnconfirmed,
} from "./EndPostComment.command.ts";
import { EndPostReaction, PostReacted, PostReactionFailed } from "./EndPostReaction.command.ts";
import { EndThread } from "./EndThread.command.ts";
import { CommentsExpired, ExpireComments } from "./ExpireComments.command.ts";
import { ThreadFollowed } from "./FollowThread.command.ts";
import { HandOverPostComment } from "./HandOverPostComment.command.ts";
import { NudgeThread, ThreadNudged } from "./NudgeThread.command.ts";
import { PostReactionRequested, ReactToPost } from "./ReactToPost.command.ts";
import { ReadPutOff, RecordRead, ThreadRead } from "./RecordRead.command.ts";
import { RemoveThread, ThreadRemoved } from "./RemoveThread.command.ts";
import { PostCommentAttempted, StartPostComment } from "./StartPostComment.command.ts";
import { TagThreadAsAd, ThreadMarkedAsAd } from "./TagThreadAsAd.command.ts";
import { ThreadId } from "./Thread.id.ts";
import { EndReason, ThreadEnded } from "./ThreadEnded.event.ts";
import { ThreadFacts } from "./ThreadFacts.context.ts";

/** Whether a thread is still read, and when next; or why it stopped, and when. */
export const Reading = Schema.Union([
  Schema.TaggedStruct("Reading", { nextReadAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Ended", { endedAt: Schema.DateTimeUtc, reason: EndReason }),
]);
export type Reading = typeof Reading.Type;

export const ThreadState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Followed", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    postId: Schema.NullOr(PostId),
    /** Platform post identifier on the network (`ThreadFollowed.platformPostId`). */
    platformPostId: Schema.optionalKey(Schema.String),
    platform: Platform,
    publishedAt: Schema.DateTimeUtc,
    windowEndsAt: Schema.DateTimeUtc,
    reading: Reading,
    lastReadAt: Schema.NullOr(Schema.DateTimeUtc),
    /** When what the platform gave must be read again whole, or forgotten. */
    refreshBy: Schema.NullOr(Schema.DateTimeUtc),
    /** The bound the comments were last forgotten for, so a deadline that fires twice forgets once. */
    expiredFor: Schema.NullOr(Schema.DateTimeUtc),
    /** Every comment a read saw, by Peal's id: what removing the thread removes. */
    comments: Schema.Array(CommentId),
    /** Top-level comments written by the workspace on this post. */
    postComments: Reply.pipe(Schema.Array, Schema.optionalKey),
    /** The last like or unlike action asked on this post; absent until one did. */
    reaction: Schema.optionalKey(Reaction),
    /** True when this thread tracks comments on a paid ad creative. */
    isAd: Schema.optionalKey(Schema.Boolean),
    /** Platform ad identifier when `isAd` is true. */
    adId: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
    /** True when this thread tracks comments on an Instagram Live video (`live_comment`). */
    isLive: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type ThreadState = typeof ThreadState.Type;
export type Followed = Extract<ThreadState, { readonly _tag: "Followed" }>;

const ended = (s: Followed, now: DateTime.Utc, reason: EndReason): Followed => ({
  ...s,
  reading: { _tag: "Ended", endedAt: now, reason },
});

/** The top-level post comment with this id. */
export const postCommentOf = (s: ThreadState, replyId: ReplyId): Reply | undefined =>
  s._tag === "Followed" ? (s.postComments ?? []).find((c) => c.replyId === replyId) : undefined;

const postCommentPending = (s: ThreadState, replyId: ReplyId) => {
  const found = postCommentOf(s, replyId);
  return found !== undefined && found.status._tag === "Pending" ? found.status : undefined;
};

const withPostCommentStatus = (
  s: ThreadState,
  replyId: ReplyId,
  status: ReplyStatus,
): ThreadState =>
  s._tag === "Followed"
    ? {
        ...s,
        postComments: (s.postComments ?? []).map((c) =>
          c.replyId === replyId ? { ...c, status } : c,
        ),
      }
    : s;

const postCommentIdOf = (threadId: ThreadId, n: number): ReplyId =>
  ReplyId.make(`${threadId}#post-${n}`);

/**
 * The comments under one post as it went out on one social account, and the
 * schedule they are read on. What the comments say lives in the comments'
 * store, never here: a thread knows only their ids, when it was read, and
 * whether the read was whole.
 */
export class Thread extends Domain.Aggregate(
  "Thread",
  {
    id: ThreadId,
    state: ThreadState,
    initial: { _tag: "Absent" },
    events: [ThreadFollowed],
    commands: [
      RecordRead,
      NudgeThread,
      CloseThread,
      EndThread,
      ExpireComments,
      RemoveThread,
      TagThreadAsAd,
      CommentOnPost,
      StartPostComment,
      EndPostComment,
      HandOverPostComment,
      ConfirmPostComment,
      ReactToPost,
      EndPostReaction,
    ],
    keyOf: (command) => command.threadId,
    decide: {
      RecordRead: (s, cmd, { now }) => {
        if (s._tag !== "Followed" || s.reading._tag !== "Reading") return [];
        const followed = s;
        return Match.valueTags(cmd.result, {
          Missing: () => [ThreadEnded.make({ reason: "missing" })],
          Unsupported: () => [ThreadEnded.make({ reason: "unsupported" })],
          PutOff: () => [ReadPutOff.make({ nextReadAt: DateTime.addDuration(now, putOffFor) })],
          Read: (result) => {
            const known = new Set<string>(followed.comments);
            const received = result.seen.filter(
              (id, i) => !known.has(id) && result.seen.indexOf(id) === i,
            );
            return [
              ThreadRead.make({
                complete: result.complete,
                received,
                nextReadAt: nextReadOf(followed.publishedAt, now),
                refreshBy: result.complete
                  ? result.refreshBy
                  : (followed.refreshBy ?? result.refreshBy),
              }),
            ];
          },
        });
      },
      NudgeThread: (s, _, { now }) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? [
              ThreadNudged.make({
                workspaceId: s.workspaceId,
                socialAccountId: s.socialAccountId,
                platform: s.platform,
                ...(s.platformPostId === undefined ? {} : { platformPostId: s.platformPostId }),
                nextReadAt: now,
              }),
            ]
          : [],
      CloseThread: (s) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? [ThreadEnded.make({ reason: "window" })]
          : [],
      EndThread: (s, cmd) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? [ThreadEnded.make({ reason: cmd.reason })]
          : [],
      ExpireComments: (s, _, { now }) =>
        s._tag === "Followed" &&
        s.refreshBy !== null &&
        DateTime.toEpochMillis(s.refreshBy) <= DateTime.toEpochMillis(now) &&
        (s.expiredFor === null ||
          DateTime.toEpochMillis(s.expiredFor) !== DateTime.toEpochMillis(s.refreshBy))
          ? [CommentsExpired.make({ refreshBy: s.refreshBy })]
          : [],
      RemoveThread: (s) =>
        s._tag === "Followed" && s.reading._tag === "Ended"
          ? [ThreadRemoved.make({ socialAccountId: s.socialAccountId, comments: s.comments })]
          : [],
      CommentOnPost: Effect.fn(function* (s, cmd) {
        const facts = yield* ThreadFacts;
        const actor = yield* memberActing(replyInInbox);
        if (s._tag !== "Followed" || facts._tag !== "Known")
          return yield* ThreadNotFound.make({ threadId: cmd.threadId });
        if (actor._tag !== "Member" || actor.workspaceId !== s.workspaceId)
          return yield* ThreadNotFound.make({ threadId: cmd.threadId });
        if (facts.platform === "youtube") {
          yield* memberInPerson(replyInInbox, s.workspaceId);
        }
        if (facts.commenting !== "available")
          return yield* ReplyUnavailable.make({ standing: facts.commenting });
        const refused = checkText(cmd.text, facts.maxLength);
        if (refused !== undefined) return yield* refused;
        if (
          cmd.attachmentUrl !== undefined &&
          (facts.platform !== "facebook" || !/^https:\/\/[^\s]+$/u.test(cmd.attachmentUrl))
        ) {
          return yield* AttachmentNotSupported.make({ platform: facts.platform });
        }
        const waiting = (s.postComments ?? []).find(blocks);
        if (waiting !== undefined) return yield* ReplyPending.make({ replyId: waiting.replyId });

        return [
          PostCommentWritten.make({
            replyId: postCommentIdOf(cmd.threadId, (s.postComments ?? []).length + 1),
            workspaceId: s.workspaceId,
            socialAccountId: s.socialAccountId,
            text: cmd.text,
            authorId: actor.via?._tag === "ApiKey" ? null : actor.userId,
            ...(cmd.attachmentUrl === undefined ? {} : { attachmentUrl: cmd.attachmentUrl }),
          }),
        ];
      }),
      StartPostComment: (s, cmd) => {
        const status = postCommentPending(s, cmd.replyId);
        return status !== undefined && status.attemptedAt === null
          ? [PostCommentAttempted.make({ replyId: cmd.replyId })]
          : [];
      },
      EndPostComment: (s, cmd) => {
        if (postCommentPending(s, cmd.replyId) === undefined) return [];
        return Match.valueTags(cmd.outcome, {
          Sent: (outcome) => [
            PostCommentSent.make({
              replyId: cmd.replyId,
              platformReplyId: outcome.platformReplyId,
              permalink: webAddress(outcome.permalink),
            }),
          ],
          Failed: (outcome) => [
            PostCommentFailed.make({ replyId: cmd.replyId, reason: outcome.reason }),
          ],
          Unconfirmed: (outcome) => [
            PostCommentUnconfirmed.make({ replyId: cmd.replyId, reason: outcome.reason }),
          ],
        });
      },
      HandOverPostComment: (s, cmd) => {
        const status = postCommentPending(s, cmd.replyId);
        return status !== undefined && status.attemptedAt === null
          ? [PostCommentFailed.make({ replyId: cmd.replyId, reason: "stranded" })]
          : [];
      },
      TagThreadAsAd: (s, cmd) => {
        if (s._tag !== "Followed") return [];
        if (s.isAd === true && s.adId === cmd.adId) return [];
        return [ThreadMarkedAsAd.make({ adId: cmd.adId })];
      },
      ConfirmPostComment: Effect.fn(function* (s, cmd) {
        const actor = yield* memberActing(replyInInbox);
        if (s._tag !== "Followed" || actor._tag !== "Member" || actor.workspaceId !== s.workspaceId)
          return yield* ThreadNotFound.make({ threadId: cmd.threadId });
        const found = postCommentOf(s, cmd.replyId);
        if (found === undefined) return yield* ReplyNotFound.make({ replyId: cmd.replyId });
        if (found.status._tag !== "Unconfirmed")
          return yield* NotUnconfirmed.make({ status: found.status._tag });

        return [PostCommentConfirmed.make({ replyId: cmd.replyId, found: cmd.found })];
      }),
      ReactToPost: Effect.fn(function* (s, cmd) {
        const facts = yield* ThreadFacts;
        const actor = yield* memberActing(replyInInbox);
        if (
          s._tag !== "Followed" ||
          facts._tag !== "Known" ||
          actor._tag !== "Member" ||
          actor.workspaceId !== s.workspaceId ||
          actor.workspaceId !== facts.workspaceId
        ) {
          return yield* ThreadNotFound.make({ threadId: cmd.threadId });
        }
        if (!likePostAllowed(facts.platform))
          return yield* ReactionUnavailable.make({ standing: "unsupported" });
        const liking = facts.liking ?? facts.commenting;
        if (liking !== "available") return yield* ReactionUnavailable.make({ standing: liking });
        const last = s.reaction;
        if (last?.status._tag === "Pending") {
          return last.action === cmd.action
            ? []
            : yield* ReactionPending.make({ action: last.action });
        }

        if (
          (cmd.action === "like" && last?.status._tag === "Done" && last.action === "like") ||
          (cmd.action === "unlike" && last?.status._tag === "Done" && last.action === "unlike")
        ) {
          return [];
        }
        return [
          PostReactionRequested.make({
            action: cmd.action,
            workspaceId: s.workspaceId,
            socialAccountId: s.socialAccountId,
          }),
        ];
      }),
      EndPostReaction: (s, cmd) => {
        if (s._tag !== "Followed") return [];
        const last = s.reaction;
        if (last?.status._tag !== "Pending" || last.action !== cmd.action) return [];
        return cmd.outcome._tag === "Done"
          ? [PostReacted.make({ action: cmd.action })]
          : [PostReactionFailed.make({ action: cmd.action, reason: cmd.outcome.reason })];
      },
    },
    evolve: {
      ThreadFollowed: (_, e) => ({
        _tag: "Followed" as const,
        workspaceId: e.workspaceId,
        socialAccountId: e.socialAccountId,
        postId: e.postId,
        platformPostId: e.platformPostId,
        platform: e.platform,
        publishedAt: e.publishedAt,
        windowEndsAt: e.windowEndsAt,
        reading: { _tag: "Reading" as const, nextReadAt: e.nextReadAt },
        lastReadAt: null,
        refreshBy: null,
        expiredFor: null,
        comments: [],
        ...(e.isAd === undefined ? {} : { isAd: e.isAd }),
        ...(e.adId === undefined ? {} : { adId: e.adId }),
        ...(e.isLive === undefined ? {} : { isLive: e.isLive }),
      }),
      ThreadMarkedAsAd: (s, e) => (s._tag === "Followed" ? { ...s, isAd: true, adId: e.adId } : s),
      ThreadRead: (s, e, { at }) =>
        s._tag === "Followed"
          ? {
              ...s,
              reading:
                s.reading._tag === "Reading"
                  ? { _tag: "Reading" as const, nextReadAt: e.nextReadAt }
                  : s.reading,
              lastReadAt: at,
              refreshBy: e.refreshBy,
              comments: [...s.comments, ...e.received],
            }
          : s,
      ReadPutOff: (s, e) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? { ...s, reading: { _tag: "Reading" as const, nextReadAt: e.nextReadAt } }
          : s,
      ThreadNudged: (s, e) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? { ...s, reading: { _tag: "Reading" as const, nextReadAt: e.nextReadAt } }
          : s,
      ThreadEnded: (s, e, { at }) => (s._tag === "Followed" ? ended(s, at, e.reason) : s),
      CommentsExpired: (s, e) => (s._tag === "Followed" ? { ...s, expiredFor: e.refreshBy } : s),
      ThreadRemoved: () => ({ _tag: "Absent" as const }),
      PostCommentWritten: (s, e, { at }) =>
        s._tag === "Followed"
          ? {
              ...s,
              postComments: [
                ...(s.postComments ?? []),
                {
                  replyId: e.replyId,
                  text: e.text,
                  authorId: e.authorId,
                  automationId: null,
                  writtenAt: at,
                  status: { _tag: "Pending" as const, attemptedAt: null },
                },
              ],
            }
          : s,
      PostCommentAttempted: (s, e, { at }) =>
        withPostCommentStatus(s, e.replyId, { _tag: "Pending", attemptedAt: at }),
      PostCommentSent: (s, e, { at }) =>
        withPostCommentStatus(s, e.replyId, {
          _tag: "Sent",
          at,
          platformReplyId: e.platformReplyId,
          permalink: e.permalink,
        }),
      PostCommentFailed: (s, e, { at }) =>
        withPostCommentStatus(s, e.replyId, { _tag: "Failed", at, reason: e.reason }),
      PostCommentUnconfirmed: (s, e, { at }) =>
        withPostCommentStatus(s, e.replyId, { _tag: "Unconfirmed", at, reason: e.reason }),
      PostReactionRequested: (s, e) =>
        s._tag === "Followed"
          ? { ...s, reaction: { action: e.action, status: { _tag: "Pending" as const } } }
          : s,
      PostReacted: (s, e, { at }) =>
        s._tag === "Followed"
          ? { ...s, reaction: { action: e.action, status: { _tag: "Done" as const, at } } }
          : s,
      PostReactionFailed: (s, e, { at }) =>
        s._tag === "Followed"
          ? {
              ...s,
              reaction: {
                action: e.action,
                status: { _tag: "Failed" as const, at, reason: e.reason },
              },
            }
          : s,
      PostCommentConfirmed: (s, e, { at }) =>
        withPostCommentStatus(
          s,
          e.replyId,
          e.found
            ? { _tag: "Sent", at, platformReplyId: null, permalink: null }
            : { _tag: "Failed", at, reason: "notSent" },
        ),
    },
    reply: {
      RecordRead: (s) => ({ kept: s._tag === "Followed" && s.reading._tag === "Reading" }),
      CommentOnPost: (s) => ({
        replyId:
          s._tag === "Followed" && (s.postComments?.length ?? 0) > 0
            ? s.postComments![s.postComments!.length - 1]!.replyId
            : ReplyId.make(""),
      }),
      StartPostComment: (s, events) => {
        const attempted = events.find((e) => e._tag === "PostCommentAttempted");
        const found = attempted === undefined ? undefined : postCommentOf(s, attempted.replyId);
        return {
          call:
            s._tag === "Followed" &&
            found !== undefined &&
            found.status._tag === "Pending" &&
            found.status.attemptedAt !== null
              ? {
                  _tag: "Send" as const,
                  socialAccountId: s.socialAccountId,
                  startedAt: found.status.attemptedAt,
                }
              : { _tag: "Stop" as const },
        };
      },
    },
  },
  {
    description:
      "The comments under one post on one account: when they are read, and until when they are kept.",
  },
) {}
