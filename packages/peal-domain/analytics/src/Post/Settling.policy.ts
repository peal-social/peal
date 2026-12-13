import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Snapshots } from "../Snapshots.ts";
import { DropPost } from "./DropPost.rewrite.ts";
import { Post } from "./Post.aggregate.ts";
import { isSettled } from "./PostState.ts";
import { PostSettled } from "./SettlePost.command.ts";

/**
 * Whenever a post settles, thin its snapshots to one a UTC day (the last
 * of each day: its hourly turns have stopped moving), then drop the post:
 * its events go, and its row and snapshots stay in the store, reported
 * until the store's purge ends their retention. The rewrite id names the
 * post, so a redelivered event drops it once, and thinning twice changes
 * nothing. Once settled, `Post` refuses moves and untracks (`SettledStaysSettled`),
 * and this policy checks `isSettled` both before thinning and before dropping
 * so a live `Tracked` post can never be wiped out.
 */
export class Settling extends Domain.Policy(
  "Settling",
  { from: Post, on: [PostSettled] },
  {
    description:
      "Thins a settled post's snapshots to one a day and drops the post, its metrics staying in the store.",
  },
) {}

export const SettlingLive = Settling.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ source }) {
      const beforeThinning = yield* posts.get(source);
      if (!isSettled(beforeThinning)) return;
      yield* snapshots.thinPost(source.id);
      const beforeDrop = yield* posts.get(source);
      if (!isSettled(beforeDrop)) return;
      yield* posts
        .rewrite(source, DropPost.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
