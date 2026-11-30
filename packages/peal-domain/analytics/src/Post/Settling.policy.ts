import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Snapshots } from "../Snapshots.ts";
import { DropPost } from "./DropPost.rewrite.ts";
import { Post } from "./Post.aggregate.ts";
import { PostSettled } from "./SettlePost.command.ts";

/**
 * Whenever a post settles, thin its snapshots to one a UTC day (the last
 * of each day: its hourly turns have stopped moving), then drop the post:
 * its events go, and its row and snapshots stay in the store, reported
 * until the store's purge ends their retention. The rewrite id names the
 * post, so a redelivered event drops it once, and thinning twice changes
 * nothing.
 */
export class Settling extends Domain.Policy(
  "Settling",
  { from: Post, on: [PostSettled] },
  { description: "Thins a settled post's snapshots to one a day and drops the post, its metrics staying in the store." },
) {}

export const SettlingLive = Settling.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ source }) {
      yield* snapshots.thinPost(source.id);
      yield* posts.rewrite(source, new DropPost(), { rewriteId: `drop:${source.id}` }).pipe(Effect.orDie);
    });
  }),
);
