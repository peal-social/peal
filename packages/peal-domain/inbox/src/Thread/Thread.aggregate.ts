import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CommentId } from "../Comment/Comment.id.ts";
import { Platform } from "../Platform.ts";
import { nextReadOf, putOffFor } from "./Cadence.ts";
import { CloseThread } from "./CloseThread.command.ts";
import { EndThread } from "./EndThread.command.ts";
import { CommentsExpired, ExpireComments } from "./ExpireComments.command.ts";
import { ThreadFollowed } from "./FollowThread.command.ts";
import { ReadPutOff, RecordRead, ThreadRead } from "./RecordRead.command.ts";
import { RemoveThread, ThreadRemoved } from "./RemoveThread.command.ts";
import { ThreadId } from "./Thread.id.ts";
import { EndReason, ThreadEnded } from "./ThreadEnded.event.ts";

/** Whether a thread is still read, and when next; or why it stopped, and when. */
export const Reading = Schema.Union([
  Schema.TaggedStruct("Reading", { nextReadAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Ended", { endedAt: Schema.DateTimeUtc, reason: EndReason }),
]);
export type Reading = typeof Reading.Type;

export const ThreadState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Followed", {
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    postId: PostId,
    platform: Platform,
    publishedAt: Schema.DateTimeUtc,
    windowEndsAt: Schema.DateTimeUtc,
    reading: Reading,
    lastReadAt: Schema.NullOr(Schema.DateTimeUtc),
    /** When what the platform gave must be read again whole, or forgotten. */
    refreshBy: Schema.NullOr(Schema.DateTimeUtc),
    /** The bound the comments were last forgotten for, so a deadline that fires twice forgets once. */
    expiredFor: Schema.NullOr(Schema.DateTimeUtc),
    /** Every comment a read saw, by Peal's id: what removing the thread removes. */
    comments: Schema.Array(CommentId),
  }),
]);
export type ThreadState = typeof ThreadState.Type;
export type Followed = Extract<ThreadState, { readonly _tag: "Followed" }>;

const ended = (s: Followed, now: DateTime.Utc, reason: EndReason): Followed => ({
  ...s,
  reading: { _tag: "Ended", endedAt: now, reason },
});

/**
 * The comments under one post as it went out on one social account, and the
 * schedule they are read on. What the comments say lives in the comments'
 * store, never here: a thread knows only their ids, when it was read, and
 * whether the read was whole.
 */
export class Thread extends Domain.Aggregate(
  "Thread",
  {
    id: ThreadId,
    state: ThreadState,
    initial: { _tag: "Absent" },
    events: [ThreadFollowed],
    commands: [RecordRead, CloseThread, EndThread, ExpireComments, RemoveThread],
    keyOf: (command) => command.threadId,
    decide: {
      RecordRead: (s, cmd, { now }) => {
        if (s._tag !== "Followed" || s.reading._tag !== "Reading") return [];
        const result = cmd.result;
        switch (result._tag) {
          case "Missing":
            return [ThreadEnded.make({ reason: "missing" })];
          case "Unsupported":
            return [ThreadEnded.make({ reason: "unsupported" })];
          case "PutOff":
            return [ReadPutOff.make({ nextReadAt: DateTime.addDuration(now, putOffFor) })];
          case "Read": {
            const known = new Set<string>(s.comments);
            const received = result.seen.filter(
              (id, i) => !known.has(id) && result.seen.indexOf(id) === i,
            );
            return [
              ThreadRead.make({
                complete: result.complete,
                received,
                nextReadAt: nextReadOf(s.publishedAt, now),
                refreshBy: result.complete ? result.refreshBy : (s.refreshBy ?? result.refreshBy),
              }),
            ];
          }
        }
      },
      CloseThread: (s) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? [ThreadEnded.make({ reason: "window" })]
          : [],
      EndThread: (s, cmd) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? [ThreadEnded.make({ reason: cmd.reason })]
          : [],
      ExpireComments: (s, _, { now }) =>
        s._tag === "Followed" &&
        s.refreshBy !== null &&
        DateTime.toEpochMillis(s.refreshBy) <= DateTime.toEpochMillis(now) &&
        (s.expiredFor === null ||
          DateTime.toEpochMillis(s.expiredFor) !== DateTime.toEpochMillis(s.refreshBy))
          ? [CommentsExpired.make({ refreshBy: s.refreshBy })]
          : [],
      RemoveThread: (s) =>
        s._tag === "Followed" && s.reading._tag === "Ended"
          ? [ThreadRemoved.make({ socialAccountId: s.socialAccountId, comments: s.comments })]
          : [],
    },
    evolve: {
      ThreadFollowed: (_, e) => ({
        _tag: "Followed" as const,
        workspaceId: e.workspaceId,
        socialAccountId: e.socialAccountId,
        postId: e.postId,
        platform: e.platform,
        publishedAt: e.publishedAt,
        windowEndsAt: e.windowEndsAt,
        reading: { _tag: "Reading" as const, nextReadAt: e.nextReadAt },
        lastReadAt: null,
        refreshBy: null,
        expiredFor: null,
        comments: [],
      }),
      ThreadRead: (s, e, { at }) =>
        s._tag === "Followed"
          ? {
              ...s,
              reading:
                s.reading._tag === "Reading"
                  ? { _tag: "Reading" as const, nextReadAt: e.nextReadAt }
                  : s.reading,
              lastReadAt: at,
              refreshBy: e.refreshBy,
              comments: [...s.comments, ...e.received],
            }
          : s,
      ReadPutOff: (s, e) =>
        s._tag === "Followed" && s.reading._tag === "Reading"
          ? { ...s, reading: { _tag: "Reading" as const, nextReadAt: e.nextReadAt } }
          : s,
      ThreadEnded: (s, e, { at }) => (s._tag === "Followed" ? ended(s, at, e.reason) : s),
      CommentsExpired: (s, e) => (s._tag === "Followed" ? { ...s, expiredFor: e.refreshBy } : s),
      ThreadRemoved: () => ({ _tag: "Absent" as const }),
    },
    reply: {
      RecordRead: (s) => ({ kept: s._tag === "Followed" && s.reading._tag === "Reading" }),
    },
  },
  {
    description:
      "The comments under one post on one account: when they are read, and until when they are kept.",
  },
) {}
