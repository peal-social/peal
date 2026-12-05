import {
  createCommentLikes,
  createIGCommentReplies,
  createIGMediaComments,
  createIGUserForIGOnlyAPIMentions,
  createIGUserForIGOnlyAPISubscribedApps,
  createIGUserMentions,
  createPostLikes,
  deleteCommentLikes,
  deleteIGComment,
  deleteIGUserForIGOnlyAPISubscribedApps,
  deletePostLikes,
  getIGUser,
  listIGCommentReplies,
  listIGMediaComments,
  listIGUserForIGOnlyAPITags,
  listIGUserTags,
  updateIGComment,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type CommentsRead,
  type InboxAdapter,
  type MentionCalls,
  type MentionsRead,
  type ReadComment,
  type ReadMention,
  type Sending,
  type CommentCalls,
  InboxRefused,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import {
  appSecretProof,
  type As,
  decoded,
  exchange,
  graph,
  type GraphUsage,
  graphVersion,
  IdText,
  instantOf,
  type MetaApp,
  type MetaHosts,
  nextCursor,
  Paging,
  refusalOf,
  versioned,
} from "../Meta/Graph.ts";
import {
  foundAmong,
  inboxUsage,
  type MessagingSettings,
  metaMessages,
  moderated,
  readFailed,
  refusedAs,
  replyCodes,
  sendFailed,
} from "../Meta/MetaInbox.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { instagramLoginMessageScope, instagramPageMessageScopes } from "./InstagramAdapter.ts";

// An Instagram account's comments and messages, by either way in (old
// server's `instagram-engagement.ts`, on this contract): `GET
// /{media}/comments` lists the top-level comments, each with its replies
// nested, 25 a page; a reply to a comment is `POST /{comment}/replies`;
// Meta takes no idempotency key, so a reply a run may have sent is looked
// for among the comment's replies. Messages and private replies are
// Instagram's through the Conversations and Send APIs
// (`Meta/MetaInbox.ts`). An account has no reviews.

const Author = Schema.Struct({ id: IdText, username: Schema.optional(Schema.String) });
const CommentFields = {
  id: Schema.String,
  text: Schema.optional(Schema.String),
  timestamp: Schema.String,
  username: Schema.optional(Schema.String),
  from: Schema.optional(Author),
};
const Comments = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      ...CommentFields,
      replies: Schema.optional(Schema.Struct({ data: Schema.Array(Schema.Struct(CommentFields)) })),
    }),
  ),
  paging: Paging,
});
const Replies = Schema.Struct({ data: Schema.Array(Schema.Struct(CommentFields)), paging: Paging });
const Made = Schema.Struct({ id: Schema.String });
const TaggedMedia = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: IdText,
      caption: Schema.optional(Schema.String),
      timestamp: Schema.optional(Schema.String),
      permalink: Schema.optional(Schema.String),
      username: Schema.optional(Schema.String),
    }),
  ),
  paging: Paging,
});
const FollowerProfile = Schema.Struct({
  is_user_follow_business: Schema.optional(Schema.Boolean),
});

const maxPages = 20;

export const instagramInbox = (settings: {
  readonly metaApp: MetaApp | null;
  readonly hosts: MetaHosts;
  readonly messaging?: MessagingSettings;
}) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const viaLogin = (secret: Secret) => secret.account?.server === "instagramLogin";
    const as = (secret: Secret): As =>
      viaLogin(secret)
        ? { token: secret.accessToken, origin: settings.hosts.instagramGraph, proofOf: null }
        : {
            token: secret.accessToken,
            origin: settings.hosts.facebookGraph,
            proofOf: settings.metaApp,
          };
    const on = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, MetaBusinessOpContext>,
      observe?: (usage: GraphUsage) => void,
    ) => graph(as(secret), {}, observe)(effect).pipe(Effect.provideService(PlatformHttp, http));
    const accountOf = (secret: Secret) => secret.account?.id ?? "";

    const readOf = (
      secret: Secret,
      comment: {
        readonly id: string;
        readonly text?: string | undefined;
        readonly timestamp: string;
        readonly username?: string | undefined;
        readonly from?: typeof Author.Type | undefined;
      },
      parentId: string | null,
    ): ReadComment | null => {
      const written = instantOf(comment.timestamp);
      if (written === null) return null;
      const authorId = comment.from === undefined ? null : String(comment.from.id);
      const username = comment.from?.username ?? comment.username;
      return {
        platformCommentId: comment.id,
        parentId,
        author:
          authorId === null
            ? null
            : {
                platformId: authorId,
                handle: username === undefined ? "" : `@${username}`,
                displayName: null,
              },
        fromSocialAccount: authorId === accountOf(secret),
        text: comment.text ?? "",
        permalink: null,
        writtenAt: DateTime.makeUnsafe(written.getTime()),
      };
    };

    const readComments: CommentCalls["read"] = ({ secret, platformPostId }) =>
      Effect.gen(function* () {
        const comments: Array<ReadComment> = [];
        const usage = inboxUsage();
        let after: string | null = null;
        for (let page = 0; page < maxPages; page += 1) {
          // Meta's limits near: what was read is kept, the rest waits for the next run.
          if (usage.past())
            return {
              _tag: "Read",
              complete: false,
              comments,
              refreshBy: null,
            } satisfies CommentsRead;
          const listed = yield* on(
            secret,
            listIGMediaComments({
              ig_media_id: platformPostId,
              fields: [
                "id",
                "text",
                "timestamp",
                "username",
                "from",
                "replies{id,text,timestamp,username,from}",
              ],
              limit: 25,
              ...(after === null ? {} : { after }),
            }),
            usage.observe,
          ).pipe(Effect.flatMap(decoded(Comments)));
          for (const comment of listed.data) {
            const top = readOf(secret, comment, null);
            if (top !== null) comments.push(top);
            for (const reply of comment.replies?.data ?? []) {
              const read = readOf(secret, reply, comment.id);
              if (read !== null) comments.push(read);
            }
          }
          after = nextCursor(listed.paging);
          if (after === null)
            return {
              _tag: "Read",
              complete: true,
              comments,
              refreshBy: null,
            } satisfies CommentsRead;
        }
        return { _tag: "Read", complete: false, comments, refreshBy: null } satisfies CommentsRead;
      }).pipe(
        Effect.catch((failed) => {
          if (failed._tag === "Answered" && refusalOf(failed)._tag === "gone") {
            return on(secret, getIGUser({ ig_user_id: accountOf(secret), fields: ["id"] })).pipe(
              Effect.match({
                onFailure: (): CommentsRead => ({ _tag: "PutOff", until: null }),
                onSuccess: (): CommentsRead => ({ _tag: "Missing" }),
              }),
            );
          }
          return readFailed(failed);
        }),
      );

    const reply: CommentCalls["reply"] = ({ secret, platformCommentId, text }) =>
      on(secret, createIGCommentReplies({ ig_comment_id: platformCommentId, message: text })).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.matchEffect({
          onFailure: (failed) => sendFailed(failed, replyCodes),
          onSuccess: ({ id }) =>
            Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: id, permalink: null }),
        }),
      );

    const findReply: CommentCalls["findReply"] = ({ secret, platformCommentId, text, startedAt }) =>
      on(
        secret,
        listIGCommentReplies({
          ig_comment_id: platformCommentId,
          fields: ["id", "text", "timestamp", "from"],
          limit: 100,
        }),
      ).pipe(
        Effect.flatMap(decoded(Replies)),
        Effect.map(({ data, paging }) =>
          nextCursor(paging) !== null
            ? ({ _tag: "Unconfirmed", reason: "interrupted" } satisfies Sending)
            : foundAmong(
                data.map((each) => ({
                  id: each.id,
                  fromAccount:
                    each.from !== undefined && String(each.from.id) === accountOf(secret),
                  text: each.text ?? "",
                  at: instantOf(each.timestamp),
                })),
                text,
                startedAt,
              ),
        ),
        Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "interrupted" })),
      );

    const comment: NonNullable<CommentCalls["comment"]> = ({ secret, platformPostId, text }) =>
      on(secret, createIGMediaComments({ ig_media_id: platformPostId, message: text })).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.matchEffect({
          onFailure: (failed) => sendFailed(failed, replyCodes),
          onSuccess: ({ id }) =>
            Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: id, permalink: null }),
        }),
      );

    const findComment: NonNullable<CommentCalls["findComment"]> = ({
      secret,
      platformPostId,
      text,
      startedAt,
    }) =>
      on(
        secret,
        listIGMediaComments({
          ig_media_id: platformPostId,
          fields: ["id", "text", "timestamp", "from"],
          limit: 100,
        }),
      ).pipe(
        Effect.flatMap(decoded(Replies)),
        Effect.map(({ data, paging }) =>
          nextCursor(paging) !== null
            ? ({ _tag: "Unconfirmed", reason: "interrupted" } satisfies Sending)
            : foundAmong(
                data.map((each) => ({
                  id: each.id,
                  fromAccount:
                    each.from !== undefined && String(each.from.id) === accountOf(secret),
                  text: each.text ?? "",
                  at: instantOf(each.timestamp),
                })),
                text,
                startedAt,
              ),
        ),
        Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "interrupted" })),
      );

    const readMentions: MentionCalls["read"] = ({ secret }) =>
      Effect.gen(function* () {
        const accountId = accountOf(secret);
        if (accountId === "") return { _tag: "PutOff", until: null } satisfies MentionsRead;
        const mentions: Array<ReadMention> = [];
        const usage = inboxUsage();
        let after: string | null = null;
        for (let page = 0; page < 10; page += 1) {
          if (usage.past())
            return mentions.length === 0
              ? yield* usage.putOff
              : ({ _tag: "Read", complete: false, mentions } satisfies MentionsRead);
          const listed = yield* (
            viaLogin(secret)
              ? on(
                  secret,
                  listIGUserForIGOnlyAPITags({
                    ig_user_for_ig_only_api_id: accountId,
                    fields: ["id", "caption", "timestamp", "permalink", "username"],
                    limit: 25,
                    ...(after === null ? {} : { after }),
                  }),
                  usage.observe,
                )
              : on(
                  secret,
                  listIGUserTags({
                    ig_user_id: accountId,
                    fields: ["id", "caption", "timestamp", "permalink", "username"],
                    limit: 25,
                    ...(after === null ? {} : { after }),
                  }),
                  usage.observe,
                )
          ).pipe(Effect.flatMap(decoded(TaggedMedia)));
          for (const item of listed.data) {
            const mentioned = item.timestamp === undefined ? null : instantOf(item.timestamp);
            if (mentioned === null) continue;
            const id = String(item.id);
            mentions.push({
              platformMentionId: id,
              kind: "media",
              mediaId: id,
              commentId: null,
              author:
                item.username === undefined || item.username === ""
                  ? null
                  : {
                      platformId: item.username,
                      handle: item.username.startsWith("@") ? item.username : `@${item.username}`,
                      displayName: null,
                    },
              text: item.caption ?? "",
              permalink: item.permalink ?? null,
              mentionedAt: DateTime.makeUnsafe(mentioned.getTime()),
            });
          }
          after = nextCursor(listed.paging);
          if (after === null)
            return { _tag: "Read", complete: true, mentions } satisfies MentionsRead;
        }
        return { _tag: "Read", complete: false, mentions } satisfies MentionsRead;
      }).pipe(
        Effect.catch((failed) => {
          if (failed._tag === "Answered") {
            const refusal = refusalOf(failed);
            if (refusal._tag === "token" && refusal.permission)
              return Effect.succeed<MentionsRead>({ _tag: "PutOff", until: null });
          }
          return readFailed(failed);
        }),
      );

    const replyToMention: MentionCalls["reply"] = ({ secret, mediaId, commentId, text }) => {
      const accountId = accountOf(secret);
      if (accountId === "" || mediaId === null || mediaId === "") {
        return Effect.fail(InboxRefused.make({ reason: "refused" }));
      }
      return (
        viaLogin(secret)
          ? on(
              secret,
              createIGUserForIGOnlyAPIMentions({
                ig_user_for_ig_only_api_id: accountId,
                media_id: mediaId,
                ...(commentId === null ? {} : { comment_id: commentId }),
                message: text,
              }),
            )
          : on(
              secret,
              createIGUserMentions({
                ig_user_id: accountId,
                media_id: mediaId,
                ...(commentId === null ? {} : { comment_id: commentId }),
                message: text,
              }),
            )
      ).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.matchEffect({
          onFailure: (failed) => sendFailed(failed, replyCodes),
          onSuccess: ({ id }) =>
            Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: id, permalink: null }),
        }),
      );
    };

    const messages = metaMessages(
      http,
      as,
      "instagram",
      (secret) =>
        secret.scopes === undefined
          ? true
          : viaLogin(secret)
            ? secret.scopes.includes(instagramLoginMessageScope)
            : instagramPageMessageScopes.every((scope) => secret.scopes?.includes(scope)),
      settings.messaging,
    );

    const adapter = {
      comments: { read: readComments, reply, findReply, comment, findComment },
      mentions: { read: readMentions, reply: replyToMention },
      // Hides, shows or deletes someone's comment under the account's post (`POST /{comment}` `hide`, `DELETE /{comment}`).
      moderate: ({ secret, platformCommentId, action }) =>
        action !== "hide" && action !== "unhide" && action !== "delete"
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : moderated(
              action,
              action === "delete"
                ? on(secret, deleteIGComment({ ig_comment_id: platformCommentId }))
                : on(
                    secret,
                    updateIGComment({ ig_comment_id: platformCommentId, hide: action === "hide" }),
                  ),
            ),
      // Like / unlike via Facebook Graph API (Facebook Login only; Instagram Login tokens do not expose likes).
      likeComment: ({ secret, platformCommentId, action }) =>
        viaLogin(secret)
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : (action === "like"
              ? on(secret, createCommentLikes({ comment_id: platformCommentId })).pipe(
                  Effect.asVoid,
                )
              : on(secret, deleteCommentLikes({ comment_id: platformCommentId })).pipe(
                  Effect.asVoid,
                )
            ).pipe(
              Effect.catch((failed) =>
                action === "unlike" &&
                failed._tag === "Answered" &&
                refusalOf(failed)._tag === "gone"
                  ? Effect.void
                  : Effect.fail(refusedAs(failed)),
              ),
            ),
      likePost: ({ secret, platformPostId, action }) =>
        viaLogin(secret)
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : (action === "like"
              ? on(secret, createPostLikes({ post_id: platformPostId })).pipe(Effect.asVoid)
              : on(secret, deletePostLikes({ post_id: platformPostId })).pipe(Effect.asVoid)
            ).pipe(
              Effect.catch((failed) =>
                action === "unlike" &&
                failed._tag === "Answered" &&
                refusalOf(failed)._tag === "gone"
                  ? Effect.void
                  : Effect.fail(refusedAs(failed)),
              ),
            ),
      messages: {
        ...messages.messages,
        // Instagram Login's webhook subscription to the account's messages (`POST /me/subscribed_apps`), renewed daily, dropped
        // once they are off. An account reached through its Page has its events carried by the Page's subscription.
        follow: ({ secret }) =>
          viaLogin(secret)
            ? on(
                secret,
                createIGUserForIGOnlyAPISubscribedApps({
                  ig_user_for_ig_only_api_id: "me",
                  subscribed_fields: ["messages"],
                }),
              ).pipe(
                Effect.asVoid,
                Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })),
              )
            : Effect.void,
        unfollow: ({ secret }) =>
          viaLogin(secret)
            ? on(
                secret,
                deleteIGUserForIGOnlyAPISubscribedApps({ ig_user_for_ig_only_api_id: "me" }),
              ).pipe(
                Effect.asVoid,
                Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })),
              )
            : Effect.void,
      },
      privateReplies: messages.privateReplies,
      // Live Instagram Messaging User Profile API check (`GET /{igsid}?fields=is_user_follow_business`).
      checkFollower: ({ secret, platformUserId }) => {
        const reached = as(secret);
        const url = versioned(
          reached.origin,
          graphVersion,
          `/${encodeURIComponent(platformUserId)}`,
        );
        url.searchParams.set("fields", "is_user_follow_business");
        if (reached.proofOf !== null) {
          url.searchParams.set(
            "appsecret_proof",
            appSecretProof(reached.token, reached.proofOf.appSecret),
          );
        }
        return exchange(
          {
            url,
            method: "GET",
            headers: { authorization: `Bearer ${reached.token}`, accept: "application/json" },
          },
          FollowerProfile,
        ).pipe(
          Effect.map((profile) => profile.is_user_follow_business === true),
          Effect.mapError(refusedAs),
          Effect.provideService(PlatformHttp, http),
        );
      },
    } satisfies InboxAdapter;
    return adapter;
  });
