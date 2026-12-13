import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ThreadFollowed } from "./FollowThread.command.ts";
import { ThreadNudged } from "./NudgeThread.command.ts";
import { ReadPutOff, ThreadRead } from "./RecordRead.command.ts";
import { ThreadMarkedAsAd } from "./TagThreadAsAd.command.ts";
import { Thread } from "./Thread.aggregate.ts";
import { ThreadEnded } from "./ThreadEnded.event.ts";
import { ThreadIndex } from "./ThreadIndex.ts";

/**
 * When each thread is due, in the index the comments sweep reads: what
 * triggers a read is the sweep (a `Cluster.Cron` of the server, every ten
 * minutes from minute 2), and what it reads is what this says is due.
 * Writing a row again leaves it as the last event says, so a replay
 * converges.
 */
export class Schedule extends Domain.Projection(
  "Schedule",
  {
    from: [Thread],
    key: Thread,
    on: [ThreadFollowed, ThreadMarkedAsAd, ThreadRead, ReadPutOff, ThreadNudged, ThreadEnded],
  },
  { description: "When each followed thread is next due, for the comments sweep." },
) {}

export const ScheduleLive = Schedule.toLayer(
  Effect.gen(function* () {
    const index = yield* ThreadIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          switch (event._tag) {
            case "ThreadFollowed":
              yield* index.follow({
                threadId: key.id,
                workspaceId: event.workspaceId,
                socialAccountId: event.socialAccountId,
                platform: event.platform,
                postId: event.postId,
                platformPostId: event.platformPostId,
                publishedAt: event.publishedAt,
                nextReadAt: event.nextReadAt,
                ...(event.isAd === undefined ? {} : { isAd: event.isAd }),
                ...(event.adId === undefined ? {} : { adId: event.adId }),
              });
              break;
            case "ThreadMarkedAsAd":
              yield* index.tagAd(key.id, event.adId);
              break;
            case "ThreadRead":
            case "ReadPutOff":
            case "ThreadNudged":
              yield* index.reschedule(key.id, event.nextReadAt);
              break;
            case "ThreadEnded":
              yield* index.reschedule(key.id, null);
              break;
          }
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
);
