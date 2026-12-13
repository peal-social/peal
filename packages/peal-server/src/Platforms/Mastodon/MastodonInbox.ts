import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type MessagesRead,
} from "../../Inbox/InboxPlatforms.ts";
import { publicUrlConfig } from "../../PublicUrl.ts";
import type { ReadRefusal } from "../Adapter.ts";
import { type MastodonSettings, mastodonPlatform } from "./MastodonAdapter.ts";
import { MemoryMastodonApps } from "./MastodonApps.ts";

// Mastodon as the inbox reads and answers it (`MastodonAdapter.ts` holds the
// calls): the public replies under a post the account published, a reply
// to one (its author's mention first), and the account's direct messages
// (statuses of `direct` visibility, by conversation) with a message in one.
// Every send goes under the call's Idempotency-Key, which the instance
// keeps an hour: a resumed send within 50 minutes of it answers the status
// already made, or makes it; past that, nobody can tell. Mastodon has no
// reviews and no private replies; the inbox never asks it for them, and
// each answers that nothing went out.

/** A read put off: the instance down or slowing the account, until it said; a refused token is the gate's to renew. */
const putOff = <A>(
  refusal: ReadRefusal,
): Effect.Effect<
  A | { readonly _tag: "PutOff"; readonly until: DateTime.Utc | null },
  InboxRefused
> =>
  refusal._tag === "TokenRefused"
    ? Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }))
    : Effect.succeed({
        _tag: "PutOff",
        until:
          refusal._tag === "RateLimited" && refusal.retryAfterMillis !== null
            ? DateTime.add(DateTime.nowUnsafe(), { milliseconds: refusal.retryAfterMillis })
            : null,
      });

export const mastodonInbox = (settings: MastodonSettings) =>
  Effect.gen(function* () {
    const { inbox } = yield* mastodonPlatform(settings);

    const adapter = {
      comments: {
        read: ({ secret, platformPostId }) =>
          inbox.thread(secret, platformPostId).pipe(
            Effect.map((read): CommentsRead =>
              read._tag === "Missing"
                ? read
                : {
                    _tag: "Read",
                    complete: read.complete,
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
            Effect.catch((refusal) => putOff<CommentsRead>(refusal)),
          ),
        reply: (call) => inbox.reply(call),
        findReply: (call) => inbox.findReply(call),
        comment: ({ platformPostId, ...rest }) =>
          inbox.reply({ ...rest, platformCommentId: platformPostId }),
        findComment: ({ platformPostId, ...rest }) =>
          inbox.findReply({ ...rest, platformCommentId: platformPostId }),
      },
      messages: {
        read: ({ secret, revisions }) =>
          inbox.readMessages(secret, revisions).pipe(
            Effect.map((read): MessagesRead => read),
            Effect.catch((refusal) => putOff<MessagesRead>(refusal)),
          ),
        send: (call) => inbox.sendMessage(call),
        find: (call) => inbox.findMessage(call),
        openConversation: ({ participantId, participantUsername }) => {
          const raw = (participantUsername ?? participantId ?? "").trim();
          if (raw === "") return Effect.fail(InboxRefused.make({ reason: "refused" }));
          const normalized = raw.startsWith("@") ? raw : `@${raw}`;
          return Effect.succeed({
            platformConversationId: `direct:${normalized}`,
            participant: {
              platformId: participantId ?? normalized,
              handle: normalized,
              displayName: null,
            },
          });
        },
        editMessage: ({ secret, platformMessageId, text }) =>
          inbox.editMessageStatus(secret, platformMessageId, text),
        deleteMessage: ({ secret, platformMessageId }) =>
          inbox.deleteStatus(secret, platformMessageId),
      },
      // Mastodon allows deleting the connected account's own replies/statuses.
      moderate: ({ secret, platformCommentId, action }) =>
        action === "delete"
          ? inbox.deleteStatus(secret, platformCommentId)
          : Effect.fail(InboxRefused.make({ reason: "refused" })),
    } satisfies InboxAdapter;
    return adapter;
  });

/** Mastodon's entry in the real inbox registry (the apps' store, the sign-in's, is never asked). */
export const mastodonInboxEntry = publicUrlConfig.pipe(
  Effect.flatMap((website) => mastodonInbox({ website })),
  Effect.map((mastodon) => ({ mastodon })),
  Effect.provide(MemoryMastodonApps),
  Effect.orDie,
);
