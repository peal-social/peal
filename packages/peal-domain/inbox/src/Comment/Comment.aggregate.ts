import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { memberInPerson } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { MessagesOff } from "../Conversation/MessagesOff.rejection.ts";
import { messagesActing } from "../Conversation/Messaging.ts";
import { replyInInbox, sendMessages } from "../Permissions.ts";
import {
  likeCommentAllowed,
  moderationAllowed,
  ModerationAction,
  PinAction,
  pinAllowed,
  privateRepliesAllowed,
  privateReplyWindow,
  ReactionAction,
  type YouTubeModerationStatus,
} from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { ArchiveComment, CommentArchived } from "./ArchiveComment.command.ts";
import { AttachmentNotSupported } from "./AttachmentNotSupported.rejection.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { ConfirmPrivateReply, PrivateReplyConfirmed } from "./ConfirmPrivateReply.command.ts";
import {
  ConfirmReply,
  NotUnconfirmed,
  ReplyConfirmed,
  ReplyNotFound,
} from "./ConfirmReply.command.ts";
import {
  CommentReacted,
  CommentReactionFailed,
  EndCommentReaction,
} from "./EndCommentReaction.command.ts";
import { CommentModerated, EndModeration, ModerationFailed } from "./EndModeration.command.ts";
import { CommentPinFailed, CommentPinned, EndPin } from "./EndPin.command.ts";
import {
  EndPrivateReply,
  PrivateReplySent,
  PrivateReplyUnconfirmed,
} from "./EndPrivateReply.command.ts";
import { EndReply, ReplySent, ReplyUnconfirmed } from "./EndReply.command.ts";
import { Facts } from "./Facts.context.ts";
import { HandOverPrivateReply } from "./HandOverPrivateReply.command.ts";
import { HandOverReply } from "./HandOverReply.command.ts";
import {
  ModerateComment,
  ModerationPending,
  ModerationRequested,
  ModerationUnavailable,
} from "./ModerateComment.command.ts";
import { CommentOpened, OpenComment } from "./OpenComment.command.ts";
import { CommentPinRequested, PinComment } from "./PinComment.command.ts";
import { PinPending } from "./PinPending.rejection.ts";
import { PinUnavailable } from "./PinUnavailable.rejection.ts";
import { PrivateReplyFailed } from "./PrivateReplyFailed.event.ts";
import { ReactionPending } from "./ReactionPending.rejection.ts";
import { ReactionUnavailable } from "./ReactionUnavailable.rejection.ts";
import { CommentReactionRequested, ReactToComment } from "./ReactToComment.command.ts";
import { privateReplyIdOf, ReplyId, replyIdOf } from "./Reply.id.ts";
import {
  blocks,
  FailureReason,
  maxReplyLength,
  Reply,
  type ReplyStatus,
  webAddress,
} from "./Reply.ts";
import { ReplyEmpty } from "./ReplyEmpty.rejection.ts";
import { ReplyFailed } from "./ReplyFailed.event.ts";
import {
  PrivateReplyExists,
  PrivateReplyNotPossible,
  PrivateReplyUnavailable,
  PrivateReplyWritten,
  ReplyPrivately,
} from "./ReplyPrivately.command.ts";
import {
  CommentGone,
  ReplyPending,
  ReplyToComment,
  ReplyUnavailable,
} from "./ReplyToComment.command.ts";
import { ReplyTooLong } from "./ReplyTooLong.rejection.ts";
import { ReplyWritten } from "./ReplyWritten.event.ts";
import { PrivateReplyAttempted, StartPrivateReply } from "./StartPrivateReply.command.ts";
import { ReplyAttempted, StartReply } from "./StartReply.command.ts";
import { WriteAutomatedPublicReply } from "./WriteAutomatedPublicReply.command.ts";

const ActionStatus = Schema.Union([
  Schema.TaggedStruct("Pending", {}),
  Schema.TaggedStruct("Done", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Failed", { at: Schema.DateTimeUtc, reason: FailureReason }),
]);

/**
 * The last action a member asked of the platform about the comment: on its
 * way, done, or refused and why.
 */
export const Moderation = Schema.Struct({
  action: ModerationAction,
  status: ActionStatus,
});
export type Moderation = typeof Moderation.Type;

export const Reaction = Schema.Struct({
  action: ReactionAction,
  status: ActionStatus,
});
export type Reaction = typeof Reaction.Type;

export const Pin = Schema.Struct({
  action: PinAction,
  status: ActionStatus,
});
export type Pin = typeof Pin.Type;

/**
 * What the workspace decided about one comment: whether it is archived,
 * the replies it sent, the last moderation action, and the last like/unlike action.
 */
export const CommentState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    threadId: ThreadId,
    archived: Schema.Boolean,
    replies: Schema.Array(Reply),
    /** The private replies to the comment's author: one a comment, unless it failed. */
    privateReplies: Schema.Array(Reply),
    /** The last hide, show again, delete, or moderation status a member asked for; absent until one did. */
    moderation: Schema.optionalKey(Moderation),
    /** The last like or unlike a member asked for; absent until one did. */
    reaction: Schema.optionalKey(Reaction),
    /** The last pin or unpin a member asked for; absent until one did. */
    pin: Schema.optionalKey(Pin),
  }),
]);
export type CommentState = typeof CommentState.Type;
type Known = Extract<CommentState, { readonly _tag: "Known" }>;

/** The reply on its way or in doubt, if one is: no other may start meanwhile. */
export const blocking = (s: CommentState): Reply | undefined =>
  s._tag === "Known" ? s.replies.find(blocks) : undefined;

/** The reply with this id. */
export const replyOf = (s: CommentState, replyId: ReplyId): Reply | undefined =>
  s._tag === "Known" ? s.replies.find((reply) => reply.replyId === replyId) : undefined;

/** Whether the comment is answered: a reply went out, or may have. */
export const answered = (s: CommentState): boolean =>
  s._tag === "Known" && s.replies.some((reply) => reply.status._tag !== "Failed");

/** The text of a reply as the inbox checks it: what is left once spaces at either end are cut. */
export const checkText = (text: string, maxLength: number | null) => {
  const length = text.length;
  if (text.trim() === "") return ReplyEmpty.make();
  if (length > maxReplyLength) return ReplyTooLong.make({ length, maximum: maxReplyLength });
  if (maxLength !== null && length > maxLength)
    return ReplyTooLong.make({ length, maximum: maxLength });
  return undefined;
};

const withStatus = (
  s: CommentState,
  replyId: ReplyId,
  status: (reply: Reply) => ReplyStatus,
): CommentState =>
  s._tag === "Known"
    ? {
        ...s,
        replies: s.replies.map((reply) =>
          reply.replyId === replyId ? { ...reply, status: status(reply) } : reply,
        ),
      }
    : s;

const pending = (s: CommentState, replyId: ReplyId) => {
  const reply = replyOf(s, replyId);
  return reply !== undefined && reply.status._tag === "Pending" ? reply.status : undefined;
};

/** How each event changes a comment, shared by the aggregate and the views that read it. */
export const fold = {
  ReplyWritten: (s: CommentState, e: ReplyWritten, at: DateTime.Utc): CommentState => {
    const reply: Reply = {
      replyId: e.replyId,
      text: e.text,
      authorId: e.authorId,
      automationId: e.automationId,
      writtenAt: at,
      status: { _tag: "Pending", attemptedAt: null },
    };
    return s._tag === "Known"
      ? { ...s, replies: [...s.replies, reply] }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          threadId: e.threadId,
          archived: false,
          replies: [reply],
          privateReplies: [],
        };
  },
  ReplyAttempted: (s: CommentState, e: ReplyAttempted, at: DateTime.Utc): CommentState =>
    withStatus(s, e.replyId, () => ({ _tag: "Pending", attemptedAt: at })),
  ReplySent: (s: CommentState, e: ReplySent, at: DateTime.Utc): CommentState =>
    withStatus(s, e.replyId, () => ({
      _tag: "Sent",
      at,
      platformReplyId: e.platformReplyId,
      permalink: e.permalink,
    })),
  ReplyFailed: (s: CommentState, e: ReplyFailed, at: DateTime.Utc): CommentState =>
    withStatus(s, e.replyId, () => ({ _tag: "Failed", at, reason: e.reason })),
  ReplyUnconfirmed: (s: CommentState, e: ReplyUnconfirmed, at: DateTime.Utc): CommentState =>
    withStatus(s, e.replyId, () => ({ _tag: "Unconfirmed", at, reason: e.reason })),
  ReplyConfirmed: (s: CommentState, e: ReplyConfirmed, at: DateTime.Utc): CommentState =>
    withStatus(s, e.replyId, () =>
      e.found
        ? { _tag: "Sent", at, platformReplyId: null, permalink: null }
        : { _tag: "Failed", at, reason: "notSent" },
    ),
  CommentArchived: (s: CommentState, e: CommentArchived): CommentState =>
    s._tag === "Known"
      ? { ...s, archived: true }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          threadId: e.threadId,
          archived: true,
          replies: [],
          privateReplies: [],
        },
  CommentOpened: (s: CommentState): CommentState =>
    s._tag === "Known" ? { ...s, archived: false } : s,
  ModerationRequested: (s: CommentState, e: ModerationRequested): CommentState => {
    const moderation: Moderation = { action: e.action, status: { _tag: "Pending" } };
    return s._tag === "Known"
      ? { ...s, moderation }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          threadId: e.threadId,
          archived: false,
          replies: [],
          privateReplies: [],
          moderation,
        };
  },
  CommentModerated: (s: CommentState, e: CommentModerated, at: DateTime.Utc): CommentState =>
    s._tag === "Known"
      ? { ...s, moderation: { action: e.action, status: { _tag: "Done", at } } }
      : s,
  ModerationFailed: (s: CommentState, e: ModerationFailed, at: DateTime.Utc): CommentState =>
    s._tag === "Known"
      ? { ...s, moderation: { action: e.action, status: { _tag: "Failed", at, reason: e.reason } } }
      : s,
  CommentReactionRequested: (s: CommentState, e: CommentReactionRequested): CommentState =>
    s._tag === "Known"
      ? { ...s, reaction: { action: e.action, status: { _tag: "Pending" } } }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          threadId: e.threadId,
          archived: false,
          replies: [],
          privateReplies: [],
          reaction: { action: e.action, status: { _tag: "Pending" } },
        },
  CommentReacted: (s: CommentState, e: CommentReacted, at: DateTime.Utc): CommentState =>
    s._tag === "Known" ? { ...s, reaction: { action: e.action, status: { _tag: "Done", at } } } : s,
  CommentReactionFailed: (
    s: CommentState,
    e: CommentReactionFailed,
    at: DateTime.Utc,
  ): CommentState =>
    s._tag === "Known"
      ? { ...s, reaction: { action: e.action, status: { _tag: "Failed", at, reason: e.reason } } }
      : s,
  CommentPinRequested: (s: CommentState, e: CommentPinRequested): CommentState =>
    s._tag === "Known"
      ? { ...s, pin: { action: e.action, status: { _tag: "Pending" } } }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          threadId: e.threadId,
          archived: false,
          replies: [],
          privateReplies: [],
          pin: { action: e.action, status: { _tag: "Pending" } },
        },
  CommentPinned: (s: CommentState, e: CommentPinned, at: DateTime.Utc): CommentState =>
    s._tag === "Known" ? { ...s, pin: { action: e.action, status: { _tag: "Done", at } } } : s,
  CommentPinFailed: (s: CommentState, e: CommentPinFailed, at: DateTime.Utc): CommentState =>
    s._tag === "Known"
      ? { ...s, pin: { action: e.action, status: { _tag: "Failed", at, reason: e.reason } } }
      : s,
};

/** Whether the platform shows the comment as the members last left it: hidden, or deleted. */
export const moderatedAs = (s: CommentState): "hidden" | "deleted" | null => {
  if (s._tag !== "Known" || s.moderation === undefined || s.moderation.status._tag !== "Done")
    return null;
  if (s.moderation.action === "delete") return "deleted";
  if (
    s.moderation.action === "hide" ||
    s.moderation.action === "reject" ||
    s.moderation.action === "holdForReview"
  )
    return "hidden";
  return null;
};

/** Explicit YouTube moderation status when one was set and succeeded; null otherwise. */
export const youtubeModerationStatusOf = (s: CommentState): YouTubeModerationStatus | null => {
  if (s._tag !== "Known" || s.moderation === undefined || s.moderation.status._tag !== "Done")
    return null;
  return Match.value(s.moderation.action).pipe(
    Match.withReturnType<YouTubeModerationStatus | null>(),
    Match.literals({
      publish: () => "published",
      holdForReview: () => "heldForReview",
      reject: () => "rejected",
    }),
    Match.orElse(() => null),
  );
};

/** Whether the connected account currently likes this comment (based on completed reaction events). */
export const likedAs = (s: CommentState): boolean =>
  s._tag === "Known" &&
  s.reaction !== undefined &&
  s.reaction.status._tag === "Done" &&
  s.reaction.action === "like";

/** Whether the comment is currently pinned (based on completed pin events). */
export const pinnedAs = (s: CommentState): boolean =>
  s._tag === "Known" &&
  s.pin !== undefined &&
  s.pin.status._tag === "Done" &&
  s.pin.action === "pin";

const withPrivateStatus = (s: CommentState, replyId: ReplyId, status: ReplyStatus): CommentState =>
  s._tag === "Known"
    ? {
        ...s,
        privateReplies: s.privateReplies.map((reply) =>
          reply.replyId === replyId ? { ...reply, status } : reply,
        ),
      }
    : s;

/** The private reply with this id. */
export const privateReplyOf = (s: CommentState, replyId: ReplyId): Reply | undefined =>
  s._tag === "Known" ? s.privateReplies.find((reply) => reply.replyId === replyId) : undefined;

/** Whether the comment already has a private reply sent, pending, or unconfirmed. */
export const privateAnswered = (s: CommentState): boolean =>
  s._tag === "Known" && s.privateReplies.some((reply) => reply.status._tag !== "Failed");

const privatePending = (s: CommentState, replyId: ReplyId) => {
  const reply = privateReplyOf(s, replyId);
  return reply !== undefined && reply.status._tag === "Pending" ? reply.status : undefined;
};

/** How each private reply's event changes a comment, shared by the aggregate and its member view. */
export const privateFold = {
  PrivateReplyWritten: (
    s: CommentState,
    e: PrivateReplyWritten,
    at: DateTime.Utc,
  ): CommentState => {
    const reply: Reply = {
      replyId: e.replyId,
      text: e.text,
      authorId: e.authorId,
      automationId: e.automationId ?? null,
      ...(e.followUpReplyText === undefined ? {} : { followUpReplyText: e.followUpReplyText }),
      writtenAt: at,
      status: { _tag: "Pending", attemptedAt: null },
    };
    return s._tag === "Known"
      ? { ...s, privateReplies: [...s.privateReplies, reply] }
      : {
          _tag: "Known",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          threadId: e.threadId,
          archived: false,
          replies: [],
          privateReplies: [reply],
        };
  },
  PrivateReplyAttempted: (
    s: CommentState,
    e: PrivateReplyAttempted,
    at: DateTime.Utc,
  ): CommentState => withPrivateStatus(s, e.replyId, { _tag: "Pending", attemptedAt: at }),
  PrivateReplySent: (s: CommentState, e: PrivateReplySent, at: DateTime.Utc): CommentState =>
    withPrivateStatus(s, e.replyId, {
      _tag: "Sent",
      at,
      platformReplyId: e.platformMessageId,
      permalink: null,
    }),
  PrivateReplyFailed: (s: CommentState, e: PrivateReplyFailed, at: DateTime.Utc): CommentState =>
    withPrivateStatus(s, e.replyId, { _tag: "Failed", at, reason: e.reason }),
  PrivateReplyUnconfirmed: (
    s: CommentState,
    e: PrivateReplyUnconfirmed,
    at: DateTime.Utc,
  ): CommentState => withPrivateStatus(s, e.replyId, { _tag: "Unconfirmed", at, reason: e.reason }),
  PrivateReplyConfirmed: (
    s: CommentState,
    e: PrivateReplyConfirmed,
    at: DateTime.Utc,
  ): CommentState =>
    withPrivateStatus(
      s,
      e.replyId,
      e.found
        ? { _tag: "Sent", at, platformReplyId: null, permalink: null }
        : { _tag: "Failed", at, reason: "notSent" },
    ),
};

/** The most a private reply holds: Instagram takes 1,000 UTF-8 bytes, Messenger 2,000 characters. */
export const privateReplyRefusal = (text: string, platform: string) => {
  const empty = checkText(text, null);
  if (empty !== undefined) return empty;
  if (platform === "instagram") {
    const bytes = new TextEncoder().encode(text).length;
    return bytes > 1_000 ? ReplyTooLong.make({ length: bytes, maximum: 1000 }) : undefined;
  }
  return text.length > 2_000
    ? ReplyTooLong.make({ length: text.length, maximum: 2000 })
    : undefined;
};

/** The comment of the caller's workspace, when the actor may act in it; CommentNotFound for another's. */
const ownComment = Effect.fn(function* (workspaceId: WorkspaceId, commentId: CommentId) {
  const actor = yield* memberActing(replyInInbox);
  if (actor._tag !== "Member" || actor.workspaceId !== workspaceId)
    return yield* CommentNotFound.make({ commentId });

  return actor;
});

/**
 * One comment, as the workspace dealt with it: its replies (one on its way
 * or in doubt at a time, each sent once) and whether it is archived.
 */
export class Comment extends Domain.Aggregate(
  "Comment",
  {
    id: CommentId,
    state: CommentState,
    initial: { _tag: "Absent" },
    commands: [
      ReplyToComment,
      StartReply,
      EndReply,
      HandOverReply,
      ConfirmReply,
      ArchiveComment,
      OpenComment,
      ReplyPrivately,
      StartPrivateReply,
      EndPrivateReply,
      HandOverPrivateReply,
      ConfirmPrivateReply,
      WriteAutomatedPublicReply,
      ModerateComment,
      EndModeration,
      ReactToComment,
      EndCommentReaction,
      PinComment,
      EndPin,
    ],
    keyOf: (command) => command.commentId,
    decide: {
      ReplyToComment: Effect.fn(function* (s, cmd) {
        const facts = yield* Facts;
        yield* memberActing(replyInInbox);
        if (facts._tag !== "Known")
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        const actor = yield* ownComment(facts.workspaceId, cmd.commentId);
        if (facts.platform === "youtube") {
          yield* memberInPerson(replyInInbox, facts.workspaceId);
        }
        if (!facts.shown) return yield* CommentGone.make({ commentId: cmd.commentId });
        if (facts.replying !== "available")
          return yield* ReplyUnavailable.make({ standing: facts.replying });
        const refused = checkText(cmd.text, facts.maxLength);
        if (refused !== undefined) return yield* refused;
        if (
          cmd.attachmentUrl !== undefined &&
          (facts.platform !== "facebook" || !/^https:\/\/[^\s]+$/u.test(cmd.attachmentUrl))
        ) {
          return yield* AttachmentNotSupported.make({ platform: facts.platform });
        }
        const waiting = blocking(s);
        if (waiting !== undefined) return yield* ReplyPending.make({ replyId: waiting.replyId });

        return [
          ReplyWritten.make({
            replyId: replyIdOf(cmd.commentId, s._tag === "Known" ? s.replies.length + 1 : 1),
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            threadId: facts.threadId,
            text: cmd.text,
            authorId: actor.via?._tag === "ApiKey" ? null : actor.userId,
            automationId: null,
            ...(cmd.attachmentUrl === undefined ? {} : { attachmentUrl: cmd.attachmentUrl }),
          }),
        ];
      }),
      StartReply: (s, cmd) => {
        const status = pending(s, cmd.replyId);
        return status !== undefined && status.attemptedAt === null
          ? [ReplyAttempted.make({ replyId: cmd.replyId })]
          : [];
      },
      EndReply: (s, cmd) => {
        if (pending(s, cmd.replyId) === undefined) return [];
        return Match.valueTags(cmd.outcome, {
          Sent: (outcome) => [
            ReplySent.make({
              replyId: cmd.replyId,
              platformReplyId: outcome.platformReplyId,
              permalink: webAddress(outcome.permalink),
            }),
          ],
          Failed: (outcome) => [ReplyFailed.make({ replyId: cmd.replyId, reason: outcome.reason })],
          Unconfirmed: (outcome) => [
            ReplyUnconfirmed.make({ replyId: cmd.replyId, reason: outcome.reason }),
          ],
        });
      },
      HandOverReply: (s, cmd) => {
        const status = pending(s, cmd.replyId);
        return status !== undefined && status.attemptedAt === null
          ? [ReplyFailed.make({ replyId: cmd.replyId, reason: "stranded" })]
          : [];
      },
      ConfirmReply: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Known") {
          yield* memberActing(replyInInbox);
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        }
        yield* ownComment(s.workspaceId, cmd.commentId);
        const reply = replyOf(s, cmd.replyId);
        if (reply === undefined) return yield* ReplyNotFound.make({ replyId: cmd.replyId });
        if (reply.status._tag !== "Unconfirmed")
          return yield* NotUnconfirmed.make({ status: reply.status._tag });

        return [ReplyConfirmed.make({ replyId: cmd.replyId, found: cmd.found })];
      }),
      ArchiveComment: Effect.fn(function* (s, cmd) {
        const facts = yield* Facts;
        yield* memberActing(replyInInbox);
        let where: Pick<Known, "workspaceId" | "socialAccountId" | "threadId"> | undefined;
        if (s._tag === "Known") {
          where = s;
        } else if (facts._tag === "Known") {
          where = facts;
        }
        if (where === undefined) return yield* CommentNotFound.make({ commentId: cmd.commentId });
        yield* ownComment(where.workspaceId, cmd.commentId);

        if (s._tag === "Known" && s.archived) return [];
        return [
          CommentArchived.make({
            workspaceId: where.workspaceId,
            socialAccountId: where.socialAccountId,
            threadId: where.threadId,
          }),
        ];
      }),
      OpenComment: Effect.fn(function* (s, cmd) {
        const facts = yield* Facts;
        yield* memberActing(replyInInbox);
        let workspaceId: Known["workspaceId"] | undefined;
        if (s._tag === "Known") {
          workspaceId = s.workspaceId;
        } else if (facts._tag === "Known") {
          workspaceId = facts.workspaceId;
        }
        if (workspaceId === undefined)
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        yield* ownComment(workspaceId, cmd.commentId);

        return s._tag === "Known" && s.archived ? [CommentOpened.make()] : [];
      }),
      ReplyPrivately: Effect.fn(function* (s, cmd, { now }) {
        const facts = yield* Facts;
        yield* memberActing(sendMessages);
        if (facts._tag !== "Known")
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        const actor = yield* messagesActing(sendMessages, undefined, facts.applications);
        if (actor._tag !== "Member" || actor.workspaceId !== facts.workspaceId) {
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        }
        if (facts.fromSocialAccount)
          return yield* PrivateReplyNotPossible.make({ reason: "ownComment" });
        if (!facts.shown) return yield* PrivateReplyNotPossible.make({ reason: "gone" });
        if (
          DateTime.toEpochMillis(DateTime.addDuration(facts.writtenAt, privateReplyWindow)) <=
          DateTime.toEpochMillis(now)
        ) {
          return yield* PrivateReplyNotPossible.make({ reason: "tooOld" });
        }
        if (!facts.messagesOn) return yield* MessagesOff.make();
        if (!privateRepliesAllowed(facts.platform))
          return yield* PrivateReplyUnavailable.make({ standing: "unsupported" });
        if (facts.privateReplying !== "available") {
          return yield* PrivateReplyUnavailable.make({ standing: facts.privateReplying });
        }
        const refused = privateReplyRefusal(cmd.text, facts.platform);
        if (refused !== undefined) return yield* refused;
        const held =
          s._tag === "Known"
            ? s.privateReplies.find((reply) => reply.status._tag !== "Failed")
            : undefined;
        if (held !== undefined) return yield* PrivateReplyExists.make({ replyId: held.replyId });

        return [
          PrivateReplyWritten.make({
            replyId: privateReplyIdOf(
              cmd.commentId,
              s._tag === "Known" ? s.privateReplies.length + 1 : 1,
            ),
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            threadId: facts.threadId,
            text: cmd.text,
            authorId: actor.via?._tag === "ApiKey" ? null : actor.userId,
          }),
        ];
      }),
      WriteAutomatedPublicReply: (s, cmd) => {
        if (s._tag !== "Known") return [];
        const priv = privateReplyOf(s, cmd.sourcePrivateReplyId);
        if (
          priv === undefined ||
          priv.status._tag !== "Sent" ||
          priv.automationId !== cmd.automationId ||
          priv.followUpReplyText === undefined
        ) {
          return [];
        }
        if (answered(s) || blocking(s) !== undefined) return [];
        return [
          ReplyWritten.make({
            replyId: replyIdOf(cmd.commentId, s.replies.length + 1),
            workspaceId: s.workspaceId,
            socialAccountId: s.socialAccountId,
            threadId: s.threadId,
            text: priv.followUpReplyText,
            authorId: priv.authorId,
            automationId: cmd.automationId,
          }),
        ];
      },
      ModerateComment: Effect.fn(function* (s, cmd) {
        const facts = yield* Facts;
        yield* memberActing(replyInInbox);
        if (facts._tag !== "Known")
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        yield* ownComment(facts.workspaceId, cmd.commentId);
        if (facts.platform === "youtube") {
          yield* memberInPerson(replyInInbox, facts.workspaceId);
        }
        const now = moderatedAs(s);
        if (now === "deleted" || !facts.shown)
          return yield* CommentGone.make({ commentId: cmd.commentId });
        if (!moderationAllowed(facts.platform, cmd.action, facts.fromSocialAccount))
          return yield* ModerationUnavailable.make({ standing: "unsupported" });
        if (facts.moderating !== "available")
          return yield* ModerationUnavailable.make({ standing: facts.moderating });
        const last = s._tag === "Known" ? s.moderation : undefined;
        if (last?.status._tag === "Pending") {
          return last.action === cmd.action
            ? []
            : yield* ModerationPending.make({ action: last.action });
        }

        if (
          (cmd.action === "hide" && now === "hidden") ||
          (cmd.action === "unhide" && now === null && last !== undefined) ||
          ((cmd.action === "publish" ||
            cmd.action === "holdForReview" ||
            cmd.action === "reject") &&
            last?.status._tag === "Done" &&
            last.action === cmd.action)
        )
          return [];
        return [
          ModerationRequested.make({
            action: cmd.action,
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            threadId: facts.threadId,
          }),
        ];
      }),
      EndModeration: (s, cmd) => {
        const last = s._tag === "Known" ? s.moderation : undefined;
        if (last?.status._tag !== "Pending" || last.action !== cmd.action) return [];
        return cmd.outcome._tag === "Done"
          ? [CommentModerated.make({ action: cmd.action })]
          : [ModerationFailed.make({ action: cmd.action, reason: cmd.outcome.reason })];
      },
      ReactToComment: Effect.fn(function* (s, cmd) {
        const facts = yield* Facts;
        yield* memberActing(replyInInbox);
        if (facts._tag !== "Known")
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        yield* ownComment(facts.workspaceId, cmd.commentId);
        if (moderatedAs(s) === "deleted" || !facts.shown)
          return yield* CommentGone.make({ commentId: cmd.commentId });
        if (!likeCommentAllowed(facts.platform))
          return yield* ReactionUnavailable.make({ standing: "unsupported" });
        const liking = facts.liking ?? facts.replying;
        if (liking !== "available") return yield* ReactionUnavailable.make({ standing: liking });
        const last = s._tag === "Known" ? s.reaction : undefined;
        if (last?.status._tag === "Pending") {
          return last.action === cmd.action
            ? []
            : yield* ReactionPending.make({ action: last.action });
        }

        if (
          (cmd.action === "like" && likedAs(s)) ||
          (cmd.action === "unlike" &&
            !likedAs(s) &&
            last !== undefined &&
            last.status._tag === "Done")
        ) {
          return [];
        }
        return [
          CommentReactionRequested.make({
            action: cmd.action,
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            threadId: facts.threadId,
          }),
        ];
      }),
      EndCommentReaction: (s, cmd) => {
        const last = s._tag === "Known" ? s.reaction : undefined;
        if (last?.status._tag !== "Pending" || last.action !== cmd.action) return [];
        return cmd.outcome._tag === "Done"
          ? [CommentReacted.make({ action: cmd.action })]
          : [CommentReactionFailed.make({ action: cmd.action, reason: cmd.outcome.reason })];
      },
      PinComment: Effect.fn(function* (s, cmd) {
        const facts = yield* Facts;
        yield* memberActing(replyInInbox);
        if (facts._tag !== "Known")
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        yield* ownComment(facts.workspaceId, cmd.commentId);
        if (!facts.shown || moderatedAs(s) === "deleted")
          return yield* CommentGone.make({ commentId: cmd.commentId });
        if (!pinAllowed(facts.platform))
          return yield* PinUnavailable.make({ standing: "unsupported" });
        if (facts.moderating !== "available")
          return yield* PinUnavailable.make({ standing: facts.moderating });
        const last = s._tag === "Known" ? s.pin : undefined;
        if (last?.status._tag === "Pending") {
          return last.action === cmd.action ? [] : yield* PinPending.make({ action: last.action });
        }

        if (
          (cmd.action === "pin" && last?.action === "pin" && last.status._tag === "Done") ||
          (cmd.action === "unpin" &&
            (last === undefined || (last.action === "unpin" && last.status._tag === "Done")))
        ) {
          return [];
        }
        return [
          CommentPinRequested.make({
            action: cmd.action,
            workspaceId: facts.workspaceId,
            socialAccountId: facts.socialAccountId,
            threadId: facts.threadId,
          }),
        ];
      }),
      EndPin: (s, cmd) => {
        const last = s._tag === "Known" ? s.pin : undefined;
        if (last?.status._tag !== "Pending" || last.action !== cmd.action) return [];
        return cmd.outcome._tag === "Done"
          ? [CommentPinned.make({ action: cmd.action })]
          : [CommentPinFailed.make({ action: cmd.action, reason: cmd.outcome.reason })];
      },
      StartPrivateReply: (s, cmd) => {
        const status = privatePending(s, cmd.replyId);
        return status !== undefined && status.attemptedAt === null
          ? [PrivateReplyAttempted.make({ replyId: cmd.replyId })]
          : [];
      },
      EndPrivateReply: (s, cmd) => {
        if (privatePending(s, cmd.replyId) === undefined) return [];
        return Match.valueTags(cmd.outcome, {
          Sent: (outcome) => [
            PrivateReplySent.make({
              replyId: cmd.replyId,
              platformMessageId: outcome.platformReplyId,
            }),
          ],
          Failed: (outcome) => [
            PrivateReplyFailed.make({ replyId: cmd.replyId, reason: outcome.reason }),
          ],
          Unconfirmed: (outcome) => [
            PrivateReplyUnconfirmed.make({ replyId: cmd.replyId, reason: outcome.reason }),
          ],
        });
      },
      HandOverPrivateReply: (s, cmd) => {
        const status = privatePending(s, cmd.replyId);
        return status !== undefined && status.attemptedAt === null
          ? [PrivateReplyFailed.make({ replyId: cmd.replyId, reason: "stranded" })]
          : [];
      },
      ConfirmPrivateReply: Effect.fn(function* (s, cmd) {
        const facts = yield* Facts;
        yield* memberActing(sendMessages);
        if (s._tag !== "Known") return yield* CommentNotFound.make({ commentId: cmd.commentId });
        const actor = yield* messagesActing(
          sendMessages,
          undefined,
          facts._tag === "Known" ? facts.applications : [],
        );
        if (actor._tag !== "Member" || actor.workspaceId !== s.workspaceId) {
          return yield* CommentNotFound.make({ commentId: cmd.commentId });
        }
        const reply = privateReplyOf(s, cmd.replyId);
        if (reply === undefined) return yield* ReplyNotFound.make({ replyId: cmd.replyId });
        if (reply.status._tag !== "Unconfirmed")
          return yield* NotUnconfirmed.make({ status: reply.status._tag });

        return [PrivateReplyConfirmed.make({ replyId: cmd.replyId, found: cmd.found })];
      }),
    },
    evolve: {
      ModerationRequested: (s, e) => fold.ModerationRequested(s, e),
      CommentModerated: (s, e, { at }) => fold.CommentModerated(s, e, at),
      ModerationFailed: (s, e, { at }) => fold.ModerationFailed(s, e, at),
      CommentReactionRequested: (s, e) => fold.CommentReactionRequested(s, e),
      CommentReacted: (s, e, { at }) => fold.CommentReacted(s, e, at),
      CommentReactionFailed: (s, e, { at }) => fold.CommentReactionFailed(s, e, at),
      CommentPinRequested: (s, e) => fold.CommentPinRequested(s, e),
      CommentPinned: (s, e, { at }) => fold.CommentPinned(s, e, at),
      CommentPinFailed: (s, e, { at }) => fold.CommentPinFailed(s, e, at),
      ReplyWritten: (s, e, { at }) => fold.ReplyWritten(s, e, at),
      ReplyAttempted: (s, e, { at }) => fold.ReplyAttempted(s, e, at),
      ReplySent: (s, e, { at }) => fold.ReplySent(s, e, at),
      ReplyFailed: (s, e, { at }) => fold.ReplyFailed(s, e, at),
      ReplyUnconfirmed: (s, e, { at }) => fold.ReplyUnconfirmed(s, e, at),
      ReplyConfirmed: (s, e, { at }) => fold.ReplyConfirmed(s, e, at),
      CommentArchived: (s, e) => fold.CommentArchived(s, e),
      CommentOpened: (s) => fold.CommentOpened(s),
      PrivateReplyWritten: (s, e, { at }) => privateFold.PrivateReplyWritten(s, e, at),
      PrivateReplyAttempted: (s, e, { at }) => privateFold.PrivateReplyAttempted(s, e, at),
      PrivateReplySent: (s, e, { at }) => privateFold.PrivateReplySent(s, e, at),
      PrivateReplyFailed: (s, e, { at }) => privateFold.PrivateReplyFailed(s, e, at),
      PrivateReplyUnconfirmed: (s, e, { at }) => privateFold.PrivateReplyUnconfirmed(s, e, at),
      PrivateReplyConfirmed: (s, e, { at }) => privateFold.PrivateReplyConfirmed(s, e, at),
    },
    reply: {
      ReplyPrivately: (s) => ({
        replyId:
          s._tag === "Known"
            ? s.privateReplies[s.privateReplies.length - 1]!.replyId
            : ReplyId.make(""),
      }),
      StartPrivateReply: (s, events) => {
        const attempted = events.find((e) => e._tag === "PrivateReplyAttempted");
        const reply = attempted === undefined ? undefined : privateReplyOf(s, attempted.replyId);
        return {
          call:
            s._tag === "Known" &&
            reply?.status._tag === "Pending" &&
            reply.status.attemptedAt !== null
              ? {
                  _tag: "Send" as const,
                  socialAccountId: s.socialAccountId,
                  startedAt: reply.status.attemptedAt,
                }
              : { _tag: "Stop" as const },
        };
      },
      ReplyToComment: (s) => ({
        replyId: s._tag === "Known" ? s.replies[s.replies.length - 1]!.replyId : ReplyId.make(""),
      }),
      StartReply: (s, events) => {
        const attempted = events.find((e) => e._tag === "ReplyAttempted");
        const reply = attempted === undefined ? undefined : replyOf(s, attempted.replyId);
        return {
          call:
            s._tag === "Known" &&
            reply !== undefined &&
            reply.status._tag === "Pending" &&
            reply.status.attemptedAt !== null
              ? {
                  _tag: "Send" as const,
                  socialAccountId: s.socialAccountId,
                  startedAt: reply.status.attemptedAt,
                }
              : { _tag: "Stop" as const },
        };
      },
    },
  },
  {
    description:
      "One comment as the workspace dealt with it: its replies, each sent once, and whether it is archived.",
  },
) {}
