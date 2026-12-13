import {
  createDirectMessagesByConversationId,
  createDirectMessagesByParticipantId,
  createPosts,
  deleteDirectMessagesEvents,
  deletePosts,
  getDirectMessagesEvents,
  getDirectMessagesEventsByConversationId,
  getDirectMessagesEventsByParticipantId,
  getUsersByUsername,
  hidePostsReply,
  likePost,
  unlikePost,
  uploadMedia,
} from "@distilled.cloud/x/x";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Participant } from "peal-domain-inbox/Conversation/ConversationStore";
import type { InboundAttachment } from "peal-domain-inbox/Conversation/RichPayload";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type MessageCalls,
  type MessagesRead,
  type ReadComment,
  type ReadConversation,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { bodyAs } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { answerAs } from "../SdkHttp.ts";
import { type Failed, kindOf, onX, says } from "./XApi.ts";
import { isSamePost, unescapedText } from "./XMatch.ts";
import { getX, isXProblem, linksOf, PostList, repliedTo, rfc3339, shownText } from "./XRest.ts";
import { type XSettings, xSettings } from "./XSettings.ts";

// The replies under an account's posts on X, for the inbox: read with the
// recent search (`conversation_id:<post>`, the last seven days X keeps
// there), and answered as a reply post (the SDK's `createPosts`). X has no
// idempotency key: a reply whose answer was lost is looked for among the
// account's replies since the call started, never sent again. X bills each
// post a search returns, so the operator turns X on in the inbox
// (`PEAL_INBOX_PLATFORMS`) knowingly. X documents no reviews, and Peal
// reads no messages there: those calls are refused before anything is
// sent (the inbox offers neither on X).

// The replies one read takes: pages of 100, ten at most.
const pageSize = 100;
const pages = 10;
const dmPages = 5;
const maxDmMediaBytes = 5 * 1024 * 1024;

// How far before the call the look-up searches, for clocks that disagree a little.
const clockSkew = Duration.minutes(2);

const DmEventItem = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  event_type: Schema.optionalKey(Schema.String),
  created_at: Schema.optionalKey(Schema.String),
  dm_conversation_id: Schema.optionalKey(Schema.String),
  sender_id: Schema.optionalKey(Schema.String),
  participant_ids: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  attachments: Schema.optionalKey(
    Schema.Struct({
      media_keys: Schema.String.pipe(Schema.Array, Schema.NullOr, Schema.optionalKey),
    }),
  ),
});

const DmUser = Schema.Struct({
  id: Schema.String,
  username: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
});

const DmMedia = Schema.Struct({
  media_key: Schema.String,
  type: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  preview_image_url: Schema.optionalKey(Schema.String),
});

const DmEventsPage = Schema.Struct({
  data: DmEventItem.pipe(Schema.Array, Schema.optionalKey),
  includes: Schema.optionalKey(
    Schema.Struct({
      users: DmUser.pipe(Schema.Array, Schema.optionalKey),
      media: DmMedia.pipe(Schema.Array, Schema.optionalKey),
    }),
  ),
  meta: Schema.optionalKey(
    Schema.Struct({
      next_token: Schema.optionalKey(Schema.String),
    }),
  ),
});

const SentDmAnswer = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      dm_conversation_id: Schema.String,
      dm_event_id: Schema.String,
    }),
  ),
});

const UserLookupAnswer = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      username: Schema.String,
      name: Schema.optionalKey(Schema.String),
    }),
  ),
});

const MediaUploadAnswer = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
    }),
  ),
});

const dmAttachmentTypeOf = (mediaType: string | undefined): InboundAttachment["type"] =>
  mediaType === "video" || mediaType === "animated_gif" ? "video" : "image";

export const xInbox = (settings: XSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const putOff = { _tag: "PutOff", until: null } as const;

    const readComments = ({
      secret,
      platformPostId,
    }: {
      readonly secret: Secret;
      readonly platformPostId: string;
    }) =>
      Effect.gen(function* () {
        if (!/^\d{1,20}$/u.test(platformPostId)) return { _tag: "Missing" } satisfies CommentsRead;
        const own = secret.account?.id ?? "";
        const comments: Array<ReadComment> = [];
        let next: string | undefined;
        for (let page = 0; page < pages; page += 1) {
          const answer = yield* getX(
            http,
            settings.api,
            secret.accessToken,
            "/2/tweets/search/recent",
            {
              query: `conversation_id:${platformPostId}`,
              max_results: String(pageSize),
              "tweet.fields": "author_id,created_at,referenced_tweets,display_text_range,entities",
              expansions: "author_id",
              "user.fields": "username,name",
              ...(next === undefined ? {} : { next_token: next }),
            },
          ).pipe(Effect.option);
          if (Option.isNone(answer)) return putOff;
          const { status } = answer.value;
          if (status === 401 && isXProblem(answer.value))
            return yield* InboxRefused.make({ reason: "reconnectNeeded" });
          if (status !== 200) return putOff;
          const list = bodyAs(PostList)(answer.value);
          if (Option.isNone(list)) return putOff;
          const users = new Map((list.value.includes?.users ?? []).map((user) => [user.id, user]));
          for (const post of list.value.data ?? []) {
            const writtenAt = Option.getOrUndefined(DateTime.make(post.created_at ?? ""));
            if (writtenAt === undefined) continue;
            const author = post.author_id === undefined ? undefined : users.get(post.author_id);
            const parent = repliedTo(post);
            comments.push({
              platformCommentId: post.id,
              parentId: parent === null || parent === platformPostId ? null : parent,
              author:
                post.author_id === undefined
                  ? null
                  : {
                      platformId: post.author_id,
                      handle: author === undefined ? "" : `@${author.username}`,
                      displayName: author?.name ?? null,
                    },
              fromSocialAccount: post.author_id === own,
              text: unescapedText(shownText(post)),
              permalink:
                author === undefined ? null : `https://x.com/${author.username}/status/${post.id}`,
              writtenAt: DateTime.toUtc(writtenAt),
            });
          }
          next = list.value.meta?.next_token;
          if (next === undefined) break;
        }

        // The recent search reaches seven days back only: a read never proves a reply gone.
        return { _tag: "Read", complete: false, comments, refreshBy: null } satisfies CommentsRead;
      });

    /** What X's refusal of a reply means for the inbox; a 5xx may have made it. */
    const replyFailed = (failed: Failed): Effect.Effect<Sending, InboxRefused> => {
      if (failed._tag === "NoAnswer") {
        return failed.noAnswer.sent === "unsent"
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
      }
      if (failed._tag === "Unreadable" || failed.status >= 500)
        return Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
      if (failed.status === 401)
        return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      if (failed.status === 429) return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
      if (failed.status === 402 || kindOf(failed.problem) === "usage-capped")
        return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
      if (
        failed.status === 404 ||
        kindOf(failed.problem) === "resource-not-found" ||
        says(failed.problem, "deleted")
      ) {
        return Effect.fail(InboxRefused.make({ reason: "commentGone" }));
      }
      return Effect.fail(InboxRefused.make({ reason: "refused" }));
    };

    const reply = ({
      secret,
      text,
      platformCommentId,
    }: {
      readonly secret: Secret;
      readonly text: string;
      readonly platformCommentId: string;
    }) =>
      createPosts({ text, reply: { in_reply_to_tweet_id: platformCommentId } }).pipe(
        onX(settings.api.origin, secret.accessToken),
        Effect.provideService(PlatformHttp, http),
        Effect.map((created): Sending =>
          created.data === undefined
            ? { _tag: "Unconfirmed", reason: "noResponse" }
            : {
                _tag: "Sent",
                platformReplyId: created.data.id,
                permalink: `https://x.com/i/status/${created.data.id}`,
              },
        ),
        Effect.catch(replyFailed),
      );

    /** Looks the reply up among the account's replies since the call started: found, it was sent; else unconfirmed, never sent again. */
    const findReply = (call: {
      readonly secret: Secret;
      readonly text: string;
      readonly platformCommentId: string;
      readonly startedAt: DateTime.Utc;
    }) =>
      Effect.gen(function* () {
        const unconfirmed: Sending = { _tag: "Unconfirmed", reason: "noResponse" };
        const user = call.secret.account?.id;
        if (user === undefined || user === "") return unconfirmed;
        const answer = yield* getX(
          http,
          settings.api,
          call.secret.accessToken,
          `/2/users/${encodeURIComponent(user)}/tweets`,
          {
            exclude: "retweets",
            max_results: "20",
            start_time: call.startedAt.pipe(
              DateTime.subtractDuration(clockSkew),
              DateTime.toEpochMillis,
              rfc3339,
            ),
            "tweet.fields": "display_text_range,entities,referenced_tweets",
          },
        ).pipe(Effect.option);
        if (Option.isNone(answer)) return unconfirmed;
        if (answer.value.status === 401 && isXProblem(answer.value))
          return yield* InboxRefused.make({ reason: "reconnectNeeded" });

        const listed = answer.value.status === 200 ? bodyAs(PostList)(answer.value) : Option.none();
        const found = Option.getOrElse(
          Option.map(listed, ({ data }) => data ?? []),
          () => [],
        ).filter(
          (post) =>
            repliedTo(post) === call.platformCommentId &&
            isSamePost(call.text, { text: shownText(post), linksTo: linksOf(post) }),
        );
        const [only, ...others] = found;
        if (only === undefined || others.length > 0) return unconfirmed;
        const sent: Sending = {
          _tag: "Sent",
          platformReplyId: only.id,
          permalink: `https://x.com/i/status/${only.id}`,
        };
        return sent;
      });

    const actionFailed = (
      failed: Failed,
      treatGoneAsDone: boolean,
    ): Effect.Effect<void, InboxRefused> => {
      if (failed._tag !== "Answered")
        return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
      if (failed.status === 401)
        return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      if (failed.status === 429) return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
      if (
        failed.status >= 500 ||
        failed.status === 402 ||
        kindOf(failed.problem) === "usage-capped"
      )
        return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
      if (
        failed.status === 404 ||
        kindOf(failed.problem) === "resource-not-found" ||
        says(failed.problem, "deleted")
      ) {
        return treatGoneAsDone
          ? Effect.void
          : Effect.fail(InboxRefused.make({ reason: "commentGone" }));
      }
      return Effect.fail(InboxRefused.make({ reason: "refused" }));
    };

    const reactTweet = (secret: Secret, tweetId: string, action: "like" | "unlike") => {
      const userId = secret.account?.id;
      if (userId === undefined || userId === "")
        return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      return (
        action === "like"
          ? likePost({ id: userId, tweet_id: tweetId })
          : unlikePost({ id: userId, tweet_id: tweetId })
      ).pipe(
        onX(settings.api.origin, secret.accessToken),
        Effect.provideService(PlatformHttp, http),
        Effect.asVoid,
        Effect.catch((failed) => actionFailed(failed, action === "unlike")),
      );
    };

    const dmFailed = (failed: Failed): Effect.Effect<Sending, InboxRefused> => {
      if (failed._tag === "NoAnswer") {
        return failed.noAnswer.sent === "unsent"
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
      }
      if (failed._tag === "Unreadable" || failed.status >= 500) {
        return Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
      }
      if (failed.status === 401) {
        return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      }
      if (failed.status === 429) {
        return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
      }
      if (failed.status === 402 || kindOf(failed.problem) === "usage-capped") {
        return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
      }
      if (failed.status === 404 || kindOf(failed.problem) === "resource-not-found") {
        return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
      }
      return Effect.fail(InboxRefused.make({ reason: "refused" }));
    };

    const uploadDmMedia = (secret: Secret, url: string, type: "image" | "video") =>
      Effect.gen(function* () {
        const parsed = yield* Effect.try({
          try: () => new URL(url),
          catch: () => InboxRefused.make({ reason: "refused" }),
        });
        const downloaded = yield* http
          .send({
            url: parsed,
            method: "GET",
            headers: {},
            body: null,
            maxBytes: maxDmMediaBytes,
          })
          .pipe(Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })));
        if (downloaded.status < 200 || downloaded.status >= 300) {
          return yield* InboxRefused.make({ reason: "refused" });
        }
        const uploaded = yield* uploadMedia({
          media: Buffer.from(downloaded.body).toString("base64"),
          media_category: type === "video" ? "dm_video" : "dm_image",
        }).pipe(
          answerAs(MediaUploadAnswer),
          onX(settings.api.origin, secret.accessToken),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError((failed) => {
            if (failed._tag === "Answered") {
              if (failed.status === 401) return InboxRefused.make({ reason: "reconnectNeeded" });
              if (failed.status === 429) return InboxRefused.make({ reason: "rateLimited" });
              if (failed.status < 500 && failed.status !== 402)
                return InboxRefused.make({ reason: "refused" });
            }
            return InboxRefused.make({ reason: "platformUnavailable" });
          }),
        );
        const mediaId = uploaded.data?.id;
        if (mediaId === undefined || mediaId === "") {
          return yield* InboxRefused.make({ reason: "platformUnavailable" });
        }

        return mediaId;
      });

    const messages: MessageCalls = {
      read: ({ secret }) =>
        Effect.gen(function* () {
          const own = secret.account?.id ?? "";
          const users = new Map<string, { readonly username?: string; readonly name?: string }>();
          const mediaMap = new Map<
            string,
            {
              readonly type?: string;
              readonly url?: string;
              readonly preview_image_url?: string;
            }
          >();
          const grouped = new Map<
            string,
            {
              readonly participantIds: Set<string>;
              readonly messages: Array<ReadConversation["messages"][number]>;
              latestId: string | null;
            }
          >();
          let nextToken: string | undefined;
          for (let page = 0; page < dmPages; page += 1) {
            const answer = yield* getDirectMessagesEvents({
              max_results: pageSize,
              event_types: ["MessageCreate"],
              dm_event_fields: [
                "id",
                "text",
                "event_type",
                "created_at",
                "dm_conversation_id",
                "sender_id",
                "participant_ids",
                "attachments",
              ],
              expansions: ["sender_id", "participant_ids", "attachments.media_keys"],
              user_fields: ["id", "name", "username"],
              media_fields: ["media_key", "type", "url", "preview_image_url"],
              ...(nextToken === undefined ? {} : { pagination_token: nextToken }),
            }).pipe(
              answerAs(DmEventsPage),
              onX(settings.api.origin, secret.accessToken),
              Effect.provideService(PlatformHttp, http),
              Effect.result,
            );
            if (answer._tag === "Failure") {
              const failed = answer.failure;
              if (failed._tag === "Answered") {
                if (failed.status === 401) {
                  return yield* InboxRefused.make({ reason: "reconnectNeeded" });
                }
                if (failed.status === 403) {
                  return { _tag: "Ungranted" } satisfies MessagesRead;
                }
              }
              return putOff;
            }
            const body = answer.success;
            for (const user of body.includes?.users ?? []) {
              users.set(user.id, {
                ...(user.username === undefined ? {} : { username: user.username }),
                ...(user.name === undefined ? {} : { name: user.name }),
              });
            }
            for (const item of body.includes?.media ?? []) {
              mediaMap.set(item.media_key, {
                ...(item.type === undefined ? {} : { type: item.type }),
                ...(item.url === undefined ? {} : { url: item.url }),
                ...(item.preview_image_url === undefined
                  ? {}
                  : { preview_image_url: item.preview_image_url }),
              });
            }
            for (const event of body.data ?? []) {
              if (event.event_type !== undefined && event.event_type !== "MessageCreate") {
                continue;
              }
              const convId = event.dm_conversation_id;
              const eventId = event.id;
              if (convId === undefined || eventId === undefined) continue;
              const sentAt = Option.getOrUndefined(DateTime.make(event.created_at ?? ""));
              if (sentAt === undefined) continue;
              let bucket = grouped.get(convId);
              if (bucket === undefined) {
                bucket = { participantIds: new Set<string>(), messages: [], latestId: null };
                grouped.set(convId, bucket);
              }
              if (bucket.latestId === null) bucket.latestId = eventId;
              for (const pid of event.participant_ids ?? []) {
                if (pid !== own) bucket.participantIds.add(pid);
              }
              if (event.sender_id !== undefined && event.sender_id !== own) {
                bucket.participantIds.add(event.sender_id);
              }
              const mediaKeys = event.attachments?.media_keys ?? [];
              const attachments: Array<InboundAttachment> = mediaKeys.map((key, index) => {
                const media = mediaMap.get(key);
                return {
                  index,
                  type: dmAttachmentTypeOf(media?.type),
                  platformAttachmentId: key,
                  url: media?.url ?? media?.preview_image_url ?? null,
                  mimeType: null,
                  filename: null,
                  size: null,
                };
              });
              bucket.messages.push({
                platformMessageId: eventId,
                fromSocialAccount: event.sender_id === own,
                senderId: event.sender_id ?? null,
                text: unescapedText(event.text ?? ""),
                sentAt: DateTime.toUtc(sentAt),
                files: attachments.length,
                ...(attachments.length > 0 ? { attachments } : {}),
              });
            }
            nextToken = body.meta?.next_token;
            if (nextToken === undefined) break;
          }

          const conversations: Array<ReadConversation> = [];
          for (const [platformConversationId, bucket] of grouped) {
            const participants: Array<Participant> = [...bucket.participantIds].map((pid) => {
              const user = users.get(pid);
              return {
                platformId: pid,
                handle: user?.username === undefined ? "" : `@${user.username}`,
                displayName: user?.name ?? null,
              };
            });
            conversations.push({
              platformConversationId,
              participants,
              request: false,
              revision: bucket.latestId,
              complete: false,
              messages: bucket.messages,
              deleted: [],
            });
          }
          return {
            _tag: "Read",
            listedWhole: false,
            conversations,
          } satisfies MessagesRead;
        }),
      send: ({ secret, platformConversationId, text, attachments }) =>
        Effect.gen(function* () {
          let mediaAttachments: Array<{ readonly media_id: string }> | undefined;
          const first = attachments?.[0];
          if (first !== undefined) {
            if (first.type !== "image" && first.type !== "video") {
              return yield* InboxRefused.make({ reason: "refused" });
            }
            const mediaId = yield* uploadDmMedia(secret, first.url, first.type);
            mediaAttachments = [{ media_id: mediaId }];
          }
          const payload = {
            ...(text.trim().length > 0 ? { text } : {}),
            ...(mediaAttachments === undefined ? {} : { attachments: mediaAttachments }),
          };
          const call = platformConversationId.startsWith("with:")
            ? createDirectMessagesByParticipantId({
                participant_id: platformConversationId.slice("with:".length),
                ...payload,
              })
            : createDirectMessagesByConversationId({
                dm_conversation_id: platformConversationId,
                ...payload,
              });
          return yield* call.pipe(
            answerAs(SentDmAnswer),
            onX(settings.api.origin, secret.accessToken),
            Effect.provideService(PlatformHttp, http),
            Effect.map((created): Sending =>
              created.data === undefined
                ? { _tag: "Unconfirmed", reason: "noResponse" }
                : {
                    _tag: "Sent",
                    platformReplyId: created.data.dm_event_id,
                    permalink: null,
                  },
            ),
            Effect.catch(dmFailed),
          );
        }),
      find: ({ secret, platformConversationId, text, startedAt }) =>
        Effect.gen(function* () {
          const unconfirmed: Sending = { _tag: "Unconfirmed", reason: "noResponse" };
          const own = secret.account?.id;
          if (own === undefined || own === "") return unconfirmed;
          const query = {
            max_results: 20,
            event_types: ["MessageCreate"] as Array<string>,
            dm_event_fields: ["id", "text", "created_at", "sender_id"] as Array<string>,
          };
          const call = platformConversationId.startsWith("with:")
            ? getDirectMessagesEventsByParticipantId({
                participant_id: platformConversationId.slice("with:".length),
                ...query,
              })
            : getDirectMessagesEventsByConversationId({
                id: platformConversationId,
                ...query,
              });
          const answer = yield* call.pipe(
            answerAs(DmEventsPage),
            onX(settings.api.origin, secret.accessToken),
            Effect.provideService(PlatformHttp, http),
            Effect.result,
          );
          if (answer._tag === "Failure") {
            if (answer.failure._tag === "Answered" && answer.failure.status === 401) {
              return yield* InboxRefused.make({ reason: "reconnectNeeded" });
            }
            return unconfirmed;
          }

          const sinceMs = DateTime.toEpochMillis(DateTime.subtractDuration(startedAt, clockSkew));
          const normalized = text.trim();
          const matches = (answer.success.data ?? []).filter((event) => {
            if (event.sender_id !== own || event.id === undefined) return false;
            const sentAt = Option.getOrUndefined(DateTime.make(event.created_at ?? ""));
            if (sentAt === undefined || DateTime.toEpochMillis(sentAt) < sinceMs) return false;
            return unescapedText(event.text ?? "").trim() === normalized;
          });
          const [only, ...others] = matches;
          if (only?.id === undefined || others.length > 0) return unconfirmed;
          return {
            _tag: "Sent",
            platformReplyId: only.id,
            permalink: null,
          } satisfies Sending;
        }),
      openConversation: ({ secret, participantId, participantUsername }) =>
        Effect.gen(function* () {
          const rawId = participantId?.trim() ?? "";
          if (rawId !== "") {
            if (!/^\d{1,20}$/u.test(rawId)) {
              return yield* InboxRefused.make({ reason: "refused" });
            }
            return {
              platformConversationId: `with:${rawId}`,
              participant: {
                platformId: rawId,
                handle: participantUsername?.trim() ?? "",
                displayName: null,
              },
            };
          }
          const username = (participantUsername ?? "").trim().replace(/^@/u, "");
          if (username === "") {
            return yield* InboxRefused.make({ reason: "refused" });
          }
          const lookedUp = yield* getUsersByUsername({ username }).pipe(
            answerAs(UserLookupAnswer),
            onX(settings.api.origin, secret.accessToken),
            Effect.provideService(PlatformHttp, http),
            Effect.mapError((failed) => {
              if (failed._tag === "Answered") {
                if (failed.status === 401) return InboxRefused.make({ reason: "reconnectNeeded" });
                if (failed.status === 429) return InboxRefused.make({ reason: "rateLimited" });
                if (failed.status === 404) return InboxRefused.make({ reason: "conversationGone" });
                if (failed.status < 500 && failed.status !== 402)
                  return InboxRefused.make({ reason: "refused" });
              }
              return InboxRefused.make({ reason: "platformUnavailable" });
            }),
          );
          const user = lookedUp.data;
          if (user === undefined) {
            return yield* InboxRefused.make({ reason: "conversationGone" });
          }

          return {
            platformConversationId: `with:${user.id}`,
            participant: {
              platformId: user.id,
              handle: `@${user.username}`,
              displayName: user.name ?? null,
            },
          };
        }),
      deleteMessage: ({ secret, platformMessageId }) =>
        deleteDirectMessagesEvents({ event_id: platformMessageId }).pipe(
          onX(settings.api.origin, secret.accessToken),
          Effect.provideService(PlatformHttp, http),
          Effect.asVoid,
          Effect.catch((failed) => actionFailed(failed, true)),
        ),
    };

    const adapter = {
      comments: {
        read: readComments,
        reply,
        findReply,
        comment: ({ platformPostId, ...rest }) =>
          reply({ ...rest, platformCommentId: platformPostId }),
        findComment: ({ platformPostId, ...rest }) =>
          findReply({ ...rest, platformCommentId: platformPostId }),
      },
      messages,
      moderate: ({ secret, platformCommentId, action }) =>
        action !== "hide" && action !== "unhide" && action !== "delete"
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : (action === "delete"
              ? deletePosts({ id: platformCommentId }).pipe(
                  onX(settings.api.origin, secret.accessToken),
                  Effect.asVoid,
                )
              : hidePostsReply({ tweet_id: platformCommentId, hidden: action === "hide" }).pipe(
                  onX(settings.api.origin, secret.accessToken),
                  Effect.asVoid,
                )
            ).pipe(
              Effect.provideService(PlatformHttp, http),
              Effect.catch((failed) => actionFailed(failed, action === "delete")),
            ),
      likeComment: ({ secret, platformCommentId, action }) =>
        reactTweet(secret, platformCommentId, action),
      likePost: ({ secret, platformPostId, action }) => reactTweet(secret, platformPostId, action),
    } satisfies InboxAdapter;
    return adapter;
  });

/** The inbox registry's entry: X's adapter where the operator registered an app. */
export const xInboxEntry = Effect.gen(function* () {
  const settings = yield* xSettings;

  return settings === null ? {} : { x: yield* xInbox(settings) };
}).pipe(Effect.orDie);
