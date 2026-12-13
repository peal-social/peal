import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FeedStarted } from "./CreateFeed.command.ts";
import { Feed } from "./Feed.aggregate.ts";
import type { FeedId } from "./Feed.id.ts";
import { Follows, Unfollow } from "./Follows.aggregate.ts";
import { FeedMoved } from "./MoveFeed.command.ts";
import { FeedPaused } from "./PauseFeed.command.ts";
import { ReadFeed } from "./ReadFeed.command.ts";
import { FeedFailed, FeedRead } from "./RecordRead.command.ts";
import { FeedRemoved } from "./RemoveFeed.command.ts";
import { FeedResumed } from "./ResumeFeed.command.ts";
import { FeedStopped } from "./StopFeed.command.ts";

/** The command id of a feed's next read: one per feed, so arming it again replaces it. */
export const readDeadlineOf = (feedId: FeedId): string => `read:${feedId}`;

/**
 * Whenever a feed is added, moved or resumed, read it at once (its
 * baseline); whenever a read is recorded, arm the next at the time the
 * feed keeps; whenever it is paused, stopped or removed, disarm it, and a
 * removed feed no longer counts. No cron scans for feeds that are due. A
 * deadline that fires anyway finds a feed that is not due, and reads
 * nothing.
 */
export class FeedTiming extends Domain.Policy(
  "FeedTiming",
  {
    from: Feed,
    on: [
      FeedStarted,
      FeedMoved,
      FeedResumed,
      FeedRead,
      FeedFailed,
      FeedPaused,
      FeedStopped,
      FeedRemoved,
    ],
  },
  {
    description:
      "Reads a feed at once when it starts, arms its next read after each, and disarms it when it stops.",
  },
) {}

export const FeedTimingLive = FeedTiming.toLayer(
  Effect.gen(function* () {
    const feeds = yield* Feed;
    const follows = yield* Follows;

    const disarm = (feedId: FeedId) =>
      feeds
        .unschedule(feedId, readDeadlineOf(feedId))
        .pipe(
          Effect.catchTag(
            ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
            () => Effect.void,
          ),
        );
    return Effect.fn(function* ({ source, event }) {
      switch (event._tag) {
        case "FeedStarted":
        case "FeedMoved":
        case "FeedResumed":
          yield* feeds.send(ReadFeed.make({ feedId: source.id }));
          return;
        case "FeedRead":
        case "FeedFailed":
          if (event.nextReadAt === null) return;
          yield* feeds.schedule(ReadFeed.make({ feedId: source.id }), {
            at: event.nextReadAt,
            commandId: readDeadlineOf(source.id),
          });
          return;
        case "FeedRemoved": {
          yield* disarm(source.id);
          const feed = yield* feeds.get(source);
          if (feed._tag === "Removed")
            yield* follows.send(
              Unfollow.make({ workspaceId: feed.workspaceId, feedId: source.id }),
            );
          return;
        }
        default:
          return yield* disarm(source.id);
      }
    });
  }),
);
