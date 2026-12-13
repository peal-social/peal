import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import type { CallRefusal, Outcome, ReadRefusal } from "../Adapter.ts";
import { type AnswerCall, type BlueskySettings, blueskyPlatform } from "./BlueskyAdapter.ts";
import { blueskySettings } from "./BlueskySettings.ts";

// Bluesky as the inbox reads and answers it: the replies under a post the
// account published (every part of a thread, the account's own left as
// its own), and a reply to one of them, made under a record key its call's
// key gives, so a reply is never made twice: a lookup by that key finds it,
// and a second create under it is refused. Its direct messages (the chat
// service) are not read: the sign-in asks no chat scope, so the inbox is
// told they are not granted. Bluesky has no reviews and no private replies;
// the inbox never asks it for them, and each answers that nothing went out.

/** A read put off: the platform down or slowing the account, until it said. */
const putOff = (refusal: ReadRefusal): Effect.Effect<CommentsRead, InboxRefused> =>
  refusal._tag === "TokenRefused"
    ? Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }))
    : Effect.succeed({
        _tag: "PutOff",
        until:
          refusal._tag === "RateLimited" && refusal.retryAfterMillis !== null
            ? DateTime.add(DateTime.nowUnsafe(), { milliseconds: refusal.retryAfterMillis })
            : null,
      });

/** A send the platform refused, nothing made: the inbox's reason. */
const refusedAs = (refusal: CallRefusal): InboxRefused => {
  switch (refusal._tag) {
    case "TokenRefused":
      return InboxRefused.make({ reason: "reconnectNeeded" });
    case "RateLimited":
      return InboxRefused.make({ reason: "rateLimited" });
    case "Unavailable":
      return InboxRefused.make({ reason: "platformUnavailable" });
    default:
      return InboxRefused.make({
        reason: refusal.code === "commentGone" ? "commentGone" : "refused",
      });
  }
};

const sendingOf = (outcome: Outcome): Sending =>
  outcome._tag === "Live"
    ? { _tag: "Sent", platformReplyId: outcome.platformPostId, permalink: outcome.permalink }
    : { _tag: "Unconfirmed", reason: "noResponse" };

export const blueskyInbox = (settings: BlueskySettings) =>
  Effect.gen(function* () {
    const { inbox } = yield* blueskyPlatform(settings);

    const callOf = (call: {
      readonly secret: AnswerCall["secret"];
      readonly platformCommentId: string;
      readonly text: string;
      readonly idempotencyKey: string;
      readonly startedAt: DateTime.Utc;
    }): AnswerCall => ({
      secret: call.secret,
      commentUri: call.platformCommentId,
      text: call.text,
      idempotencyKey: call.idempotencyKey,
      startedAt: call.startedAt,
    });
    const adapter = {
      comments: {
        read: ({ secret, platformPostId }) =>
          inbox.thread(secret, platformPostId).pipe(
            Effect.map((read): CommentsRead =>
              read._tag === "Missing"
                ? read
                : {
                    _tag: "Read",
                    complete: true,
                    refreshBy: null,
                    comments: read.comments.map((comment) => ({
                      platformCommentId: comment.platformCommentId,
                      parentId: comment.inReplyTo,
                      author: {
                        platformId: comment.authorId,
                        handle: comment.authorHandle,
                        displayName: comment.authorName,
                      },
                      fromSocialAccount: comment.fromAccount,
                      text: comment.text,
                      permalink: comment.permalink,
                      writtenAt: comment.createdAt,
                    })),
                  },
            ),
            Effect.catch(putOff),
          ),
        // A first send: a refusal proves nothing was made; no answer may have made it.
        reply: (call) =>
          inbox
            .answer(callOf(call))
            .pipe(Effect.mapBoth({ onFailure: refusedAs, onSuccess: sendingOf })),
        // A resumed send: looked up by its key first. The lookup failing proves nothing either way.
        findReply: (call) =>
          inbox.findAnswer(callOf(call)).pipe(
            Effect.map(sendingOf),
            Effect.catch((refusal) =>
              refusal._tag === "TokenRefused"
                ? refusal.pipe(refusedAs, Effect.fail)
                : refusal._tag === "Unavailable" || refusal._tag === "RateLimited"
                  ? Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "interrupted" })
                  : refusal.pipe(refusedAs, Effect.fail),
            ),
          ),
        comment: ({ platformPostId, ...rest }) =>
          inbox
            .answer(callOf({ ...rest, platformCommentId: platformPostId }))
            .pipe(Effect.mapBoth({ onFailure: refusedAs, onSuccess: sendingOf })),
        findComment: ({ platformPostId, ...rest }) =>
          inbox.findAnswer(callOf({ ...rest, platformCommentId: platformPostId })).pipe(
            Effect.map(sendingOf),
            Effect.catch((refusal) =>
              refusal._tag === "TokenRefused"
                ? refusal.pipe(refusedAs, Effect.fail)
                : refusal._tag === "Unavailable" || refusal._tag === "RateLimited"
                  ? Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "interrupted" })
                  : refusal.pipe(refusedAs, Effect.fail),
            ),
          ),
      },
      // Hides/unhides replies under the account's post (threadgate), or deletes the account's own reply record.
      moderate: ({ secret, platformCommentId, action }) =>
        (action === "delete"
          ? inbox.deleteReply(secret, platformCommentId)
          : inbox.hideReply(secret, platformCommentId, action === "hide")
        ).pipe(Effect.mapError(refusedAs)),
      likeComment: ({ secret, platformCommentId, action }) =>
        inbox.like(secret, platformCommentId, action === "like").pipe(Effect.mapError(refusedAs)),
      likePost: ({ secret, platformPostId, action }) =>
        inbox.like(secret, platformPostId, action === "like").pipe(Effect.mapError(refusedAs)),
    } satisfies InboxAdapter;
    return adapter;
  });

/** Bluesky's entry in the real inbox registry. */
export const blueskyInboxEntry = blueskySettings.pipe(
  Effect.flatMap(blueskyInbox),
  Effect.map((bluesky) => ({ bluesky })),
  Effect.orDie,
);
