import type { ListSocialActionCommentsResponseElementsItem } from "@distilled.cloud/linkedin/linkedin";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type MentionCalls,
  type MentionsRead,
  type ReadComment,
  type ReadMention,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { QuotaLedgerFromConfig } from "../Google/DrizzleQuotaLedger.ts";
import { QuotaLedger } from "../Google/Quota.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import {
  createComment,
  createLike,
  deleteComment,
  deleteLike,
  type Failed,
  findOrganizationMentions,
  isOrganization,
  listComments,
} from "./LinkedInApi.ts";
import { type LinkedInSettings, linkedinSettings } from "./LinkedInSettings.ts";

// A LinkedIn company page's comments under its posts, for the inbox: the
// post's comments by pages of 100, then the nested comments of each that
// has some (LinkedIn has two levels). A comment by the page is the
// account's own. A reply is one request, as the page, under the comment;
// LinkedIn takes no idempotency key, so a lost reply is looked for among
// the comments under that one, never sent again. LinkedIn bounds keeping
// what it gave to a day (`refreshBy`).
//
// The Development tier allows 500 calls a day to the app and 100 to each
// member, posting included: comment reads spend at most
// `dailyCommentCalls` of them (by default 200 and 40), by UTC day, a
// page's by the member its token belongs to (its account's `server`), so
// publishing keeps the rest. Counted on the server's quota ledger
// (`Google/Quota.ts`, `platforms.quota_days`), which every runner of a
// cluster shares, never in a process's memory. A member's
// profile has no comments Peal may read. From the old server's
// `linkedin-engagement.ts`.

/** The ledger's buckets for LinkedIn's comment calls: the app's day, and each member's. */
export const linkedinCommentBuckets = {
  app: "linkedin.comments.app",
  member: "linkedin.comments.member",
} as const;

const pageSize = 100;
const listPages = 10;
const keptFor = Duration.hours(24);
const clockSkew = Duration.minutes(1);

/** The thread and comment id inside `urn:li:comment:(<thread>,<id>)`. */
const commentPartsOf = (
  commentUrn: string,
): { readonly thread: string; readonly id: string } | null => {
  const prefix = "urn:li:comment:(";
  if (!commentUrn.startsWith(prefix) || !commentUrn.endsWith(")")) return null;
  const inside = commentUrn.slice(prefix.length, -1);
  const comma = inside.lastIndexOf(",");
  if (comma <= 0) return null;
  return { thread: inside.slice(0, comma), id: inside.slice(comma + 1) };
};

const threadOf = (commentUrn: string): string | null => commentPartsOf(commentUrn)?.thread ?? null;

export const linkedinInbox = (settings: LinkedInSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const ledger = yield* QuotaLedger;

    const dayOf = (at: DateTime.Utc) => DateTime.formatIsoDateUtc(at);
    const midnightAfter = (at: DateTime.Utc) =>
      DateTime.add(DateTime.startOf(at, "day"), { days: 1 });

    /**
     * Takes one call of the day's allowance, the member's then the app's,
     * on the ledger every runner shares; false when either is spent (a
     * member's call then counted against an app's day already spent is
     * lost, which errs on the side of fewer calls).
     */
    const spendCall = (secret: Secret, at: DateTime.Utc) =>
      Effect.gen(function* () {
        const day = dayOf(at);
        const member = secret.account?.server ?? secret.account?.id ?? "";
        const memberSpent = yield* ledger.spend({
          bucket: `${linkedinCommentBuckets.member}:${member}`,
          day,
          units: 1,
          allowance: settings.dailyCommentCalls.perMember,
        });
        if (!memberSpent) return false;
        return yield* ledger.spend({
          bucket: linkedinCommentBuckets.app,
          day,
          units: 1,
          allowance: settings.dailyCommentCalls.app,
        });
      });

    type Listed =
      | {
          readonly _tag: "Listed";
          readonly comments: ReadonlyArray<ListSocialActionCommentsResponseElementsItem>;
          readonly whole: boolean;
        }
      | { readonly _tag: "Gone" }
      | {
          readonly _tag: "Stopped";
          readonly comments: ReadonlyArray<ListSocialActionCommentsResponseElementsItem>;
        };

    /** One list of comments, every page of it, within the day's calls. */
    const listOf = (
      secret: Secret,
      urn: string,
      at: DateTime.Utc,
    ): Effect.Effect<Listed, InboxRefused> =>
      Effect.gen(function* () {
        const comments: Array<ListSocialActionCommentsResponseElementsItem> = [];
        for (let page = 0; page < listPages; page += 1) {
          if (!(yield* spendCall(secret, at)))
            return { _tag: "Stopped", comments } satisfies Listed;
          const result = yield* listComments(http, settings, secret.accessToken, urn, {
            start: comments.length,
            count: pageSize,
          }).pipe(Effect.result);
          if (result._tag === "Failure") {
            const failed = result.failure;
            if (failed._tag === "Answered" && failed.status === 401 && failed.own)
              return yield* InboxRefused.make({ reason: "reconnectNeeded" });
            // A post or comment LinkedIn no longer has: its own 404.
            if (failed._tag === "Answered" && failed.status === 404 && failed.own)
              return page === 0
                ? ({ _tag: "Gone" } satisfies Listed)
                : ({ _tag: "Listed", comments, whole: true } satisfies Listed);
            return { _tag: "Stopped", comments } satisfies Listed;
          }
          const elements = result.success.elements ?? [];
          comments.push(...elements);
          const total = result.success.paging?.total;
          // Only an empty page, or the total LinkedIn gave, ends a list: a short page may be one LinkedIn capped.
          if (elements.length === 0 || (total !== undefined && comments.length >= total)) {
            return { _tag: "Listed", comments, whole: true } satisfies Listed;
          }
        }

        return { _tag: "Listed", comments, whole: false } satisfies Listed;
      });

    const readingOf = (
      comment: ListSocialActionCommentsResponseElementsItem,
      page: string,
      parentId: string | null,
    ): ReadComment | null => {
      const urn = comment.commentUrn ?? "";
      const time = comment.created?.time;
      if (urn === "" || time === undefined) return null;
      const actor = comment.actor ?? "";
      return {
        platformCommentId: urn,
        parentId,
        author: actor === "" ? null : { platformId: actor, handle: "", displayName: null },
        fromSocialAccount: actor === page,
        text: comment.message?.text ?? "",
        permalink: null,
        writtenAt: DateTime.makeUnsafe(time),
      };
    };

    const readComments = ({
      secret,
      platformPostId,
    }: {
      readonly secret: Secret;
      readonly platformPostId: string;
    }) =>
      Effect.gen(function* () {
        const page = secret.account?.id ?? "";
        const at = yield* DateTime.now;
        const putOff = { _tag: "PutOff", until: midnightAfter(at) } as const;
        if (!isOrganization(page))
          return {
            _tag: "Read",
            complete: false,
            comments: [],
            refreshBy: null,
          } satisfies CommentsRead;
        const top = yield* listOf(secret, platformPostId, at);
        if (top._tag === "Gone") return { _tag: "Missing" } satisfies CommentsRead;
        if (top._tag === "Stopped" && top.comments.length === 0) return putOff;
        const comments: Array<ReadComment> = [];
        let complete = top._tag === "Listed" && top.whole;
        for (const comment of top.comments) {
          const reading = readingOf(comment, page, null);
          if (reading === null) continue;
          comments.push(reading);
          if ((comment.commentsSummary?.aggregatedTotalComments ?? 0) === 0) continue;
          const nested = yield* listOf(secret, reading.platformCommentId, at);
          if (nested._tag !== "Listed" || !nested.whole) complete = false;
          if (nested._tag === "Gone") continue;
          for (const each of nested.comments) {
            const answer = readingOf(each, page, reading.platformCommentId);
            if (answer !== null) comments.push(answer);
          }
        }

        return {
          _tag: "Read",
          complete,
          comments,
          refreshBy: DateTime.addDuration(at, keptFor),
        } satisfies CommentsRead;
      });

    const sentOf = (made: {
      readonly commentUrn?: string | undefined;
      readonly xRestliId?: string | undefined;
    }): Sending => {
      const given = made.commentUrn?.trim() || null;
      const header = made.xRestliId?.trim() ?? "";
      const id = given ?? (header === "" ? null : header);
      return id === null
        ? { _tag: "Unconfirmed", reason: "noResponse" }
        : { _tag: "Sent", platformReplyId: id, permalink: null };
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
      Effect.gen(function* () {
        const page = secret.account?.id ?? "";
        const thread = threadOf(platformCommentId);
        if (!isOrganization(page) || thread === null)
          return yield* InboxRefused.make({ reason: "refused" });
        const made = yield* createComment(http, settings, secret.accessToken, platformCommentId, {
          actor: page,
          object: thread,
          parentComment: platformCommentId,
          message: { text },
        }).pipe(Effect.result);
        if (made._tag === "Success") return sentOf(made.success);
        const failed: Failed = made.failure;
        if (failed._tag === "NoAnswer") {
          return failed.noAnswer.sent === "unsent"
            ? yield* InboxRefused.make({ reason: "platformUnavailable" })
            : ({ _tag: "Unconfirmed", reason: "noResponse" } satisfies Sending);
        }
        // A 2xx in another shape, or LinkedIn failed on the reply itself: it may be there.
        if (failed._tag === "Unreadable" || failed.status >= 500)
          return { _tag: "Unconfirmed", reason: "noResponse" } satisfies Sending;
        if (failed.status === 401 && failed.own)
          return yield* InboxRefused.make({ reason: "reconnectNeeded" });
        if (failed.status === 429) return yield* InboxRefused.make({ reason: "rateLimited" });
        return yield* InboxRefused.make({
          reason: failed.status === 404 ? "commentGone" : "refused",
        });
      });

    const findReply = (call: {
      readonly secret: Secret;
      readonly text: string;
      readonly platformCommentId: string;
      readonly startedAt: DateTime.Utc;
    }) =>
      Effect.gen(function* () {
        const unconfirmed: Sending = { _tag: "Unconfirmed", reason: "noResponse" };
        const page = call.secret.account?.id ?? "";
        const now = yield* DateTime.now;
        const listed = yield* listOf(call.secret, call.platformCommentId, now);

        if (listed._tag === "Gone") return unconfirmed;
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(call.startedAt, clockSkew));
        const found = listed.comments.filter(
          (comment) =>
            comment.actor === page &&
            (comment.message?.text ?? "") === call.text &&
            (comment.created?.time ?? 0) >= since,
        );
        const [only, ...others] = found;
        const urn = only?.commentUrn;
        if (urn === undefined || others.length > 0) return unconfirmed;
        return { _tag: "Sent", platformReplyId: urn, permalink: null } satisfies Sending;
      });

    const commentOnPost = ({
      secret,
      text,
      platformPostId,
    }: {
      readonly secret: Secret;
      readonly text: string;
      readonly platformPostId: string;
    }) =>
      Effect.gen(function* () {
        const page = secret.account?.id ?? "";
        if (!isOrganization(page)) return yield* InboxRefused.make({ reason: "refused" });
        const made = yield* createComment(http, settings, secret.accessToken, platformPostId, {
          actor: page,
          object: platformPostId,
          message: { text },
        }).pipe(Effect.result);
        if (made._tag === "Success") return sentOf(made.success);
        const failed: Failed = made.failure;
        if (failed._tag === "NoAnswer") {
          return failed.noAnswer.sent === "unsent"
            ? yield* InboxRefused.make({ reason: "platformUnavailable" })
            : ({ _tag: "Unconfirmed", reason: "noResponse" } satisfies Sending);
        }
        if (failed._tag === "Unreadable" || failed.status >= 500)
          return { _tag: "Unconfirmed", reason: "noResponse" } satisfies Sending;
        if (failed.status === 401 && failed.own)
          return yield* InboxRefused.make({ reason: "reconnectNeeded" });
        if (failed.status === 429) return yield* InboxRefused.make({ reason: "rateLimited" });
        return yield* InboxRefused.make({
          reason: failed.status === 404 ? "commentGone" : "refused",
        });
      });

    const actionFailed = (
      failed: Failed,
      treatGoneAsDone: boolean,
    ): Effect.Effect<void, InboxRefused> => {
      if (failed._tag !== "Answered")
        return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
      if (failed.status === 401 && failed.own)
        return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      if (failed.status === 429) return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
      if (failed.status >= 500)
        return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
      if (failed.status === 404)
        return treatGoneAsDone
          ? Effect.void
          : Effect.fail(InboxRefused.make({ reason: "commentGone" }));
      return Effect.fail(InboxRefused.make({ reason: "refused" }));
    };

    const reactUrn = (secret: Secret, urn: string, action: "like" | "unlike") => {
      const page = secret.account?.id ?? "";
      if (!isOrganization(page)) return Effect.fail(InboxRefused.make({ reason: "refused" }));
      return (
        action === "like"
          ? createLike(http, settings, secret.accessToken, page, urn)
          : deleteLike(http, settings, secret.accessToken, page, urn)
      ).pipe(Effect.catch((failed) => actionFailed(failed, action === "unlike")));
    };

    const readMentions: MentionCalls["read"] = ({ secret }) =>
      Effect.gen(function* () {
        const page = secret.account?.id ?? "";
        const at = yield* DateTime.now;
        if (!isOrganization(page)) {
          return { _tag: "Read", complete: true, mentions: [] } satisfies MentionsRead;
        }
        if (!(yield* spendCall(secret, at))) {
          return { _tag: "PutOff", until: midnightAfter(at) } satisfies MentionsRead;
        }
        const result = yield* findOrganizationMentions(
          http,
          settings,
          secret.accessToken,
          page,
        ).pipe(Effect.result);
        if (result._tag === "Failure") {
          const failed = result.failure;
          if (failed._tag === "Answered" && failed.status === 401 && failed.own) {
            return yield* InboxRefused.make({ reason: "reconnectNeeded" });
          }
          if (failed._tag === "Answered" && failed.status === 429) {
            return { _tag: "PutOff", until: midnightAfter(at) } satisfies MentionsRead;
          }
          return { _tag: "PutOff", until: null } satisfies MentionsRead;
        }

        const mentions: Array<ReadMention> = [];
        for (const el of result.success.elements ?? []) {
          const platformMentionId =
            el.notificationId !== undefined
              ? String(el.notificationId)
              : (el.generatedActivity ?? el.sourcePost ?? "");
          if (platformMentionId === "") continue;
          const isComment = el.action === "COMMENT_MENTION";
          mentions.push({
            platformMentionId,
            kind: isComment ? "comment" : "share",
            mediaId: el.sourcePost ?? el.generatedActivity ?? null,
            commentId: isComment ? (el.generatedActivity ?? null) : null,
            author: null,
            text: "",
            permalink: null,
            mentionedAt: DateTime.makeUnsafe(el.lastModifiedAt ?? DateTime.toEpochMillis(at)),
          });
        }
        return { _tag: "Read", complete: true, mentions } satisfies MentionsRead;
      });

    const replyToMention: MentionCalls["reply"] = ({ secret, mediaId, commentId, text }) => {
      if (commentId !== null && commentPartsOf(commentId) !== null) {
        return reply({ secret, text, platformCommentId: commentId });
      }
      if (mediaId !== null && mediaId !== "") {
        return commentOnPost({ secret, text, platformPostId: mediaId });
      }
      return Effect.fail(InboxRefused.make({ reason: "refused" }));
    };

    const adapter = {
      comments: {
        read: readComments,
        reply,
        findReply,
        comment: commentOnPost,
        findComment: ({ platformPostId, ...rest }) =>
          findReply({ ...rest, platformCommentId: platformPostId }),
      },
      mentions: { read: readMentions, reply: replyToMention },
      // Organization pages may delete any comment on their posts.
      moderate: ({ secret, platformCommentId, action }) => {
        if (action !== "delete") return Effect.fail(InboxRefused.make({ reason: "refused" }));
        const page = secret.account?.id ?? "";
        const parts = commentPartsOf(platformCommentId);
        if (!isOrganization(page) || parts === null)
          return Effect.fail(InboxRefused.make({ reason: "refused" }));
        return deleteComment(http, settings, secret.accessToken, parts.thread, parts.id, page).pipe(
          Effect.catch((failed) => actionFailed(failed, true)),
        );
      },
      likeComment: ({ secret, platformCommentId, action }) =>
        reactUrn(secret, platformCommentId, action),
      likePost: ({ secret, platformPostId, action }) => reactUrn(secret, platformPostId, action),
    } satisfies InboxAdapter;
    return adapter;
  });

/** The inbox registry's entry: LinkedIn's adapter where the operator registered an app. */
export const linkedinInboxEntry = Effect.gen(function* () {
  const settings = yield* linkedinSettings;
  if (settings === null) return {};
  // The ledger on the index's Postgres (memory without one), built in the registry's scope.
  const ledger = yield* Layer.build(QuotaLedgerFromConfig);

  return { linkedin: yield* linkedinInbox(settings).pipe(Effect.provide(ledger)) };
}).pipe(Effect.orDie);
