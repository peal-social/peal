import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { memberWith } from "peal-domain-shared/Permission";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { createPosts, schedulePosts } from "../Permissions.ts";
import { ChangeFeed, FeedChanged } from "./ChangeFeed.command.ts";
import { FeedStarted, type Mode } from "./CreateFeed.command.ts";
import { FeedId } from "./Feed.id.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import {
  afterFailure,
  dayOf,
  distinctDigests,
  FeedState,
  fold,
  type Following,
  newItems,
  nextReadAfter,
  standingOf,
} from "./FeedState.ts";
import { FeedTemplateInvalid } from "./FeedTemplateInvalid.rejection.ts";
import { FeedMoved } from "./MoveFeed.command.ts";
import { FeedPaused, PauseFeed } from "./PauseFeed.command.ts";
import { ReadDue, ReadFeed } from "./ReadFeed.command.ts";
import { FeedFailed, FeedRead, ItemsFound, RecordRead } from "./RecordRead.command.ts";
import { FeedRemoved, RemoveFeed } from "./RemoveFeed.command.ts";
import { FeedResumed } from "./ResumeFeed.command.ts";
import { FeedStopped, StopFeed } from "./StopFeed.command.ts";
import { templateProblem } from "./Template.ts";

/**
 * Who may run a feed in this mode: a member who writes posts, and, for a
 * queue, who may schedule them too.
 */
export const mayRun = Effect.fn(function* (workspaceId: WorkspaceId, mode: Mode) {
  const actor = yield* memberWith(createPosts, workspaceId);
  if (mode._tag === "Queue") yield* memberWith(schedulePosts, workspaceId);

  return actor;
});

/** The template's problem as the rejection says it, if it has one. */
export const templateRejection = (template: string): FeedTemplateInvalid | undefined => {
  const problem = templateProblem(template);
  return problem === undefined
    ? undefined
    : FeedTemplateInvalid.make({
        reason: problem.reason,
        placeholder: problem.reason === "unknownPlaceholder" ? problem.placeholder : null,
      });
};

/** The feed, or FeedNotFound. */
export const followed = (s: FeedState, feedId: FeedId): Following | FeedNotFound =>
  s._tag === "Following" ? s : FeedNotFound.make({ feedId });

/**
 * A web feed a workspace follows: where it is read, how its items become
 * posts, who they act as, and what its reads gave. Each read is due at a
 * time the feed keeps (`nextReadAt`), which `FeedTiming` arms as a
 * deadline on the feed itself: nothing scans for feeds that are due. A read
 * is numbered when it starts (`ReadDue`) and recorded once under that
 * number, and the digests of the items it met stay with the feed, so no
 * item is listed for making twice.
 */
export class Feed extends Domain.Aggregate(
  "Feed",
  {
    id: FeedId,
    state: FeedState,
    initial: { _tag: "Absent" },
    events: [FeedStarted, FeedMoved, FeedResumed],
    commands: [ChangeFeed, PauseFeed, RemoveFeed, ReadFeed, RecordRead, StopFeed],
    keyOf: (command) => command.feedId,
    decide: {
      ChangeFeed: Effect.fn(function* (s, cmd) {
        const feed = followed(s, cmd.feedId);
        if (feed._tag !== "Following") return yield* feed;
        yield* mayRun(feed.workspaceId, cmd.mode);
        const invalid = templateRejection(cmd.template);
        if (invalid !== undefined) return yield* invalid;

        return [
          FeedChanged.make({
            mode: cmd.mode,
            socialAccounts: cmd.socialAccounts,
            template: cmd.template,
          }),
        ];
      }),
      PauseFeed: Effect.fn(function* (s, cmd) {
        const feed = followed(s, cmd.feedId);
        if (feed._tag !== "Following") return yield* feed;
        yield* memberWith(createPosts, feed.workspaceId);

        return feed.status._tag === "Active" ? [FeedPaused.make()] : [];
      }),
      RemoveFeed: Effect.fn(function* (s, cmd) {
        const feed = followed(s, cmd.feedId);
        if (feed._tag !== "Following") return yield* feed;
        yield* memberWith(createPosts, feed.workspaceId);

        return [FeedRemoved.make()];
      }),
      ReadFeed: (s, _, { now }) =>
        s._tag === "Following" &&
        s.status._tag === "Active" &&
        s.pendingRead === null &&
        s.nextReadAt !== null &&
        !DateTime.isGreaterThan(s.nextReadAt, now)
          ? [ReadDue.make({ read: s.reads + 1 })]
          : [],
      RecordRead: (s, cmd, { now }) => {
        if (s._tag !== "Following" || s.pendingRead === null || s.pendingRead !== cmd.read)
          return [];
        return Match.valueTags(cmd.answer, {
          Failed: (failed) => {
            const failingSince = s.failingSince ?? now;
            const after = afterFailure(failingSince, failed.failure, failed.retryAfterMillis, now);
            return after._tag === "Stop"
              ? [
                  FeedFailed.make({
                    read: cmd.read,
                    failure: failed.failure,
                    failingSince,
                    nextReadAt: null,
                  }),
                  FeedStopped.make({ reason: after.reason }),
                ]
              : [
                  FeedFailed.make({
                    read: cmd.read,
                    failure: failed.failure,
                    failingSince,
                    nextReadAt: after.until,
                  }),
                ];
          },
          NotModified: () => [
            FeedRead.make({
              read: cmd.read,
              title: null,
              validators: null,
              nextReadAt: nextReadAfter(cmd.feedId, now),
            }),
          ],
          Read: (readAnswer) => {
            const read = FeedRead.make({
              read: cmd.read,
              title: readAnswer.title,
              validators: { etag: readAnswer.etag, lastModified: readAnswer.lastModified },
              nextReadAt: nextReadAfter(cmd.feedId, now),
            });
            const madeToday = s.today.day === dayOf(now) ? s.today.made : 0;
            const found = s.baseline
              ? {
                  make: [],
                  skipped: distinctDigests(readAnswer.items)
                    .filter((digest) => !s.seen.includes(digest))
                    .map((digest) => ({ digest, reason: "existing" as const })),
                }
              : (() => {
                  const items = newItems(readAnswer.items, s.seen, s.since, madeToday);
                  return {
                    make: items.make,
                    skipped: items.tooMany.map((item) => ({
                      digest: item.digest,
                      reason: "tooMany" as const,
                    })),
                  };
                })();
            return found.make.length === 0 && found.skipped.length === 0
              ? [read]
              : [read, ItemsFound.make(found)];
          },
        });
      },
      StopFeed: (s, cmd) =>
        s._tag === "Following" && s.status._tag !== "Stopped"
          ? [FeedStopped.make({ reason: cmd.reason })]
          : [],
    },
    evolve: {
      FeedStarted: (s, e, { at }) => fold.FeedStarted(s, e, at),
      FeedChanged: (s, e) => fold.FeedChanged(s, e),
      FeedMoved: (s, e, { at }) => fold.FeedMoved(s, e, at),
      FeedPaused: (s, e, { at }) => fold.FeedPaused(s, e, at),
      FeedResumed: (s, e, { at }) => fold.FeedResumed(s, e, at),
      FeedRemoved: (s, e) => fold.FeedRemoved(s, e),
      ReadDue: (s, e) => fold.ReadDue(s, e),
      FeedRead: (s, e) => fold.FeedRead(s, e),
      FeedFailed: (s, e) => fold.FeedFailed(s, e),
      ItemsFound: (s, e, { at }) => fold.ItemsFound(s, e, at),
      FeedStopped: (s, e, { at }) => fold.FeedStopped(s, e, at),
    },
    reply: {
      ChangeFeed: standingOf,
      PauseFeed: standingOf,
    },
  },
  {
    description:
      "A web feed a workspace follows: its address, how its items become posts, and what its reads gave.",
  },
) {}
