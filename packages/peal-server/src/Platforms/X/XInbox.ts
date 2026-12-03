import {
  createPosts,
  deletePosts,
  hidePostsReply,
  likePost,
  unlikePost,
} from "@distilled.cloud/x/x";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type ReadComment,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { bodyAs } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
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

// How far before the call the look-up searches, for clocks that disagree a little.
const clockSkew = Duration.minutes(2);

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
