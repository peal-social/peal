import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Snapshots } from "../Snapshots.ts";
import { PostMoved } from "./MovePost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostTracked } from "./TrackPost.command.ts";
import { PostUntracked } from "./UntrackPost.command.ts";

/** Every tracked post, one row each, in the store the reports read. */
export class PostLedger extends Domain.Projection(
  "PostLedger",
  { from: [Post], key: Post, on: [PostTracked, PostUntracked, PostMoved] },
  { description: "Every tracked post, for the reports across a workspace's posts." },
) {}

/**
 * Writes each post once (a replay writes the same row), keeps why it is no
 * longer refreshed and which social account it is on, and forgets it when the
 * post is removed: `DropPost` reaches this projection.
 */
export const PostLedgerLive = PostLedger.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;
    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          switch (event._tag) {
            case "PostTracked":
              yield* snapshots.putPost({
                targetId: key.id,
                postId: event.postId,
                workspaceId: event.workspaceId,
                socialAccountId: event.socialAccountId,
                platform: event.platform,
                platformPostId: event.platformPostId,
                permalink: event.permalink,
                publishedAt: event.publishedAt,
              });
              break;
            case "PostUntracked":
              yield* snapshots.untrackPost(key.id, event.reason);
              break;
            case "PostMoved":
              yield* snapshots.movePost(key.id, event.socialAccountId);
              break;
          }
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        const removed = new Set(batch.filter(({ after }) => after === undefined).map(({ key }) => key.id));
        for (const targetId of removed) yield* snapshots.forgetPost(targetId);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
