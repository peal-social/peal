import {
  createReplyManageReply,
  createUserThreads,
  createUserThreadsPublish,
  deleteMedia,
  getContainer,
  getUser,
  listMediaConversation,
  listUserReplies,
} from "@distilled.cloud/meta-threads/meta-threads";
import type { MetaThreadsOpContext } from "@distilled.cloud/meta-threads/Protocol";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type CommentsRead,
  InboxRefused,
  type InboxAdapter,
  type ReadComment,
  type Sending,
  type CommentCalls,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import {
  decoded,
  defaultPolling,
  instantOf,
  Made,
  type MetaHosts,
  nextCursor,
  Paging,
  pause,
  type Polling,
  refusalOf,
  threads,
} from "../Meta/Graph.ts";
import { foundAmong, readFailed, replyCodes, sendFailed } from "../Meta/MetaInbox.ts";
import { PlatformHttp } from "../PlatformHttp.ts";

// A Threads account's replies, as the inbox reads and answers them (old
// server's Threads reader, on this contract): `GET /{post}/conversation`
// lists every reply under a post, at every depth, each with the one it
// answers (`replied_to`) and whether the account wrote it; an answer is a
// reply container (`reply_to_id`), processed, then published. A publish
// whose answer was lost reads its container: published, it is sent;
// finished only, it is published again (a container is published once at
// most); anything else stays unconfirmed. Threads has no direct messages,
// no private replies and no reviews Peal reads.

const Conversation = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      text: Schema.optional(Schema.String),
      username: Schema.optional(Schema.String),
      timestamp: Schema.optional(Schema.String),
      replied_to: Schema.optional(Schema.Struct({ id: Schema.String })),
      is_reply_owned_by_me: Schema.optional(Schema.Boolean),
    }),
  ),
  paging: Paging,
});
const Replies = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      text: Schema.optional(Schema.String),
      timestamp: Schema.optional(Schema.String),
      replied_to: Schema.optional(Schema.Struct({ id: Schema.String })),
    }),
  ),
});
const ContainerStatus = Schema.Struct({ status: Schema.String });

const maxPages = 20;

export const threadsInbox = (settings: { readonly hosts: MetaHosts; readonly polling?: Polling }) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const polling = settings.polling ?? defaultPolling;
    const on = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, MetaThreadsOpContext>,
    ) =>
      threads(
        secret.accessToken,
        settings.hosts.threadsGraph,
      )(effect).pipe(Effect.provideService(PlatformHttp, http));
    const accountOf = (secret: Secret) => secret.account?.id ?? "";

    const readComments: CommentCalls["read"] = ({ secret, platformPostId }) =>
      Effect.gen(function* () {
        const comments: Array<ReadComment> = [];
        let after: string | null = null;
        for (let page = 0; page < maxPages; page += 1) {
          const listed = yield* on(
            secret,
            listMediaConversation({
              threads_media_id: platformPostId,
              fields: ["id", "text", "username", "timestamp", "replied_to", "is_reply_owned_by_me"],
              ...(after === null ? {} : { after }),
            }),
          ).pipe(Effect.flatMap(decoded(Conversation)));
          for (const each of listed.data) {
            const written = instantOf(each.timestamp);
            if (written === null) continue;
            const parent = each.replied_to?.id;
            comments.push({
              platformCommentId: each.id,
              parentId: parent === undefined || parent === platformPostId ? null : parent,
              // Threads gives the author's username, not their id: the username stands for both.
              author:
                each.username === undefined
                  ? null
                  : { platformId: each.username, handle: `@${each.username}`, displayName: null },
              fromSocialAccount: each.is_reply_owned_by_me === true,
              text: each.text ?? "",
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
          if (failed._tag === "Answered" && refusalOf(failed)._tag === "gone") {
            return on(secret, getUser({ threads_user_id: "me", fields: ["id"] })).pipe(
              Effect.match({
                onFailure: (): CommentsRead => ({ _tag: "PutOff", until: null }),
                onSuccess: (): CommentsRead => ({ _tag: "Missing" }),
              }),
            );
          }
          return readFailed(failed);
        }),
      );

    const unconfirmed: Sending = { _tag: "Unconfirmed", reason: "noResponse" };

    const publishContainer = (secret: Secret, containerId: string) =>
      on(
        secret,
        createUserThreadsPublish({ threads_user_id: accountOf(secret), creation_id: containerId }),
      ).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.map(({ id }): Sending => ({
          _tag: "Sent",
          platformReplyId: String(id),
          permalink: null,
        })),
      );

    const reply: CommentCalls["reply"] = ({ secret, platformCommentId, text }) =>
      Effect.gen(function* () {
        // The container and its processing: made again harmlessly, nothing is visible yet.
        const made = yield* on(
          secret,
          createUserThreads({
            threads_user_id: accountOf(secret),
            media_type: "TEXT",
            text,
            reply_to_id: platformCommentId,
          }),
        ).pipe(
          Effect.flatMap(decoded(Made)),
          Effect.mapError((failed) =>
            failed._tag === "Answered"
              ? sendFailedReason(failed)
              : InboxRefused.make({ reason: "platformUnavailable" }),
          ),
        );
        const containerId = String(made.id);
        for (let round = 0; ; round += 1) {
          const status = yield* on(
            secret,
            getContainer({ threads_container_id: containerId, fields: ["status"] }),
          ).pipe(
            Effect.flatMap(decoded(ContainerStatus)),
            Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })),
          );
          if (status.status === "FINISHED") break;
          if (status.status !== "IN_PROGRESS" || round >= polling.times)
            return yield* InboxRefused.make({ reason: "platformUnavailable" });
          yield* pause(polling);
        }
        // The publish: lost, the container says whether it went.
        return yield* publishContainer(secret, containerId).pipe(
          Effect.catch((failed) =>
            failed._tag === "NoAnswer" && failed.noAnswer.sent === "lost"
              ? on(
                  secret,
                  getContainer({ threads_container_id: containerId, fields: ["status"] }),
                ).pipe(
                  Effect.flatMap(decoded(ContainerStatus)),
                  Effect.flatMap((status) =>
                    status.status === "FINISHED"
                      ? publishContainer(secret, containerId)
                      : Effect.succeed(unconfirmed),
                  ),
                  // The publish may have gone: whatever stops the status read (a token refused, no answer),
                  // the reply is unconfirmed, never refused, so nothing sends it again.
                  Effect.orElseSucceed(() => unconfirmed),
                )
              : sendFailed(failed, replyCodes),
          ),
        );
      });

    const sendFailedReason = (failed: Parameters<typeof refusalOf>[0]) => {
      const refusal = refusalOf(failed);
      if (refusal._tag === "token" && !refusal.permission) {
        return InboxRefused.make({ reason: "reconnectNeeded" });
      }
      if (refusal._tag === "rateLimited") return InboxRefused.make({ reason: "rateLimited" });
      if (refusal._tag === "unavailable") {
        return InboxRefused.make({ reason: "platformUnavailable" });
      }
      if (refusal._tag === "gone") return InboxRefused.make({ reason: "commentGone" });
      return InboxRefused.make({ reason: "refused" });
    };

    /** The account's own reply to the comment with the call's text since it began, among its latest replies. */
    const findReply: CommentCalls["findReply"] = ({ secret, platformCommentId, text, startedAt }) =>
      on(
        secret,
        listUserReplies({
          threads_user_id: accountOf(secret),
          fields: ["id", "text", "timestamp", "replied_to"],
          limit: 25,
        }),
      ).pipe(
        Effect.flatMap(decoded(Replies)),
        Effect.map(({ data }) =>
          foundAmong(
            // Only the replies to this comment: the same words answering another are not this answer.
            data
              .filter((each) => each.replied_to?.id === platformCommentId)
              .map((each) => ({
                id: each.id,
                fromAccount: true,
                text: each.text ?? "",
                at: instantOf(each.timestamp),
              })),
            text,
            startedAt,
          ),
        ),
        Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "interrupted" })),
      );

    // Threads supports reading/replying, hiding top-level replies (`manage_reply`), and deleting own replies.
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
        (action === "delete"
          ? on(secret, deleteMedia({ threads_media_id: platformCommentId }))
          : on(
              secret,
              createReplyManageReply({
                threads_reply_id: platformCommentId,
                hide: action === "hide",
              }),
            )
        ).pipe(
          Effect.asVoid,
          Effect.catch((failed) => {
            if (failed._tag !== "Answered")
              return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
            const refusal = refusalOf(failed);
            if (action === "delete" && refusal._tag === "gone") return Effect.void;
            return Effect.fail(sendFailedReason(failed));
          }),
        ),
    } satisfies InboxAdapter;
    return adapter;
  });
