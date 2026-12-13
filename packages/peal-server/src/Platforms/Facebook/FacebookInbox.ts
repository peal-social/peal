import {
  createCommentComments,
  createCommentLikes,
  createPageCustomLabels,
  createPageSubscribedApps,
  createPostComments,
  createPostLikes,
  deleteComment,
  deleteCommentLikes,
  deletePageSubscribedApps,
  deletePageUserMessageThreadLabel,
  deletePostLikes,
  getPage,
  listCommentComments,
  listPageCustomLabels,
  listPageRatings,
  listPageTagged,
  listPostComments,
  listUserCustomLabels,
  updateComment,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  type CommentsRead,
  InboxRefused,
  type InboxAdapter,
  type LabelCalls,
  type MentionCalls,
  type MentionsRead,
  type ReadComment,
  type ReadLabel,
  type ReadMention,
  type ReadReview,
  type ReviewCalls,
  type ReviewsRead,
  type Sending,
  type CommentCalls,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import {
  addProof,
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
import { facebookCommentScopes, facebookMessageScopes } from "./FacebookAdapter.ts";

// A Page's comments and messages, from Meta's pages read by the old
// server (`engagement/infrastructure/platforms/meta/facebook-engagement.ts`,
// on this contract): `GET /{post}/comments` with `filter=stream` gives
// every level in order, 25 a page, each with who wrote it (their id and
// name, when they authorized it), its text, its time and the comment it
// answers; a reply is `POST /{comment}/comments`, answered `{ id }`; Meta
// takes no idempotency key, so a reply a run may have sent is looked for
// among the replies under its comment, never sent again. A post gone
// (100/33, which also says "cannot be loaded due to missing permissions")
// is missing only when the same token still loads the Page. Messages and
// private replies are Messenger's (`Meta/MetaInbox.ts`). A Page has no
// reviews Peal reads.

const Comments = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      from: Schema.optional(Schema.Struct({ id: IdText, name: Schema.optional(Schema.String) })),
      message: Schema.optional(Schema.String),
      created_time: Schema.String,
      parent: Schema.optional(Schema.Struct({ id: Schema.String })),
    }),
  ),
  paging: Paging,
});
const Made = Schema.Struct({ id: Schema.String });
const Ratings = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      created_time: Schema.String,
      has_rating: Schema.optional(Schema.Boolean),
      has_review: Schema.optional(Schema.Boolean),
      rating: Schema.optional(Schema.Finite),
      recommendation_type: Schema.optional(Schema.String),
      review_text: Schema.optional(Schema.String),
      reviewer: Schema.optional(
        Schema.Struct({
          id: Schema.optional(IdText),
          name: Schema.optional(Schema.String),
        }),
      ),
      open_graph_story: Schema.optional(
        Schema.Struct({
          id: Schema.optional(Schema.String),
          comments: Schema.optional(
            Schema.Struct({
              data: Schema.Array(
                Schema.Struct({
                  id: Schema.String,
                  from: Schema.optional(Schema.Struct({ id: IdText })),
                  message: Schema.optional(Schema.String),
                }),
              ),
            }),
          ),
        }),
      ),
    }),
  ),
  paging: Paging,
});

const fbSyntheticReviewPrefix = "fb-rec:";
const TaggedPosts = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      message: Schema.optional(Schema.String),
      story: Schema.optional(Schema.String),
      created_time: Schema.optional(Schema.String),
      permalink_url: Schema.optional(Schema.String),
      from: Schema.optional(Schema.Struct({ id: IdText, name: Schema.optional(Schema.String) })),
    }),
  ),
  paging: Paging,
});
const CustomLabelsPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: IdText,
      page_label_name: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
    }),
  ),
  paging: Paging,
});
const LabelSuccess = Schema.Struct({ success: Schema.optional(Schema.Boolean) });

/** Twenty pages of 25 comments a read at most: past them the read is not complete. */
const commentsPerPage = 25;
const maxPages = 20;
const ratingsPerPage = 50;
const maxRatingPages = 10;

export const facebookInbox = (settings: {
  readonly app: MetaApp;
  readonly hosts: MetaHosts;
  readonly messaging?: MessagingSettings;
  readonly comments?: boolean;
}) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const as = (secret: Secret): As => ({
      token: secret.accessToken,
      origin: settings.hosts.facebookGraph,
      proofOf: settings.app,
    });
    const on = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, MetaBusinessOpContext>,
      observe?: (usage: GraphUsage) => void,
    ) => graph(as(secret), {}, observe)(effect).pipe(Effect.provideService(PlatformHttp, http));
    const pageOf = (secret: Secret) => secret.account?.id ?? "";

    const readComments: CommentCalls["read"] = ({ secret, platformPostId }) =>
      Effect.gen(function* () {
        // A Page that did not grant reading its comments is not read: nothing is asked of Meta.
        if (secret.scopes !== undefined && !secret.scopes.includes(facebookCommentScopes[0]))
          return yield* InboxRefused.make({ reason: "refused" });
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
            listPostComments({
              post_id: platformPostId,
              fields: ["id", "from{id,name}", "message", "created_time", "parent{id}"],
              filter: "stream",
              limit: commentsPerPage,
              ...(after === null ? {} : { after }),
            }),
            usage.observe,
          ).pipe(Effect.flatMap(decoded(Comments)));
          for (const comment of listed.data) {
            const written = instantOf(comment.created_time);
            if (written === null) continue;
            comments.push({
              platformCommentId: comment.id,
              parentId:
                comment.parent === undefined || comment.parent.id === platformPostId
                  ? null
                  : comment.parent.id,
              // Facebook shows a name, and no handle; an author who did not authorize the app is not given.
              author:
                comment.from === undefined
                  ? null
                  : {
                      platformId: String(comment.from.id),
                      handle: "",
                      displayName: comment.from.name ?? null,
                    },
              fromSocialAccount:
                comment.from !== undefined && String(comment.from.id) === pageOf(secret),
              text: comment.message ?? "",
              permalink: null,
              writtenAt: DateTime.makeUnsafe(written.getTime()),
            });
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
          if (failed._tag === "InboxRefused") return Effect.fail(failed);
          if (failed._tag === "Answered" && refusalOf(failed)._tag === "gone") {
            // The post is gone only when the same token still loads the Page; else the read waits.
            return on(secret, getPage({ page_id: pageOf(secret), fields: ["id"] })).pipe(
              Effect.match({
                onFailure: (): CommentsRead => ({ _tag: "PutOff", until: null }),
                onSuccess: (): CommentsRead => ({ _tag: "Missing" }),
              }),
            );
          }
          return readFailed(failed);
        }),
      );

    const reply: CommentCalls["reply"] = ({ secret, platformCommentId, text, attachmentUrl }) =>
      on(
        secret,
        createCommentComments({
          comment_id: platformCommentId,
          message: text,
          ...(attachmentUrl === undefined ? {} : { attachment_url: attachmentUrl }),
        }),
      ).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.matchEffect({
          onFailure: (failed) => sendFailed(failed, replyCodes),
          onSuccess: ({ id }) =>
            Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: id, permalink: null }),
        }),
      );

    const comment: NonNullable<CommentCalls["comment"]> = ({
      secret,
      platformPostId,
      text,
      attachmentUrl,
    }) =>
      on(
        secret,
        createPostComments({
          post_id: platformPostId,
          message: text,
          ...(attachmentUrl === undefined ? {} : { attachment_url: attachmentUrl }),
        }),
      ).pipe(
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
        listPostComments({
          post_id: platformPostId,
          fields: ["id", "from{id}", "message", "created_time"],
          limit: 100,
        }),
      ).pipe(
        Effect.flatMap(decoded(Comments)),
        Effect.map(({ data, paging }) =>
          nextCursor(paging) !== null
            ? ({ _tag: "Unconfirmed", reason: "interrupted" } satisfies Sending)
            : foundAmong(
                data.map((each) => ({
                  id: each.id,
                  fromAccount: each.from !== undefined && String(each.from.id) === pageOf(secret),
                  text: each.message ?? "",
                  at: instantOf(each.created_time),
                })),
                text,
                startedAt,
              ),
        ),
        Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "interrupted" })),
      );

    const findReply: CommentCalls["findReply"] = ({ secret, platformCommentId, text, startedAt }) =>
      on(
        secret,
        listCommentComments({
          comment_id: platformCommentId,
          fields: ["id", "from{id}", "message", "created_time"],
          limit: 100,
        }),
      ).pipe(
        Effect.flatMap(decoded(Comments)),
        Effect.map(({ data, paging }) =>
          // More replies than one page: the one sought may be past them.
          nextCursor(paging) !== null
            ? ({ _tag: "Unconfirmed", reason: "interrupted" } satisfies Sending)
            : foundAmong(
                data.map((each) => ({
                  id: each.id,
                  fromAccount: each.from !== undefined && String(each.from.id) === pageOf(secret),
                  text: each.message ?? "",
                  at: instantOf(each.created_time),
                })),
                text,
                startedAt,
              ),
        ),
        Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "interrupted" })),
      );

    const readReviews: ReviewCalls["read"] = ({ secret }) =>
      Effect.gen(function* () {
        if (secret.scopes !== undefined && !secret.scopes.includes(facebookCommentScopes[0]))
          return { _tag: "PutOff", until: null } satisfies ReviewsRead;
        const pageId = pageOf(secret);
        if (pageId === "") return { _tag: "PutOff", until: null } satisfies ReviewsRead;
        const reviews: Array<ReadReview> = [];
        const usage = inboxUsage();
        let after: string | null = null;
        for (let page = 0; page < maxRatingPages; page += 1) {
          if (usage.past())
            return reviews.length === 0
              ? yield* usage.putOff
              : ({ _tag: "Read", complete: false, reviews } satisfies ReviewsRead);
          const listed = yield* on(
            secret,
            listPageRatings({
              page_id: pageId,
              fields: [
                "created_time",
                "has_rating",
                "has_review",
                "rating",
                "recommendation_type",
                "review_text",
                "reviewer{id,name}",
                "open_graph_story{id,comments.limit(10){id,from{id},message}}",
              ],
              limit: ratingsPerPage,
              ...(after === null ? {} : { after }),
            }),
            usage.observe,
          ).pipe(Effect.flatMap(decoded(Ratings)));
          for (const item of listed.data) {
            const created = instantOf(item.created_time);
            if (created === null) continue;
            const storyId = item.open_graph_story?.id;
            const platformReviewId =
              storyId !== undefined && storyId !== ""
                ? storyId
                : `${fbSyntheticReviewPrefix}${item.reviewer?.id === undefined ? "anon" : String(item.reviewer.id)}:${item.created_time}`;
            const rawRating = item.rating;
            const stars =
              Predicate.isNumber(rawRating) &&
              Number.isInteger(rawRating) &&
              rawRating >= 1 &&
              rawRating <= 5
                ? rawRating
                : null;
            let recommendationType: "positive" | "negative" | null = null;
            if (item.recommendation_type === "positive") recommendationType = "positive";
            else if (item.recommendation_type === "negative") recommendationType = "negative";
            const pageReply = (item.open_graph_story?.comments?.data ?? []).find(
              (c) =>
                c.from !== undefined && String(c.from.id) === pageId && c.message !== undefined,
            );
            reviews.push({
              platformReviewId,
              reviewer: item.reviewer?.name ?? null,
              stars,
              recommendationType,
              text: item.review_text ?? "",
              photos: 0,
              updatedAt: DateTime.makeUnsafe(created.getTime()),
              locationReply: pageReply?.message ?? null,
            });
          }
          after = nextCursor(listed.paging);
          if (after === null)
            return { _tag: "Read", complete: true, reviews } satisfies ReviewsRead;
        }

        return { _tag: "Read", complete: false, reviews } satisfies ReviewsRead;
      }).pipe(
        Effect.catch((failed) => {
          if (failed._tag === "Answered") {
            const refusal = refusalOf(failed);
            if (refusal._tag === "token" && refusal.permission)
              return Effect.succeed<ReviewsRead>({ _tag: "PutOff", until: null });
          }
          return readFailed(failed);
        }),
      );

    const replyToReview: ReviewCalls["reply"] = ({ secret, platformReviewId, text }) =>
      platformReviewId.startsWith(fbSyntheticReviewPrefix)
        ? Effect.fail(InboxRefused.make({ reason: "refused" }))
        : on(secret, createPostComments({ post_id: platformReviewId, message: text })).pipe(
            Effect.flatMap(decoded(Made)),
            Effect.matchEffect({
              onFailure: (failed) =>
                sendFailed(failed, (code, subcode) =>
                  code === 100 && subcode === 33 ? "reviewGone" : replyCodes(code, subcode),
                ),
              onSuccess: ({ id }) =>
                Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: id, permalink: null }),
            }),
          );

    const findReviewReply: ReviewCalls["findReply"] = ({ secret, platformReviewId, text }) =>
      platformReviewId.startsWith(fbSyntheticReviewPrefix)
        ? Effect.succeed("NotShown" as const)
        : on(
            secret,
            listPostComments({
              post_id: platformReviewId,
              fields: ["id", "from{id}", "message", "created_time"],
              limit: 100,
            }),
          ).pipe(
            Effect.flatMap(decoded(Comments)),
            Effect.map(({ data }) =>
              data.some(
                (each) =>
                  each.from !== undefined &&
                  String(each.from.id) === pageOf(secret) &&
                  (each.message ?? "").trim() === text.trim(),
              )
                ? ("Shown" as const)
                : ("NotShown" as const),
            ),
            Effect.catch((failed) =>
              Effect.succeed(
                failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
                  ? ("NotShown" as const)
                  : ("Unknown" as const),
              ),
            ),
          );

    const deleteReviewReply: NonNullable<ReviewCalls["deleteReply"]> = ({
      secret,
      platformReviewId,
    }) =>
      Effect.gen(function* () {
        if (platformReviewId.startsWith(fbSyntheticReviewPrefix)) {
          return yield* InboxRefused.make({ reason: "refused" });
        }
        const listed = yield* on(
          secret,
          listPostComments({
            post_id: platformReviewId,
            fields: ["id", "from{id}", "message", "created_time"],
            limit: 100,
          }),
        ).pipe(
          Effect.flatMap(decoded(Comments)),
          Effect.catch((failed) =>
            failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
              ? Effect.succeed({ data: [], paging: undefined })
              : Effect.fail(refusedAs(failed)),
          ),
        );
        const own = listed.data.find(
          (each) => each.from !== undefined && String(each.from.id) === pageOf(secret),
        );
        if (own === undefined) return;
        yield* moderated("delete", on(secret, deleteComment({ comment_id: own.id })));
      });

    const readMentions: MentionCalls["read"] = ({ secret }) =>
      Effect.gen(function* () {
        if (secret.scopes !== undefined && !secret.scopes.includes(facebookCommentScopes[0]))
          return { _tag: "PutOff", until: null } satisfies MentionsRead;
        const pageId = pageOf(secret);
        if (pageId === "") return { _tag: "PutOff", until: null } satisfies MentionsRead;
        const mentions: Array<ReadMention> = [];
        const usage = inboxUsage();
        let after: string | null = null;
        for (let page = 0; page < 10; page += 1) {
          if (usage.past())
            return mentions.length === 0
              ? yield* usage.putOff
              : ({ _tag: "Read", complete: false, mentions } satisfies MentionsRead);
          const listed = yield* on(
            secret,
            listPageTagged({
              page_id: pageId,
              fields: ["id", "message", "story", "created_time", "permalink_url", "from{id,name}"],
              limit: 25,
              ...(after === null ? {} : { after }),
            }),
            usage.observe,
          ).pipe(Effect.flatMap(decoded(TaggedPosts)));
          for (const item of listed.data) {
            const created = item.created_time === undefined ? null : instantOf(item.created_time);
            if (created === null) continue;
            mentions.push({
              platformMentionId: item.id,
              kind: "post",
              mediaId: item.id,
              commentId: null,
              author:
                item.from === undefined
                  ? null
                  : {
                      platformId: String(item.from.id),
                      handle: "",
                      displayName: item.from.name ?? null,
                    },
              text: item.message ?? item.story ?? "",
              permalink: item.permalink_url ?? null,
              mentionedAt: DateTime.makeUnsafe(created.getTime()),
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
      if (commentId !== null && commentId !== "") {
        return on(secret, createCommentComments({ comment_id: commentId, message: text })).pipe(
          Effect.flatMap(decoded(Made)),
          Effect.matchEffect({
            onFailure: (failed) => sendFailed(failed, replyCodes),
            onSuccess: ({ id }) =>
              Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: id, permalink: null }),
          }),
        );
      }
      if (mediaId !== null && mediaId !== "") {
        return on(secret, createPostComments({ post_id: mediaId, message: text })).pipe(
          Effect.flatMap(decoded(Made)),
          Effect.matchEffect({
            onFailure: (failed) => sendFailed(failed, replyCodes),
            onSuccess: ({ id }) =>
              Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: id, permalink: null }),
          }),
        );
      }
      return Effect.fail(InboxRefused.make({ reason: "refused" }));
    };

    const listLabels: LabelCalls["listLabels"] = ({ secret }) =>
      Effect.gen(function* () {
        const pageId = pageOf(secret);
        if (pageId === "") return yield* InboxRefused.make({ reason: "refused" });
        const labels: Array<ReadLabel> = [];
        let after: string | null = null;
        for (let page = 0; page < 10; page += 1) {
          const listed = yield* on(
            secret,
            listPageCustomLabels({
              page_id: pageId,
              fields: ["id", "page_label_name"],
              limit: 100,
              ...(after === null ? {} : { after }),
            }),
          ).pipe(Effect.flatMap(decoded(CustomLabelsPage)), Effect.mapError(refusedAs));
          for (const item of listed.data) {
            labels.push({
              id: String(item.id),
              name: item.page_label_name ?? item.name ?? "",
            });
          }
          after = nextCursor(listed.paging);
          if (after === null) break;
        }

        return labels;
      });

    const createLabel: LabelCalls["createLabel"] = ({ secret, name }) => {
      const pageId = pageOf(secret);
      if (pageId === "") return Effect.fail(InboxRefused.make({ reason: "refused" }));
      return on(secret, createPageCustomLabels({ page_id: pageId, page_label_name: name })).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.mapBoth({ onFailure: refusedAs, onSuccess: ({ id }): ReadLabel => ({ id, name }) }),
      );
    };

    const deleteLabel: LabelCalls["deleteLabel"] = ({ secret, labelId }) =>
      on(
        secret,
        deletePageUserMessageThreadLabel({ page_user_message_thread_label_id: labelId }),
      ).pipe(
        Effect.asVoid,
        Effect.catch((failed) =>
          failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
            ? Effect.void
            : Effect.fail(refusedAs(failed)),
        ),
      );

    const listConversationLabels: LabelCalls["listConversationLabels"] = ({ secret, psid }) =>
      Effect.gen(function* () {
        if (psid.trim() === "") return [];
        const labels: Array<ReadLabel> = [];
        let after: string | null = null;
        for (let page = 0; page < 10; page += 1) {
          const listed = yield* on(
            secret,
            listUserCustomLabels({
              user_id: psid,
              fields: ["id", "page_label_name"],
              limit: 100,
              ...(after === null ? {} : { after }),
            }),
          ).pipe(Effect.flatMap(decoded(CustomLabelsPage)), Effect.mapError(refusedAs));
          for (const item of listed.data) {
            labels.push({
              id: String(item.id),
              name: item.page_label_name ?? item.name ?? "",
            });
          }
          after = nextCursor(listed.paging);
          if (after === null) break;
        }

        return labels;
      });

    // Note: `@distilled.cloud/meta-business`'s `CreatePageUserMessageThreadLabelLabelRequest` /
    // `DeletePageUserMessageThreadLabelLabelRequest` currently type `user: number`, which loses
    // precision for 64-bit Messenger PSIDs (> Number.MAX_SAFE_INTEGER). We send the exact string
    // PSID over the signed Graph exchange until the upstream spec patch is verified on live wire.
    const labelAssociationCall = (
      secret: Secret,
      method: "POST" | "DELETE",
      labelId: string,
      psid: string,
    ): Effect.Effect<void, InboxRefused> => {
      const reached = as(secret);
      const url = versioned(reached.origin, graphVersion, `/${encodeURIComponent(labelId)}/label`);
      const body =
        method === "POST" ? { body: new TextEncoder().encode(JSON.stringify({ user: psid })) } : {};
      return addProof(url, reached.token, reached.proofOf).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (method === "DELETE") {
              url.searchParams.set("user", psid);
            }
            return exchange(
              {
                url,
                method,
                headers: {
                  authorization: `Bearer ${reached.token}`,
                  accept: "application/json",
                  ...(method === "POST" ? { "content-type": "application/json" } : {}),
                },
                ...body,
              },
              LabelSuccess,
            );
          }),
        ),
        Effect.asVoid,
        Effect.catch((failed) =>
          method === "DELETE" && failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
            ? Effect.void
            : Effect.fail(refusedAs(failed)),
        ),
        Effect.provideService(PlatformHttp, http),
      );
    };

    const messages = metaMessages(
      http,
      as,
      "messenger",
      (secret) =>
        secret.scopes === undefined ||
        facebookMessageScopes.every((scope) => secret.scopes?.includes(scope)),
      settings.messaging,
    );

    const adapter = {
      comments: { read: readComments, reply, findReply, comment, findComment },
      reviews: {
        read: readReviews,
        reply: replyToReview,
        findReply: findReviewReply,
        deleteReply: deleteReviewReply,
      },
      mentions: { read: readMentions, reply: replyToMention },
      labels: {
        listLabels,
        createLabel,
        deleteLabel,
        listConversationLabels,
        assignLabel: ({ secret, labelId, psid }) =>
          labelAssociationCall(secret, "POST", labelId, psid),
        removeLabel: ({ secret, labelId, psid }) =>
          labelAssociationCall(secret, "DELETE", labelId, psid),
      },
      // Hides, shows or deletes someone's comment under the Page's post (`POST /{comment}` `is_hidden`, `DELETE /{comment}`).
      moderate: ({ secret, platformCommentId, action }) =>
        action !== "hide" && action !== "unhide" && action !== "delete"
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : moderated(
              action,
              action === "delete"
                ? on(secret, deleteComment({ comment_id: platformCommentId }))
                : on(
                    secret,
                    updateComment({ comment_id: platformCommentId, is_hidden: action === "hide" }),
                  ),
            ),
      likeComment: ({ secret, platformCommentId, action }) =>
        (action === "like"
          ? on(secret, createCommentLikes({ comment_id: platformCommentId })).pipe(Effect.asVoid)
          : on(secret, deleteCommentLikes({ comment_id: platformCommentId })).pipe(Effect.asVoid)
        ).pipe(
          Effect.catch((failed) =>
            action === "unlike" && failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
              ? Effect.void
              : Effect.fail(refusedAs(failed)),
          ),
        ),
      likePost: ({ secret, platformPostId, action }) =>
        (action === "like"
          ? on(secret, createPostLikes({ post_id: platformPostId })).pipe(Effect.asVoid)
          : on(secret, deletePostLikes({ post_id: platformPostId })).pipe(Effect.asVoid)
        ).pipe(
          Effect.catch((failed) =>
            action === "unlike" && failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
              ? Effect.void
              : Effect.fail(refusedAs(failed)),
          ),
        ),
      messages: {
        ...messages.messages,
        // The Page's webhook subscription to its messages (`POST /{page-id}/subscribed_apps`), renewed daily; preserves `feed` when comments are on.
        follow: ({ secret }) =>
          on(
            secret,
            createPageSubscribedApps({
              page_id: secret.account?.id ?? "",
              subscribed_fields: settings.comments
                ? ["feed", "messages", "message_echoes"]
                : ["messages", "message_echoes"],
            }),
          ).pipe(
            Effect.asVoid,
            Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })),
          ),
        unfollow: ({ secret }) =>
          (settings.comments
            ? on(
                secret,
                createPageSubscribedApps({
                  page_id: secret.account?.id ?? "",
                  subscribed_fields: ["feed"],
                }),
              ).pipe(Effect.asVoid)
            : on(secret, deletePageSubscribedApps({ page_id: secret.account?.id ?? "" })).pipe(
                Effect.asVoid,
              )
          ).pipe(Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" }))),
      },
      privateReplies: messages.privateReplies,
    } satisfies InboxAdapter;
    return adapter;
  });
