import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Redacted from "effect/Redacted";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import type { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import type { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import type { DueRow } from "peal-domain-inbox/Thread/ThreadIndex";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import * as Hashes from "../Hashes.ts";
import type { InboxGate } from "./GateLive.ts";
import type { InboxMeter } from "./InboxMeter.ts";
import type { CommentsRead, InboxRefused } from "./InboxPlatforms.ts";
import type { InboxSettings } from "./InboxSettings.ts";

const iso = (at: DateTime.Utc) => DateTime.formatIso(at);

/** A keyed digest of who wrote a comment, stable per social account: what lets an automation answer a person once. */
const digestOf = (
  key: Redacted.Redacted<string>,
  socialAccountId: SocialAccountId,
  authorId: string,
) =>
  Effect.map(
    Hashes.hmacSha256(Redacted.value(key), `${socialAccountId}\u0000${authorId}`),
    Base64Url.encode,
  );

export interface ThreadReadDeps {
  readonly inbox: typeof InboxInternalApi.Client.Service;
  readonly gate: InboxGate["Service"];
  readonly store: CommentStore["Service"];
  readonly settings: InboxSettings["Service"];
  readonly meter: InboxMeter["Service"];
}

/**
 * Reads a single thread through its social account's gate, writes its comments
 * to the store, records the read on `Thread` (`RecordRead`), and retracts from
 * the store if the thread ended meanwhile. Shared between the scheduled
 * comments sweep (`Sweeps.ts`) and the runner's `Gate.readThread` port
 * (`GateLive.ts`, triggered by `ThreadRefresh` on `ThreadNudged`).
 */
export const readThreadWith = Effect.fn("Peal.Inbox.readThreadWith")(function* (
  deps: ThreadReadDeps,
  row: DueRow,
  now: DateTime.Utc,
) {
  const { inbox, gate, store, settings, meter } = deps;
  const record = (result: Parameters<typeof inbox.RecordRead>[0]["result"]) =>
    inbox
      .RecordRead(
        { threadId: row.threadId, result },
        { commandId: `read:${row.threadId}:${iso(now)}`, consistency: "strong" },
      )
      .pipe(
        Effect.map(({ reply }) => reply.kept),
        Effect.catchTag("CommandIdReused", () =>
          inbox.Kept({ ask: { _tag: "Thread", threadId: row.threadId } }),
        ),
        Effect.orDie,
      );
  if (!settings.platforms.has(row.platform)) {
    yield* record({ _tag: "Unsupported" });
    return;
  }
  const metering = {
    workspaceId: row.workspaceId,
    platform: row.platform,
    readId: `${row.threadId}@${iso(now)}`,
  };
  const claimed = yield* meter.claim(metering);
  if (claimed === "refused") {
    yield* record({ _tag: "PutOff" });
    return;
  }
  const read = yield* gate
    .through(
      row.socialAccountId,
      ({
        adapter,
        secret,
      }): Effect.Effect<CommentsRead | { readonly _tag: "Unsupported" }, InboxRefused> =>
        adapter.comments === undefined
          ? Effect.succeed({ _tag: "Unsupported" as const })
          : adapter.comments.read({ secret, platformPostId: row.platformPostId }),
    )
    .pipe(
      Effect.catchTag("InboxRefused", () =>
        Effect.succeed({ _tag: "PutOff" as const, until: null }),
      ),
    );
  if (read._tag !== "Read") yield* meter.giveBack(metering, claimed);
  if (read._tag === "Unsupported") {
    yield* record({ _tag: "Unsupported" });
    return;
  }
  if (read._tag !== "Read") {
    yield* record(read._tag === "Missing" ? { _tag: "Missing" } : { _tag: "PutOff" });
    return;
  }
  const comments = yield* Effect.forEach(
    read.comments,
    (comment) =>
      Effect.map(
        comment.author === null
          ? Effect.succeed(null)
          : digestOf(settings.digestKey, row.socialAccountId, comment.author.platformId),
        (authorKey) => ({
          commentId: CommentId.make(`${row.threadId}/${comment.platformCommentId}`),
          threadId: row.threadId,
          workspaceId: row.workspaceId,
          socialAccountId: row.socialAccountId,
          platformCommentId: comment.platformCommentId,
          parentId: comment.parentId,
          author: comment.author,
          authorKey,
          fromSocialAccount: comment.fromSocialAccount,
          text: comment.text,
          permalink: comment.permalink,
          writtenAt: comment.writtenAt,
        }),
      ),
    { concurrency: "unbounded" },
  );
  yield* store.write({
    threadId: row.threadId,
    at: now,
    complete: read.complete,
    comments,
  });
  const kept = yield* record({
    _tag: "Read",
    complete: read.complete,
    seen: comments.map((comment) => comment.commentId),
    refreshBy: read.refreshBy,
  });
  if (!kept) yield* store.retract(row.threadId, now);
});
