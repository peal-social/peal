import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Snapshots } from "../Snapshots.ts";
import { DropPost } from "./DropPost.rewrite.ts";
import { PostExpired } from "./ExpirePost.command.ts";
import { Post } from "./Post.aggregate.ts";

/**
 * Whenever a post's retention ends, remove its snapshots from the store and
 * the post itself: the rewrite takes its events and, through the
 * `Ledger` projection, its row. The rewrite id names the post, so a
 * redelivered event removes it once.
 */
export class PostRemoval extends Domain.Policy(
  "PostRemoval",
  { from: Post, on: [PostExpired] },
  { description: "Removes a post and its snapshots once its retention ended." },
) {}

export const PostRemovalLive = PostRemoval.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ source }) {
      yield* snapshots.forgetPost(source.id);
      yield* posts.rewrite(source, new DropPost(), { rewriteId: `drop:${source.id}` }).pipe(Effect.orDie);
    });
  }),
);
