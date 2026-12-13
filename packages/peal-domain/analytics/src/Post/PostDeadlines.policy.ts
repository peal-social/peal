import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ledgerWait } from "../Schedule.ts";
import { PostMoved } from "./MovePost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostLedger } from "./PostLedger.projection.ts";
import { PostRefreshed } from "./RecordRefresh.command.ts";
import { RefreshPost } from "./RefreshPost.command.ts";
import { SettlePost } from "./SettlePost.command.ts";
import { PostTracked } from "./TrackPost.command.ts";
import { PostRemoved, PostUntracked, type UntrackReason } from "./UntrackPost.command.ts";

/**
 * How long a removed post is kept before it settles: past the end of any
 * window it had (a post goes live before it is removed, and is refreshed
 * for 30 days), so an announcement of it going live told late, or told
 * again after a crash, finds it removed, and once it is dropped finds its
 * window over (`Tracking`). It is never tracked again either way.
 */
export const removedKeptFor = "31 days";

/**
 * How long after a post stops being refreshed it settles and is dropped:
 * a day, by when every reader of its events has read them; a week and a
 * day for a post whose social account left, so the same account connected
 * again within the week (`leftKeptFor`) finds it and tracks it again; a
 * month and a day for a removed one (`removedKeptFor`).
 */
export const settleAfterOf = (
  reason: UntrackReason,
): "1 day" | "8 days" | typeof removedKeptFor => {
  if (reason === "removed") return removedKeptFor;
  return reason === "disconnected" ? "8 days" : "1 day";
};

/**
 * Arms each tracked post's next refresh: no cron scans for what is due.
 * Each post has one refresh deadline (`refresh:<targetId>`), which every
 * new turn replaces; a redelivered event arms the same one again. A post
 * no longer refreshed settles later (`settle:<targetId>:<seq>`), when it is
 * dropped. There is no deadline for its retention: its metrics are facts
 * in the `Snapshots` store, which purges them itself, so what waits in the
 * cluster grows with the posts refreshed this month, never with the posts
 * kept.
 *
 * A post's first refresh is armed once `PostLedger` has written the post's
 * row, which the refresh saves its reading into: its first slot can be the
 * instant it went live, before the projection has written anything, and a
 * reading with no row to go into is not kept, though the platform was
 * asked (and, on a platform that bills reads, paid).
 */
export class PostDeadlines extends Domain.Policy(
  "PostDeadlines",
  { from: Post, on: [PostTracked, PostRefreshed, PostMoved, PostUntracked, PostRemoved] },
  { description: "Arms each tracked post's next refresh, and the day it settles." },
) {}

export const PostDeadlinesLive = PostDeadlines.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const ledger = yield* PostLedger.Progress;

    return Effect.fn(function* ({ source, event, envelope }) {
      const targetId = source.id;
      if (event._tag === "PostTracked") {
        yield* ledger
          .caughtUp(
            { stream: envelope.stream, version: envelope.seq, events: [event] },
            { timeout: ledgerWait },
          )
          .pipe(
            Effect.catchTag("ConsistencyTimeout", () =>
              Effect.logWarning(
                "A post's first refresh is armed before its ledger row was written",
                { targetId },
              ),
            ),
          );
      }
      if (event._tag === "PostUntracked" || event._tag === "PostRemoved") {
        // One deadline per untracking, named by its event: a post untracked again after it settled
        // (removed, or moved back then untracked) settles again, which a resent id would not.
        yield* posts.schedule(SettlePost.make({ targetId, since: envelope.seq }), {
          after: event._tag === "PostRemoved" ? removedKeptFor : settleAfterOf(event.reason),
          commandId: `settle:${targetId}:${envelope.seq}`,
        });
        return;
      }
      if (event.next !== null) {
        yield* posts.schedule(RefreshPost.make({ targetId, due: event.next }), {
          at: event.next,
          commandId: `refresh:${targetId}`,
        });
      }
    });
  }),
);
