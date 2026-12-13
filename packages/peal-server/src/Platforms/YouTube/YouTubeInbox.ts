import {
  deleteComments,
  insertComments,
  insertCommentThreads,
  listComments,
  listCommentThreads,
  setModerationStatusComments,
} from "@distilled.cloud/gcp/youtube_v3";
import type { Comment } from "@distilled.cloud/gcp/youtube_v3";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import {
  type InboxAdapter,
  InboxRefused,
  type ReadComment,
  type Sending,
  type CommentCalls,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import {
  exhaustToday,
  QuotaLedger,
  quotaBuckets,
  spendToday,
  untilQuotaReset,
} from "../Google/Quota.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { canComment } from "./YouTubeAdapter.ts";
import { isTokenRefusal } from "./YouTubeErrors.ts";

// A YouTube channel's comments, from the old server's engagement reader
// (`engagement/infrastructure/platforms/youtube/` on main), through the
// SDK (`commentThreads.list`, `comments.list`, `comments.insert`, each read
// 2026-11-12 in the Data API's reference):
//
// - a video's threads come by pages of 100 top-level comments with some of
//   their replies; a comment that came with fewer replies than it has
//   (`totalReplyCount`) has the rest read with `comments.list`;
// - each page spends a unit of the server's day of comment reads
//   (`YOUTUBE_DAILY_COMMENT_UNITS`), and a read stops once it is spent or
//   YouTube says the project's quota is;
// - YouTube has one level of replies: a reply goes under the top-level
//   comment (a reply's id is `<top-level id>.<own id>`), and takes no
//   idempotency key, so a reply never seen to end is looked for among the
//   replies under that comment, never sent again;
// - YouTube's policies keep what the API gave 30 days at most: the inbox
//   reads it again, or forgets it, within 29 (`refreshBy`).
//
// Hiding and withdrawing (`comments.setModerationStatus`, `comments.delete`)
// are the old server's; the inbox model has no such command yet.

/** How long what the API gave may be kept without reading it again. */
export const youtubeRefreshWithin = Duration.days(29);

const pageSize = 100;
// A read's bound: threads' pages, then replies' pages, each a unit.
const threadPages = 10;
const replyPages = 20;
// The pages a lookup of a reply reads at most under one comment.
const resumePages = 10;
const clockSkew = Duration.minutes(1);

const threadsGone: ReadonlySet<string> = new Set([
  "videoNotFound",
  "commentThreadNotFound",
  "channelNotFound",
]);
const commentsGone: ReadonlySet<string> = new Set(["commentNotFound", "parentCommentNotFound"]);
const rateReasons: ReadonlySet<string> = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
]);

export interface YouTubeInboxSettings {
  /** The units comment reads may spend a Pacific day, across the server (`YOUTUBE_DAILY_COMMENT_UNITS`). */
  readonly dailyCommentUnits: number;
}

/** The top-level comment a comment's reply goes under: itself, or the one a reply answers. */
export const topLevelOf = (platformCommentId: string) =>
  platformCommentId.split(".")[0] ?? platformCommentId;

const permalinkOf = (videoId: string, commentId: string) =>
  `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&lc=${encodeURIComponent(commentId)}`;

/** A comment as the inbox reads it; none when YouTube gave no id or no date. */
const readingOf = (
  comment: Comment,
  videoId: string,
  ownChannel: string | undefined,
  parent: string | null,
): ReadonlyArray<ReadComment> => {
  const snippet = comment.snippet;
  const writtenAt = DateTime.make(snippet?.publishedAt ?? "");
  if (comment.id === undefined || snippet === undefined || writtenAt._tag === "None") return [];
  const authorId = snippet.authorChannelId?.value ?? "";
  const name = snippet.authorDisplayName?.trim() ?? "";
  // A name YouTube gives as a handle (`@name`) is that handle; any other is a name.
  let author: ReadComment["author"] = null;
  if (authorId !== "") {
    if (name.startsWith("@")) {
      author = { platformId: authorId, handle: name.slice(1), displayName: null };
    } else {
      author = { platformId: authorId, handle: "", displayName: name === "" ? null : name };
    }
  }
  return [
    {
      platformCommentId: comment.id,
      parentId:
        snippet.parentId !== undefined && snippet.parentId !== "" ? snippet.parentId : parent,
      author,
      fromSocialAccount: authorId !== "" && authorId === ownChannel,
      text: snippet.textDisplay ?? snippet.textOriginal ?? "",
      permalink: permalinkOf(videoId, comment.id),
      writtenAt: DateTime.toUtc(writtenAt.value),
    },
  ];
};

export const youtubeInbox = (settings: YouTubeInboxSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const quota = yield* QuotaLedger;
    const sdk =
      (secret: Secret) =>
      <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(google(secret.accessToken), Effect.provideService(PlatformHttp, http));
    const units = settings.dailyCommentUnits;
    const spend = spendToday(quota, quotaBuckets.comments, units);

    /** Until when a read waits for YouTube's quotas: the next Pacific midnight. */
    const nextDay = Effect.map(DateTime.now, (now) =>
      DateTime.addDuration(now, untilQuotaReset(now)),
    );

    /** A page YouTube refused: the token's, a wait, the video gone, or nothing it can read now. */
    type Stop =
      | { readonly _tag: "Token" }
      | { readonly _tag: "Wait"; readonly until: DateTime.Utc | null }
      | { readonly _tag: "Gone" }
      | { readonly _tag: "Off" }
      | { readonly _tag: "Fail" };
    const stopOf = (failed: Failed, gone: ReadonlySet<string>) =>
      Effect.gen(function* () {
        if (failed._tag !== "Answered") return { _tag: "Wait", until: null } satisfies Stop;
        if (isTokenRefusal(failed)) return { _tag: "Token" } satisfies Stop;
        if (failed.reason === "quotaExceeded") {
          yield* exhaustToday(quota, quotaBuckets.comments, units);
          return { _tag: "Wait", until: yield* nextDay } satisfies Stop;
        }
        if (
          failed.status === 429 ||
          failed.status >= 500 ||
          (failed.reason !== null && rateReasons.has(failed.reason))
        ) {
          const after = failed.retryAfterMillis;
          if (after === null) return { _tag: "Wait", until: null } satisfies Stop;
          const now = yield* DateTime.now;

          return {
            _tag: "Wait",
            until: DateTime.addDuration(now, Duration.millis(after)),
          } satisfies Stop;
        }

        // Comments turned off on the video: nothing shown now, and nothing kept taken for deleted.
        if (failed.reason === "commentsDisabled") return { _tag: "Off" } satisfies Stop;
        // Only the reasons the method documents say the video or the comment is gone.
        if (failed.reason !== null && gone.has(failed.reason))
          return { _tag: "Gone" } satisfies Stop;
        return { _tag: "Fail" } satisfies Stop;
      });

    const readComments: CommentCalls["read"] = ({ secret, platformPostId }) =>
      Effect.gen(function* () {
        // A channel that did not grant the comment scope is read once it does: nothing is asked meanwhile.
        if (!canComment(secret)) return { _tag: "PutOff", until: null } as const;
        const own = secret.account?.id;
        const comments: Array<ReadComment> = [];
        const short: Array<string> = [];
        const now = yield* DateTime.now;
        const refreshBy = DateTime.addDuration(now, youtubeRefreshWithin);
        const partial = () => ({ _tag: "Read", complete: false, comments, refreshBy }) as const;
        const halted = (stop: Stop) => {
          if (stop._tag === "Token") {
            return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
          }
          if (stop._tag === "Gone" && comments.length === 0) {
            return Effect.succeed({ _tag: "Missing" } as const);
          }
          if (comments.length > 0 || stop._tag === "Off") {
            return Effect.succeed(partial());
          }
          return Effect.succeed({
            _tag: "PutOff",
            until: stop._tag === "Wait" ? stop.until : null,
          } as const);
        };

        let pageToken: string | undefined;
        let whole = false;
        for (let page = 0; page < threadPages; page += 1) {
          if (!(yield* spend)) return yield* halted({ _tag: "Wait", until: yield* nextDay });
          const listed = yield* listCommentThreads({
            part: ["snippet", "replies"],
            videoId: platformPostId,
            maxResults: pageSize,
            order: "time",
            textFormat: "plainText",
            ...(pageToken === undefined ? {} : { pageToken }),
          }).pipe(sdk(secret), Effect.result);
          if (listed._tag === "Failure") {
            const stop = yield* stopOf(listed.failure, threadsGone);

            return yield* halted(stop);
          }
          for (const thread of listed.success.items) {
            const top = thread.snippet?.topLevelComment;
            if (top === undefined) continue;
            const replies = thread.replies?.comments ?? [];
            comments.push(...readingOf(top, platformPostId, own, null));
            for (const reply of replies)
              comments.push(...readingOf(reply, platformPostId, own, top.id ?? null));
            if ((thread.snippet?.totalReplyCount ?? 0) > replies.length && top.id !== undefined)
              short.push(top.id);
          }
          pageToken =
            listed.success.nextPageToken === "" ? undefined : listed.success.nextPageToken;
          if (pageToken === undefined) {
            whole = true;
            break;
          }
        }
        // The replies the threads came without, comment by comment, within the read's bound.
        let pages = 0;
        for (const parentId of short) {
          let after: string | undefined;
          do {
            if (pages >= replyPages) return partial();
            pages += 1;
            if (!(yield* spend)) return partial();
            const listed = yield* listComments({
              part: ["snippet"],
              parentId,
              maxResults: pageSize,
              textFormat: "plainText",
              ...(after === undefined ? {} : { pageToken: after }),
            }).pipe(sdk(secret), Effect.result);
            if (listed._tag === "Failure") {
              const stop = yield* stopOf(listed.failure, commentsGone);
              if (stop._tag === "Token")
                return yield* InboxRefused.make({ reason: "reconnectNeeded" });
              // This comment's replies stop here; the others are read, and the read is not whole.
              whole = false;
              if (stop._tag === "Wait") return partial();
              break;
            }
            const known = new Set(comments.map((each) => each.platformCommentId));
            for (const reply of listed.success.items) {
              if (reply.id !== undefined && !known.has(reply.id))
                comments.push(...readingOf(reply, platformPostId, own, parentId));
            }
            after = listed.success.nextPageToken === "" ? undefined : listed.success.nextPageToken;
          } while (after !== undefined);
        }

        return { _tag: "Read", complete: whole, comments, refreshBy } as const;
      });

    /** Why a reply did not go out, from YouTube's refusal; a 5xx or no answer may have made it. */
    const sendFailed = (failed: Failed): Effect.Effect<Sending, InboxRefused> =>
      Effect.gen(function* () {
        if (failed._tag === "NoAnswer") {
          return failed.noAnswer.sent === "unsent"
            ? yield* InboxRefused.make({ reason: "platformUnavailable" })
            : ({ _tag: "Unconfirmed", reason: "noResponse" } as const);
        }
        // Made, and answered in a shape Peal cannot read, or YouTube failed on the reply itself.
        if (failed._tag === "Unreadable" || failed.status >= 500)
          return { _tag: "Unconfirmed", reason: "noResponse" } as const;
        if (isTokenRefusal(failed)) return yield* InboxRefused.make({ reason: "reconnectNeeded" });
        if (
          failed.reason === "quotaExceeded" ||
          failed.status === 429 ||
          (failed.reason !== null && rateReasons.has(failed.reason))
        ) {
          return yield* InboxRefused.make({ reason: "rateLimited" });
        }
        if (failed.reason === "commentTextTooLong")
          return yield* InboxRefused.make({ reason: "tooLong" });
        if (failed.reason !== null && commentsGone.has(failed.reason))
          return yield* InboxRefused.make({ reason: "commentGone" });
        return yield* InboxRefused.make({ reason: "refused" });
      });

    const reply: CommentCalls["reply"] = ({ secret, platformCommentId, text }) =>
      Effect.gen(function* () {
        const parentId = topLevelOf(platformCommentId);
        const made = yield* insertComments({
          part: ["snippet"],
          snippet: { parentId, textOriginal: text },
        }).pipe(sdk(secret), Effect.result);
        if (made._tag === "Failure") return yield* sendFailed(made.failure);

        const id = made.success.id;
        if (id === undefined) return { _tag: "Unconfirmed", reason: "noResponse" } as const;
        const videoId = made.success.snippet?.videoId;
        return {
          _tag: "Sent",
          platformReplyId: id,
          permalink: videoId === undefined ? null : permalinkOf(videoId, id),
        } as const;
      });

    /**
     * A reply never seen to end, looked for among the replies under its
     * top-level comment: the channel's own, with its text, written since
     * the call began. One found is it; anything else is unconfirmed, as
     * YouTube keeps no key to send it under again.
     */
    const findReply: CommentCalls["findReply"] = ({ secret, platformCommentId, text, startedAt }) =>
      Effect.gen(function* () {
        const parentId = topLevelOf(platformCommentId);
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(startedAt, clockSkew));
        const own = secret.account?.id;
        const matching: Array<Comment> = [];
        let after: string | undefined;
        for (let page = 0; page < resumePages; page += 1) {
          const listed = yield* listComments({
            part: ["snippet"],
            parentId,
            maxResults: pageSize,
            textFormat: "plainText",
            ...(after === undefined ? {} : { pageToken: after }),
          }).pipe(sdk(secret), Effect.result);
          if (listed._tag === "Failure") {
            const failed = listed.failure;
            if (failed._tag === "Answered" && isTokenRefusal(failed))
              return yield* InboxRefused.make({ reason: "reconnectNeeded" });
            return { _tag: "Unconfirmed", reason: "interrupted" } as const;
          }
          matching.push(
            ...listed.success.items.filter((comment) => {
              const said = comment.snippet;
              return (
                said?.authorChannelId?.value === own &&
                (said?.textOriginal ?? said?.textDisplay ?? "").trim() === text.trim() &&
                Date.parse(said?.publishedAt ?? "") >= since
              );
            }),
          );
          after = listed.success.nextPageToken === "" ? undefined : listed.success.nextPageToken;
          if (after === undefined) break;
        }

        const [only] = matching;
        return matching.length === 1 && only?.id !== undefined
          ? ({ _tag: "Sent", platformReplyId: only.id, permalink: null } as const)
          : ({ _tag: "Unconfirmed", reason: "interrupted" } as const);
      });

    /**
     * Moderates comments on the channel's videos:
     * - `hide` / `reject`: `comments.setModerationStatus` (`rejected`)
     * - `unhide` / `publish`: `comments.setModerationStatus` (`published`)
     * - `holdForReview`: `comments.setModerationStatus` (`heldForReview`)
     * - `delete`: `comments.delete` (own comments only; 404 treated as idempotent done)
     * `banAuthor` is never sent.
     */
    const moderate: NonNullable<InboxAdapter["moderate"]> = ({
      secret,
      platformCommentId,
      action,
    }) => {
      let moderationStatus: "rejected" | "heldForReview" | "published";
      if (action === "hide" || action === "reject") {
        moderationStatus = "rejected";
      } else if (action === "holdForReview") {
        moderationStatus = "heldForReview";
      } else {
        moderationStatus = "published";
      }
      const request =
        action === "delete"
          ? deleteComments({ id: platformCommentId })
          : setModerationStatusComments({ id: [platformCommentId], moderationStatus });
      return request.pipe(
        sdk(secret),
        Effect.asVoid,
        Effect.catch((failed: Failed) =>
          Effect.gen(function* () {
            if (
              action === "delete" &&
              failed._tag === "Answered" &&
              (failed.status === 404 || (failed.reason !== null && commentsGone.has(failed.reason)))
            ) {
              return;
            }
            if (
              failed._tag === "NoAnswer" ||
              failed._tag === "Unreadable" ||
              failed.status >= 500
            ) {
              return yield* InboxRefused.make({ reason: "platformUnavailable" });
            }
            yield* sendFailed(failed);
          }),
        ),
      );
    };

    const commentOnPost: NonNullable<CommentCalls["comment"]> = ({
      secret,
      platformPostId,
      text,
    }) =>
      Effect.gen(function* () {
        const made = yield* insertCommentThreads({
          part: ["snippet"],
          snippet: {
            videoId: platformPostId,
            topLevelComment: { snippet: { textOriginal: text } },
          },
        }).pipe(sdk(secret), Effect.result);
        if (made._tag === "Failure") return yield* sendFailed(made.failure);

        const id = made.success.snippet?.topLevelComment?.id ?? made.success.id;
        if (id === undefined) return { _tag: "Unconfirmed", reason: "noResponse" } as const;
        return {
          _tag: "Sent",
          platformReplyId: id,
          permalink: permalinkOf(platformPostId, id),
        } as const;
      });

    const findPostComment: NonNullable<CommentCalls["findComment"]> = ({
      secret,
      platformPostId,
      text,
      startedAt,
    }) =>
      Effect.gen(function* () {
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(startedAt, clockSkew));
        const own = secret.account?.id;
        const listed = yield* listCommentThreads({
          part: ["snippet"],
          videoId: platformPostId,
          maxResults: pageSize,
          order: "time",
          textFormat: "plainText",
        }).pipe(sdk(secret), Effect.result);
        if (listed._tag === "Failure") {
          const failed = listed.failure;
          if (failed._tag === "Answered" && isTokenRefusal(failed))
            return yield* InboxRefused.make({ reason: "reconnectNeeded" });
          return { _tag: "Unconfirmed", reason: "interrupted" } as const;
        }

        const matching = listed.success.items
          .map((item) => item.snippet?.topLevelComment)
          .filter((comment): comment is Comment => {
            if (comment === undefined) return false;
            const said = comment.snippet;
            return (
              said?.authorChannelId?.value === own &&
              (said?.textOriginal ?? said?.textDisplay ?? "").trim() === text.trim() &&
              Date.parse(said?.publishedAt ?? "") >= since
            );
          });
        const [only] = matching;
        return matching.length === 1 && only?.id !== undefined
          ? ({
              _tag: "Sent",
              platformReplyId: only.id,
              permalink: permalinkOf(platformPostId, only.id),
            } as const)
          : ({ _tag: "Unconfirmed", reason: "interrupted" } as const);
      });

    const adapter = {
      comments: {
        read: readComments,
        reply,
        findReply,
        comment: commentOnPost,
        findComment: findPostComment,
      },
      moderate,
    } satisfies InboxAdapter;
    return adapter;
  });
