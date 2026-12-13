import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Schema from "effect/Schema";
import {
  defaultCommentPageSize,
  type CommentReplySchema,
  type CommentSchema,
  type CommentThreadSchema,
  type OutgoingReplySchema,
} from "peal-contract/CommentsGroup";
import {
  AttachmentNotSupported,
  CommentGone,
  CommentNotFound,
  ConsentNeeded,
  IdempotencyKeyReused,
  InvalidCursor,
  MessagesOff,
  ModerationPending,
  ModerationUnavailable,
  NotUnconfirmed,
  PinPending,
  PinUnavailable,
  PrivateReplyExists,
  PrivateReplyNotPossible,
  PrivateReplyUnavailable,
  ReactionPending,
  ReactionUnavailable,
  ReplyEmpty,
  ReplyNotFound,
  ReplyPending,
  ReplyTooLong,
  ReplyUnavailable,
  ThreadNotFound,
} from "peal-contract/Errors";
import { PlatformSchema } from "peal-contract/platform";
import { PublicApi } from "peal-contract/PublicApi";
import {
  type CommentState,
  likedAs,
  moderatedAs,
  pinnedAs,
  youtubeModerationStatusOf,
} from "peal-domain-inbox/Comment/Comment.aggregate";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import type { Reply } from "peal-domain-inbox/Comment/Reply";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { Platform as InboxPlatform, privateReplyWindow } from "peal-domain-inbox/Platform";
import type { AbilitiesRow } from "peal-domain-inbox/SocialAccount/Abilities.query";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import {
  attachExternalThread,
  resolveAdThread,
  syncMetaAdThreadsForWorkspace,
} from "../Inbox/ExternalThreads.ts";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicThread = typeof CommentThreadSchema.Type;
type PublicComment = typeof CommentSchema.Type;
type PublicReply = typeof CommentReplySchema.Type;
type PublicOutgoingReply = typeof OutgoingReplySchema.Type;

const isContractPlatform = Schema.is(PlatformSchema);
const isInboxPlatform = Schema.is(InboxPlatform);

const publicIdPrefix = "cmt_";

/** URL-safe public comment id (no slashes, compatible with Peal's path spelling rules). */
export const encodePublicCommentId = (commentId: CommentId): string =>
  `${publicIdPrefix}${Buffer.from(commentId, "utf8").toString("base64url")}`;

/** Resolves a public `{commentId}` path/body value back into the domain's `CommentId`. */
export const resolveCommentId = (threadId: ThreadId, raw: string): CommentId => {
  if (raw.startsWith(publicIdPrefix)) {
    const decoded = Buffer.from(raw.slice(publicIdPrefix.length), "base64url").toString("utf8");
    if (decoded !== "") return CommentId.make(decoded);
  }
  return CommentId.make(`${threadId}/${raw}`);
};

const threadOf = (row: ThreadRow): PublicThread => ({
  id: row.threadId,
  postId: row.postId,
  platformPostId: row.platformPostId,
  socialAccountId: row.socialAccountId,
  platform: row.platform === "whatsapp" ? "facebook" : row.platform,
  publishedAt: row.publishedAt,
  status:
    row.openComments > 0 || (row.comments === 0 && row.status === "reading") ? "open" : "archived",
  tracking: row.status,
  commentCount: row.comments,
  unansweredCount: row.unanswered,
  lastCommentAt: row.lastCommentAt,
  isAd: row.isAd,
  adId: row.adId,
});

const outgoingOf = (reply: Reply): PublicOutgoingReply => {
  const { status } = reply;
  return {
    id: reply.replyId,
    text: reply.text,
    status:
      status._tag === "Pending"
        ? "pending"
        : status._tag === "Sent"
          ? "sent"
          : status._tag === "Failed"
            ? "failed"
            : "unconfirmed",
    writtenAt: reply.writtenAt,
    settledAt: status._tag === "Pending" ? null : status.at,
    platformReplyId: status._tag === "Sent" ? status.platformReplyId : null,
    permalink: status._tag === "Sent" ? status.permalink : null,
    failureReason: status._tag === "Failed" ? status.reason : null,
    unconfirmedReason: status._tag === "Unconfirmed" ? status.reason : null,
  };
};

const replyStatusOf = (reply: Reply | undefined) => {
  if (reply === undefined)
    return { status: "pending" as const, platformReplyId: null, permalink: null };
  const mapped = outgoingOf(reply);
  return {
    status: mapped.status,
    platformReplyId: mapped.platformReplyId,
    permalink: mapped.permalink,
  };
};

const buildCommentItem = (
  row: CommentRow,
  handling: CommentState,
  abilities: AbilitiesRow | null,
  now: DateTime.Utc,
): PublicReply => {
  const mod = moderatedAs(handling);
  const active = row.shown && !row.expired && mod !== "deleted";
  const inPrivateWindow =
    DateTime.toEpochMillis(DateTime.addDuration(row.writtenAt, privateReplyWindow)) >
    DateTime.toEpochMillis(now);
  return {
    id: encodePublicCommentId(row.commentId),
    platformCommentId: row.platformCommentId,
    parentId: row.parentId,
    author: row.author === null ? null : { ...row.author },
    fromSocialAccount: row.fromSocialAccount,
    text: row.text,
    permalink: row.permalink,
    writtenAt: row.writtenAt,
    shown: row.shown,
    expired: row.expired,
    answered: row.answered,
    archived: handling._tag === "Known" ? handling.archived : row.archived,
    isHidden: mod === "hidden",
    isLiked: likedAs(handling),
    isPinned: pinnedAs(handling),
    moderationStatus: youtubeModerationStatusOf(handling),
    canReply: active && abilities?.reply === "available",
    canHide: active && abilities?.hide === "available",
    canDelete:
      active &&
      (abilities?.delete === "available" ||
        (row.fromSocialAccount && abilities?.deleteOwn === "available")),
    canLike: active && abilities?.likeComment === "available",
    canPin: active && row.parentId === null && abilities?.pin === "available",
    canPrivateReply:
      active &&
      !row.fromSocialAccount &&
      inPrivateWindow &&
      abilities?.privateReply === "available",
    outgoingReplies: handling._tag === "Known" ? handling.replies.map(outgoingOf) : [],
  };
};

const nestComments = (built: ReadonlyArray<PublicReply>): ReadonlyArray<PublicComment> => {
  const topIds = new Set(
    built
      .values()
      .filter((item) => item.parentId === null)
      .map((item) => item.platformCommentId),
  );
  const childrenByParent = new Map<string, Array<PublicReply>>();
  const roots: Array<PublicReply> = [];
  for (const item of built) {
    if (item.parentId !== null && topIds.has(item.parentId)) {
      const bucket = childrenByParent.get(item.parentId) ?? [];
      bucket.push(item);
      childrenByParent.set(item.parentId, bucket);
    } else {
      roots.push(item);
    }
  }
  return roots.map((root) => ({
    ...root,
    replies: (childrenByParent.get(root.platformCommentId) ?? []).toReversed(),
  }));
};

const commandOptionsOf = Effect.fn("commandOptionsOf")(function* (
  workspaceId: string,
  operation: string,
  key: string | undefined,
  requestHeaders: Headers.Headers,
  body: unknown,
) {
  const { commandId } = yield* idempotency(workspaceId, operation, key, body);
  return {
    headers: atSurface("api", requestHeaders),
    consistency: "strong" as const,
    ...(commandId === undefined ? {} : { commandId }),
  };
});

type InboxClient = Effect.Success<typeof InboxApi.Client>;

/** Resolves thread id for mutations, allowing write-only keys (without `inbox:read`) to address a thread by its `threadId`, and attaching external posts on demand when `socialAccountId` is given. */
const resolveThreadIdForWriteWith = Effect.fn(function* (
  inbox: InboxClient,
  workspaceId: WorkspaceId,
  postId: string,
  socialAccountId: string | undefined,
  platformPostId: string | undefined,
  requestHeaders: Headers.Headers,
) {
  const apiHeaders = atSurface("api", requestHeaders);
  const isExternalSentinel = postId === "external" && platformPostId !== undefined;
  if (!isExternalSentinel) {
    const byThread = yield* inbox
      .Threads({ threadId: ThreadId.make(postId) }, { headers: apiHeaders, take: 1 })
      .pipe(
        Effect.matchEffect({
          onSuccess: (page) => Effect.succeed(page.entries[0]),
          onFailure: (err) =>
            (err as { readonly _tag?: string })._tag === "MissingPermission"
              ? Effect.undefined
              : Effect.fail(err),
        }),
        answer({}),
      );
    if (byThread !== undefined) return byThread.threadId;
    const byPost = yield* inbox
      .Threads(
        {
          postId: PostId.make(postId),
          ...(socialAccountId === undefined
            ? {}
            : { socialAccountId: SocialAccountId.make(socialAccountId) }),
        },
        { headers: apiHeaders, take: 1 },
      )
      .pipe(
        Effect.matchEffect({
          onSuccess: (page) => Effect.succeed(page.entries[0]),
          onFailure: (err) =>
            (err as { readonly _tag?: string })._tag === "MissingPermission"
              ? Effect.succeed("writeOnly" as const)
              : Effect.fail(err),
        }),
        answer({}),
      );
    if (byPost === "writeOnly" && socialAccountId === undefined) return ThreadId.make(postId);
    if (byPost !== undefined && byPost !== "writeOnly") return byPost.threadId;
  }
  if (socialAccountId !== undefined) {
    const externalPlatformPostId = platformPostId ?? postId;
    const sa = SocialAccountId.make(socialAccountId);
    const attached = yield* attachExternalThread({
      workspaceId,
      socialAccountId: sa,
      platformPostId: externalPlatformPostId,
    });
    if (attached !== null) return attached;
  }
  return yield* ThreadNotFound.make({ postId });
});

const youtubeActionOf = (status: "published" | "heldForReview" | "rejected") => {
  switch (status) {
    case "published":
      return "publish" as const;
    case "heldForReview":
      return "holdForReview" as const;
    case "rejected":
      return "reject" as const;
  }
};

/**
 * The comments group (`/api/v1/inbox/comments`), over the inbox Api in process.
 * Preserves at-most-once delivery sagas, `Idempotency-Key` receipts, platform
 * retention bounds, and `Unconfirmed` settlement semantics.
 */
export const CommentsGroupLive = HttpApiBuilder.group(PublicApi, "comments", (handlers) =>
  Effect.gen(function* () {
    const inbox = yield* InboxApi.Client;
    const socialAccountsInternal = yield* SocialAccountsInternalApi.Client;

    const commandOptions = Effect.fn("commandOptions")(function* (
      workspaceId: string,
      operation: string,
      key: string | undefined,
      requestHeaders: Headers.Headers,
      body: unknown,
    ) {
      const { commandId } = yield* idempotency(workspaceId, operation, key, body);
      return {
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(commandId === undefined ? {} : { commandId }),
      };
    });

    const resolveThread = Effect.fn(function* (
      workspaceId: WorkspaceId,
      postId: string,
      socialAccountId: string | undefined,
      platformPostId: string | undefined,
      requestHeaders: Headers.Headers,
    ) {
      const apiHeaders = atSurface("api", requestHeaders);
      const isExternalSentinel = postId === "external" && platformPostId !== undefined;
      if (!isExternalSentinel) {
        const byThread = yield* inbox
          .Threads({ threadId: ThreadId.make(postId) }, { headers: apiHeaders, take: 1 })
          .pipe(answer({}));
        const direct = byThread.entries[0];
        if (
          direct !== undefined &&
          (socialAccountId === undefined || direct.socialAccountId === socialAccountId)
        ) {
          return direct;
        }
        const byPost = yield* inbox
          .Threads(
            {
              postId: PostId.make(postId),
              ...(socialAccountId === undefined
                ? {}
                : { socialAccountId: SocialAccountId.make(socialAccountId) }),
            },
            { headers: apiHeaders, take: 1 },
          )
          .pipe(answer({}));
        if (byPost.entries[0] !== undefined) return byPost.entries[0];
      }
      if (socialAccountId !== undefined) {
        const externalPlatformPostId = platformPostId ?? postId;
        const sa = SocialAccountId.make(socialAccountId);
        const byPlatform = yield* inbox
          .Threads(
            { socialAccountId: sa, platformPostId: externalPlatformPostId },
            { headers: apiHeaders, take: 1 },
          )
          .pipe(answer({}));
        if (byPlatform.entries[0] !== undefined) return byPlatform.entries[0];
        const attached = yield* attachExternalThread({
          workspaceId,
          socialAccountId: sa,
          platformPostId: externalPlatformPostId,
        });
        if (attached !== null) {
          const loaded = yield* inbox
            .Threads({ threadId: attached }, { headers: apiHeaders, take: 1 })
            .pipe(answer({}));
          if (loaded.entries[0] !== undefined) return loaded.entries[0];
        }
      }
      return yield* ThreadNotFound.make({ postId });
    });

    const resolveThreadIdForWrite = (
      workspaceId: WorkspaceId,
      postId: string,
      socialAccountId: string | undefined,
      platformPostId: string | undefined,
      requestHeaders: Headers.Headers,
    ) =>
      resolveThreadIdForWriteWith(
        inbox,
        workspaceId,
        postId,
        socialAccountId,
        platformPostId,
        requestHeaders,
      );

    const partialFailuresOf = Effect.fn(function* (
      workspaceId: WorkspaceId,
      filter: { readonly socialAccountId?: string; readonly platform?: string },
    ) {
      const holdings = yield* socialAccountsInternal.Holdings.get(workspaceId, {
        atLeast: [],
      });
      const accountIds = (holdings?.accounts ?? []).filter(
        (accountId) => filter.socialAccountId === undefined || accountId === filter.socialAccountId,
      );
      const loaded = yield* Effect.forEach(
        accountIds,
        (accountId) =>
          Effect.map(socialAccountsInternal.Access.get(accountId, { atLeast: [] }), (access) => {
            if (access === null || access._tag !== "Connected") return [];
            if (filter.platform !== undefined && access.platform !== filter.platform) return [];
            if (!isContractPlatform(access.platform)) return [];
            if (access.reconnectNeeded) {
              return [
                {
                  socialAccountId: accountId,
                  platform: access.platform,
                  reason: "reconnectNeeded" as const,
                },
              ];
            }
            if (access.disabled) {
              return [
                {
                  socialAccountId: accountId,
                  platform: access.platform,
                  reason: "disabled" as const,
                },
              ];
            }
            return [];
          }),
        { concurrency: 8 },
      );
      return loaded.flat();
    }, Effect.orDie);

    const handlingOf = (commentId: CommentId, apiHeaders: Headers.Headers) =>
      inbox.Handling.get(commentId, { headers: apiHeaders }).pipe(
        Effect.match({
          onSuccess: (state): CommentState => state ?? { _tag: "Absent" },
          onFailure: (): CommentState => ({ _tag: "Absent" }),
        }),
      );

    const moderateComment = (
      action: "hide" | "unhide" | "delete",
      operation: string,
      {
        headers,
        params,
        query,
        request,
      }: {
        readonly headers: {
          readonly "peal-workspace"?: string;
          readonly "idempotency-key"?: string;
        };
        readonly params: { readonly postId: string; readonly commentId: string };
        readonly query: {
          readonly socialAccountId?: string;
          readonly platformPostId?: string;
        };
        readonly request: { readonly headers: Headers.Headers };
      },
    ) =>
      Effect.gen(function* () {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const threadId = yield* resolveThreadIdForWrite(
          workspaceId,
          params.postId,
          query.socialAccountId,
          query.platformPostId,
          request.headers,
        );
        const commentId = resolveCommentId(threadId, params.commentId);
        yield* inbox
          .ModerateComment(
            { commentId, action },
            yield* commandOptions(
              workspaceId,
              operation,
              headers["idempotency-key"],
              request.headers,
              {
                threadId,
                commentId,
                action,
              },
            ),
          )
          .pipe(
            answer({
              CommentNotFound,
              CommentGone,
              ModerationUnavailable,
              ModerationPending,
              CommandIdReused: () => IdempotencyKeyReused.make({}),
            }),
          );
        const state = yield* handlingOf(commentId, atSurface("api", request.headers));
        const mod = state._tag === "Known" ? state.moderation : undefined;
        const status: "pending" | "done" | "failed" =
          mod?.action === action
            ? mod.status._tag === "Done"
              ? "done"
              : mod.status._tag === "Failed"
                ? "failed"
                : "pending"
            : "pending";
        return {
          commentId: encodePublicCommentId(commentId),
          threadId,
          action,
          status,
        };
      });

    const reactToComment = (
      action: "like" | "unlike",
      operation: string,
      {
        headers,
        params,
        query,
        request,
      }: {
        readonly headers: {
          readonly "peal-workspace"?: string;
          readonly "idempotency-key"?: string;
        };
        readonly params: { readonly postId: string; readonly commentId: string };
        readonly query: {
          readonly socialAccountId?: string;
          readonly platformPostId?: string;
        };
        readonly request: { readonly headers: Headers.Headers };
      },
    ) =>
      Effect.gen(function* () {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const threadId = yield* resolveThreadIdForWrite(
          workspaceId,
          params.postId,
          query.socialAccountId,
          query.platformPostId,
          request.headers,
        );
        const commentId = resolveCommentId(threadId, params.commentId);
        yield* inbox
          .ReactToComment(
            { commentId, action },
            yield* commandOptions(
              workspaceId,
              operation,
              headers["idempotency-key"],
              request.headers,
              {
                threadId,
                commentId,
                action,
              },
            ),
          )
          .pipe(
            answer({
              CommentNotFound,
              CommentGone,
              ReactionUnavailable,
              ReactionPending,
              CommandIdReused: () => IdempotencyKeyReused.make({}),
            }),
          );
        const state = yield* handlingOf(commentId, atSurface("api", request.headers));
        const react = state._tag === "Known" ? state.reaction : undefined;
        const status: "pending" | "done" | "failed" =
          react?.action === action
            ? react.status._tag === "Done"
              ? "done"
              : react.status._tag === "Failed"
                ? "failed"
                : "pending"
            : "pending";
        return {
          commentId: encodePublicCommentId(commentId),
          threadId,
          action,
          status,
        };
      });

    const pinCommentAction = (
      action: "pin" | "unpin",
      operation: string,
      {
        headers,
        params,
        query,
        request,
      }: {
        readonly headers: {
          readonly "peal-workspace"?: string;
          readonly "idempotency-key"?: string;
        };
        readonly params: { readonly postId: string; readonly commentId: string };
        readonly query: {
          readonly socialAccountId?: string;
          readonly platformPostId?: string;
        };
        readonly request: { readonly headers: Headers.Headers };
      },
    ) =>
      Effect.gen(function* () {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const threadId = yield* resolveThreadIdForWrite(
          workspaceId,
          params.postId,
          query.socialAccountId,
          query.platformPostId,
          request.headers,
        );
        const commentId = resolveCommentId(threadId, params.commentId);
        yield* inbox
          .PinComment(
            { commentId, action },
            yield* commandOptions(
              workspaceId,
              operation,
              headers["idempotency-key"],
              request.headers,
              {
                threadId,
                commentId,
                action,
              },
            ),
          )
          .pipe(
            answer({
              CommentNotFound,
              CommentGone,
              PinUnavailable,
              PinPending,
              CommandIdReused: () => IdempotencyKeyReused.make({}),
            }),
          );
        const state = yield* handlingOf(commentId, atSurface("api", request.headers));
        const pin = state._tag === "Known" ? state.pin : undefined;
        const status: "pending" | "done" | "failed" =
          pin?.action === action
            ? pin.status._tag === "Done"
              ? "done"
              : pin.status._tag === "Failed"
                ? "failed"
                : "pending"
            : "pending";
        return {
          commentId: encodePublicCommentId(commentId),
          threadId,
          action,
          status,
        };
      });

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          if (query.isAd !== "false") {
            yield* syncMetaAdThreadsForWorkspace(workspaceId);
          }
          const page = yield* inbox
            .Threads(
              {
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
                ...(query.platform !== undefined && isInboxPlatform(query.platform)
                  ? { platform: query.platform }
                  : {}),
                ...(query.minComments === undefined ? {} : { minComments: query.minComments }),
                ...(query.since === undefined ? {} : { since: query.since }),
                ...(query.status === undefined ? {} : { inboxStatus: query.status }),
                ...(query.isAd === undefined ? {} : { isAd: query.isAd === "true" }),
              },
              {
                headers: apiHeaders,
                take: query.limit ?? defaultCommentPageSize,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
              },
            )
            .pipe(answer({ InvalidCursor }));
          const partialFailures = yield* partialFailuresOf(workspaceId, {
            ...(query.socialAccountId === undefined
              ? {}
              : { socialAccountId: query.socialAccountId }),
            ...(query.platform === undefined ? {} : { platform: query.platform }),
          });
          return {
            items: page.entries.map(threadOf),
            nextCursor: page.cursor,
            partialFailures,
          };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const thread = yield* resolveThread(
            workspaceId,
            params.postId,
            query.socialAccountId,
            query.platformPostId,
            request.headers,
          );
          const [commentsPage, abilities, threadHandling, now] = yield* Effect.all(
            [
              inbox
                .Comments(
                  { threadId: thread.threadId, includeOwn: true },
                  {
                    headers: apiHeaders,
                    take: query.limit ?? defaultCommentPageSize,
                    ...(query.cursor === undefined ? {} : { after: query.cursor }),
                  },
                )
                .pipe(answer({ ThreadNotFound, InvalidCursor })),
              inbox
                .Abilities({ socialAccountId: thread.socialAccountId }, { headers: apiHeaders })
                .pipe(Effect.orElseSucceed((): AbilitiesRow | null => null)),
              inbox.ThreadHandling.get(thread.threadId, { headers: apiHeaders }).pipe(
                Effect.orElseSucceed(() => null),
              ),
              DateTime.now,
            ],
            { concurrency: 1 },
          );
          const handlings = yield* Effect.forEach(
            commentsPage.entries,
            (row) => handlingOf(row.commentId, apiHeaders),
            { concurrency: 8 },
          );
          const built = commentsPage.entries.map((row, index) =>
            buildCommentItem(row, handlings[index] ?? { _tag: "Absent" }, abilities, now),
          );
          return {
            thread: threadOf(thread),
            items: nestComments(built),
            postComments:
              threadHandling?._tag === "Known" ? threadHandling.comments.map(outgoingOf) : [],
            nextCursor: commentsPage.cursor,
          };
        }),
      )
      .handle(
        "reply",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const threadId = yield* resolveThreadIdForWrite(
            workspaceId,
            params.postId,
            payload.socialAccountId,
            payload.platformPostId,
            request.headers,
          );
          const apiHeaders = atSurface("api", request.headers);
          if (payload.commentId !== undefined) {
            const commentId = resolveCommentId(threadId, payload.commentId);
            const { reply } = yield* inbox
              .ReplyToComment(
                {
                  commentId,
                  text: payload.text,
                  ...(payload.attachmentUrl === undefined
                    ? {}
                    : { attachmentUrl: payload.attachmentUrl }),
                },
                yield* commandOptions(
                  workspaceId,
                  "comments.reply",
                  headers["idempotency-key"],
                  request.headers,
                  { threadId, commentId, text: payload.text, attachmentUrl: payload.attachmentUrl },
                ),
              )
              .pipe(
                answer({
                  CommentNotFound,
                  CommentGone,
                  ReplyEmpty,
                  ReplyTooLong,
                  ReplyPending,
                  ReplyUnavailable,
                  AttachmentNotSupported,
                  CommandIdReused: () => IdempotencyKeyReused.make({}),
                }),
              );
            const state = yield* handlingOf(commentId, apiHeaders);
            const found =
              state._tag === "Known"
                ? state.replies.find((each) => each.replyId === reply.replyId)
                : undefined;
            return {
              replyId: reply.replyId,
              commentId: encodePublicCommentId(commentId),
              threadId,
              ...replyStatusOf(found),
            };
          }
          const { reply } = yield* inbox
            .CommentOnPost(
              {
                threadId,
                text: payload.text,
                ...(payload.attachmentUrl === undefined
                  ? {}
                  : { attachmentUrl: payload.attachmentUrl }),
              },
              yield* commandOptions(
                workspaceId,
                "comments.commentOnPost",
                headers["idempotency-key"],
                request.headers,
                { threadId, text: payload.text, attachmentUrl: payload.attachmentUrl },
              ),
            )
            .pipe(
              answer({
                ThreadNotFound,
                ReplyEmpty,
                ReplyTooLong,
                ReplyPending,
                ReplyUnavailable,
                AttachmentNotSupported,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const threadState = yield* inbox.ThreadHandling.get(threadId, {
            headers: apiHeaders,
          }).pipe(Effect.orElseSucceed(() => null));
          const found =
            threadState?._tag === "Known"
              ? threadState.comments.find((each) => each.replyId === reply.replyId)
              : undefined;
          return {
            replyId: reply.replyId,
            commentId: null,
            threadId,
            ...replyStatusOf(found),
          };
        }),
      )
      .handle("hide", (input) => moderateComment("hide", "comments.hide", input))
      .handle("unhide", (input) => moderateComment("unhide", "comments.unhide", input))
      .handle("remove", (input) => moderateComment("delete", "comments.remove", input))
      .handle("like", (input) => reactToComment("like", "comments.like", input))
      .handle("unlike", (input) => reactToComment("unlike", "comments.unlike", input))
      .handle("pin", (input) => pinCommentAction("pin", "comments.pin", input))
      .handle("unpin", (input) => pinCommentAction("unpin", "comments.unpin", input))
      .handle(
        "setModerationStatus",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const threadId = yield* resolveThreadIdForWrite(
            workspaceId,
            params.postId,
            payload.socialAccountId,
            payload.platformPostId,
            request.headers,
          );
          const commentId = resolveCommentId(threadId, params.commentId);
          const action = youtubeActionOf(payload.status);
          yield* inbox
            .ModerateComment(
              { commentId, action },
              yield* commandOptions(
                workspaceId,
                "comments.setModerationStatus",
                headers["idempotency-key"],
                request.headers,
                { threadId, commentId, status: payload.status },
              ),
            )
            .pipe(
              answer({
                CommentNotFound,
                CommentGone,
                ModerationUnavailable,
                ModerationPending,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const state = yield* handlingOf(commentId, atSurface("api", request.headers));
          const mod = state._tag === "Known" ? state.moderation : undefined;
          const status: "pending" | "done" | "failed" =
            mod?.action === action
              ? mod.status._tag === "Done"
                ? "done"
                : mod.status._tag === "Failed"
                  ? "failed"
                  : "pending"
              : "pending";
          return {
            commentId: encodePublicCommentId(commentId),
            threadId,
            moderationStatus: payload.status,
            status,
          };
        }),
      )
      .handle(
        "privateReply",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const threadId = yield* resolveThreadIdForWrite(
            workspaceId,
            params.postId,
            payload.socialAccountId,
            undefined,
            request.headers,
          );
          const commentId = resolveCommentId(threadId, params.commentId);
          const { reply } = yield* inbox
            .ReplyPrivately(
              { commentId, text: payload.text },
              yield* commandOptions(
                workspaceId,
                "comments.privateReply",
                headers["idempotency-key"],
                request.headers,
                { threadId, commentId, text: payload.text },
              ),
            )
            .pipe(
              answer({
                ConsentNeeded,
                CommentNotFound,
                PrivateReplyNotPossible,
                MessagesOff,
                PrivateReplyUnavailable,
                ReplyEmpty,
                ReplyTooLong,
                PrivateReplyExists,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          return {
            replyId: reply.replyId,
            commentId: encodePublicCommentId(commentId),
            threadId,
            status: "pending" as const,
          };
        }),
      )
      .handle(
        "archive",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const threadId = yield* resolveThreadIdForWrite(
            workspaceId,
            params.postId,
            query.socialAccountId,
            query.platformPostId,
            request.headers,
          );
          const commentId = resolveCommentId(threadId, params.commentId);
          yield* inbox
            .ArchiveComment(
              { commentId },
              yield* commandOptions(
                workspaceId,
                "comments.archive",
                headers["idempotency-key"],
                request.headers,
                { threadId, commentId },
              ),
            )
            .pipe(
              answer({
                CommentNotFound,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          return {
            commentId: encodePublicCommentId(commentId),
            threadId,
            archived: true,
          };
        }),
      )
      .handle(
        "reopen",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const threadId = yield* resolveThreadIdForWrite(
            workspaceId,
            params.postId,
            query.socialAccountId,
            query.platformPostId,
            request.headers,
          );
          const commentId = resolveCommentId(threadId, params.commentId);
          yield* inbox
            .OpenComment(
              { commentId },
              yield* commandOptions(
                workspaceId,
                "comments.reopen",
                headers["idempotency-key"],
                request.headers,
                { threadId, commentId },
              ),
            )
            .pipe(
              answer({
                CommentNotFound,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          return {
            commentId: encodePublicCommentId(commentId),
            threadId,
            archived: false,
          };
        }),
      )
      .handle(
        "confirm",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const threadId = yield* resolveThreadIdForWrite(
            workspaceId,
            params.postId,
            payload.socialAccountId,
            undefined,
            request.headers,
          );
          const replyId = ReplyId.make(payload.replyId);
          if (params.commentId === "post" && payload.private !== true) {
            yield* inbox
              .ConfirmPostComment(
                { threadId, replyId, found: payload.found },
                yield* commandOptions(
                  workspaceId,
                  "comments.confirmPostComment",
                  headers["idempotency-key"],
                  request.headers,
                  { threadId, replyId, found: payload.found },
                ),
              )
              .pipe(
                answer({
                  ThreadNotFound,
                  ReplyNotFound,
                  NotUnconfirmed,
                  CommandIdReused: () => IdempotencyKeyReused.make({}),
                }),
              );
            return {
              commentId: null,
              threadId,
              replyId,
              status: payload.found ? ("sent" as const) : ("failed" as const),
            };
          }
          const commentId = resolveCommentId(threadId, params.commentId);
          if (payload.private === true) {
            yield* inbox
              .ConfirmPrivateReply(
                { commentId, replyId, found: payload.found },
                yield* commandOptions(
                  workspaceId,
                  "comments.confirmPrivateReply",
                  headers["idempotency-key"],
                  request.headers,
                  { threadId, commentId, replyId, found: payload.found },
                ),
              )
              .pipe(
                answer({
                  ConsentNeeded,
                  CommentNotFound,
                  ReplyNotFound,
                  NotUnconfirmed,
                  CommandIdReused: () => IdempotencyKeyReused.make({}),
                }),
              );
          } else {
            yield* inbox
              .ConfirmReply(
                { commentId, replyId, found: payload.found },
                yield* commandOptions(
                  workspaceId,
                  "comments.confirmReply",
                  headers["idempotency-key"],
                  request.headers,
                  { threadId, commentId, replyId, found: payload.found },
                ),
              )
              .pipe(
                answer({
                  CommentNotFound,
                  ReplyNotFound,
                  NotUnconfirmed,
                  CommandIdReused: () => IdempotencyKeyReused.make({}),
                }),
              );
          }
          return {
            commentId: encodePublicCommentId(commentId),
            threadId,
            replyId,
            status: payload.found ? ("sent" as const) : ("failed" as const),
          };
        }),
      );
  }),
);

/**
 * The ad comments group (`/api/v1/ads/:adId/comments`), resolving Meta ad
 * creatives to inbox threads on demand while preserving at-most-once delivery
 * and retention rules.
 */
export const AdCommentsGroupLive = HttpApiBuilder.group(PublicApi, "adComments", (handlers) =>
  Effect.gen(function* () {
    const inbox = yield* InboxApi.Client;

    const handlingOf = (commentId: CommentId, apiHeaders: Headers.Headers) =>
      inbox.Handling.get(commentId, { headers: apiHeaders }).pipe(
        Effect.match({
          onSuccess: (state): CommentState => state ?? { _tag: "Absent" },
          onFailure: (): CommentState => ({ _tag: "Absent" }),
        }),
      );

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const resolvedId = yield* resolveAdThread(
            workspaceId,
            params.adId,
            query.socialAccountId === undefined
              ? undefined
              : SocialAccountId.make(query.socialAccountId),
          );
          if (resolvedId === null) return yield* ThreadNotFound.make({ postId: params.adId });
          const threadPage = yield* inbox
            .Threads({ threadId: resolvedId }, { headers: apiHeaders, take: 1 })
            .pipe(answer({}));
          const thread = threadPage.entries[0];
          if (thread === undefined) return yield* ThreadNotFound.make({ postId: params.adId });
          const [commentsPage, abilities, threadHandling, now] = yield* Effect.all(
            [
              inbox
                .Comments(
                  { threadId: thread.threadId, includeOwn: true },
                  {
                    headers: apiHeaders,
                    take: query.limit ?? defaultCommentPageSize,
                    ...(query.cursor === undefined ? {} : { after: query.cursor }),
                  },
                )
                .pipe(answer({ ThreadNotFound, InvalidCursor })),
              inbox
                .Abilities({ socialAccountId: thread.socialAccountId }, { headers: apiHeaders })
                .pipe(Effect.orElseSucceed((): AbilitiesRow | null => null)),
              inbox.ThreadHandling.get(thread.threadId, { headers: apiHeaders }).pipe(
                Effect.orElseSucceed(() => null),
              ),
              DateTime.now,
            ],
            { concurrency: 1 },
          );
          const handlings = yield* Effect.forEach(
            commentsPage.entries,
            (row) => handlingOf(row.commentId, apiHeaders),
            { concurrency: 8 },
          );
          const built = commentsPage.entries.map((row, index) =>
            buildCommentItem(row, handlings[index] ?? { _tag: "Absent" }, abilities, now),
          );
          return {
            thread: threadOf(thread),
            items: nestComments(built),
            postComments:
              threadHandling?._tag === "Known" ? threadHandling.comments.map(outgoingOf) : [],
            nextCursor: commentsPage.cursor,
          };
        }),
      )
      .handle(
        "reply",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const threadId = yield* resolveAdThread(
            workspaceId,
            params.adId,
            payload.socialAccountId === undefined
              ? undefined
              : SocialAccountId.make(payload.socialAccountId),
          );
          if (threadId === null) return yield* ThreadNotFound.make({ postId: params.adId });
          if (payload.commentId !== undefined) {
            const commentId = resolveCommentId(threadId, payload.commentId);
            const { reply } = yield* inbox
              .ReplyToComment(
                {
                  commentId,
                  text: payload.text,
                  ...(payload.attachmentUrl === undefined
                    ? {}
                    : { attachmentUrl: payload.attachmentUrl }),
                },
                yield* commandOptionsOf(
                  workspaceId,
                  "adComments.reply",
                  headers["idempotency-key"],
                  request.headers,
                  {
                    adId: params.adId,
                    threadId,
                    commentId,
                    text: payload.text,
                    attachmentUrl: payload.attachmentUrl,
                  },
                ),
              )
              .pipe(
                answer({
                  CommentNotFound,
                  CommentGone,
                  ReplyEmpty,
                  ReplyTooLong,
                  ReplyPending,
                  ReplyUnavailable,
                  AttachmentNotSupported,
                  CommandIdReused: () => IdempotencyKeyReused.make({}),
                }),
              );
            const state = yield* handlingOf(commentId, apiHeaders);
            const found =
              state._tag === "Known"
                ? state.replies.find((each) => each.replyId === reply.replyId)
                : undefined;
            return {
              replyId: reply.replyId,
              commentId: encodePublicCommentId(commentId),
              threadId,
              ...replyStatusOf(found),
            };
          }
          const { reply } = yield* inbox
            .CommentOnPost(
              {
                threadId,
                text: payload.text,
                ...(payload.attachmentUrl === undefined
                  ? {}
                  : { attachmentUrl: payload.attachmentUrl }),
              },
              yield* commandOptionsOf(
                workspaceId,
                "adComments.commentOnAd",
                headers["idempotency-key"],
                request.headers,
                {
                  adId: params.adId,
                  threadId,
                  text: payload.text,
                  attachmentUrl: payload.attachmentUrl,
                },
              ),
            )
            .pipe(
              answer({
                ThreadNotFound,
                ReplyEmpty,
                ReplyTooLong,
                ReplyPending,
                ReplyUnavailable,
                AttachmentNotSupported,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const threadState = yield* inbox.ThreadHandling.get(threadId, {
            headers: apiHeaders,
          }).pipe(Effect.orElseSucceed(() => null));
          const found =
            threadState?._tag === "Known"
              ? threadState.comments.find((each) => each.replyId === reply.replyId)
              : undefined;
          return {
            replyId: reply.replyId,
            commentId: null,
            threadId,
            ...replyStatusOf(found),
          };
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const threadId = yield* resolveAdThread(
            workspaceId,
            params.adId,
            query.socialAccountId === undefined
              ? undefined
              : SocialAccountId.make(query.socialAccountId),
          );
          if (threadId === null) return yield* ThreadNotFound.make({ postId: params.adId });
          const commentId = resolveCommentId(threadId, params.commentId);
          yield* inbox
            .ModerateComment(
              { commentId, action: "delete" },
              yield* commandOptionsOf(
                workspaceId,
                "adComments.delete",
                headers["idempotency-key"],
                request.headers,
                { adId: params.adId, threadId, commentId, action: "delete" },
              ),
            )
            .pipe(
              answer({
                CommentNotFound,
                CommentGone,
                ModerationUnavailable,
                ModerationPending,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const state = yield* handlingOf(commentId, atSurface("api", request.headers));
          const mod = state._tag === "Known" ? state.moderation : undefined;
          const status: "pending" | "done" | "failed" =
            mod?.action === "delete"
              ? mod.status._tag === "Done"
                ? "done"
                : mod.status._tag === "Failed"
                  ? "failed"
                  : "pending"
              : "pending";
          return {
            commentId: encodePublicCommentId(commentId),
            threadId,
            action: "delete" as const,
            status,
          };
        }),
      );
  }),
);

/**
 * The inbox posts group (`/api/v1/inbox/posts/:postId/like`), for reacting to
 * posts (including external posts resolved on demand).
 */
export const InboxPostsGroupLive = HttpApiBuilder.group(PublicApi, "inboxPosts", (handlers) =>
  Effect.gen(function* () {
    const inbox = yield* InboxApi.Client;

    const reactToPost = (
      action: "like" | "unlike",
      operation: string,
      {
        headers,
        params,
        query,
        request,
      }: {
        readonly headers: {
          readonly "peal-workspace"?: string;
          readonly "idempotency-key"?: string;
        };
        readonly params: { readonly postId: string };
        readonly query: {
          readonly socialAccountId?: string;
          readonly platformPostId?: string;
        };
        readonly request: { readonly headers: Headers.Headers };
      },
    ) =>
      Effect.gen(function* () {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const threadId = yield* resolveThreadIdForWriteWith(
          inbox,
          workspaceId,
          params.postId,
          query.socialAccountId,
          query.platformPostId,
          request.headers,
        );
        yield* inbox
          .ReactToPost(
            { threadId, action },
            yield* commandOptionsOf(
              workspaceId,
              operation,
              headers["idempotency-key"],
              request.headers,
              {
                threadId,
                action,
              },
            ),
          )
          .pipe(
            answer({
              ThreadNotFound,
              ReactionUnavailable,
              ReactionPending,
              CommandIdReused: () => IdempotencyKeyReused.make({}),
            }),
          );
        const threadState = yield* inbox.ThreadHandling.get(threadId, {
          headers: atSurface("api", request.headers),
        }).pipe(Effect.orElseSucceed(() => null));
        const react = threadState?._tag === "Known" ? threadState.reaction : undefined;
        const status: "pending" | "done" | "failed" =
          react?.action === action
            ? react.status._tag === "Done"
              ? "done"
              : react.status._tag === "Failed"
                ? "failed"
                : "pending"
            : "pending";
        return {
          threadId,
          action,
          status,
        };
      });

    return handlers
      .handle("like", (input) => reactToPost("like", "inboxPosts.like", input))
      .handle("unlike", (input) => reactToPost("unlike", "inboxPosts.unlike", input));
  }),
);
