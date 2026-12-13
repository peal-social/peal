import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
 * Writes each post once (a replay writes the same row), and keeps why it is
 * no longer refreshed and which social account it is on. When the post is
 * dropped (`DropPost`), its row is released, not deleted: it is no longer
 * held by a post in the model, and its metrics stay until the store's
 * purge. The policies that remove metrics (a social account forgotten, an
 * erasure) delete them from the store themselves.
 */
export const PostLedgerLive = PostLedger.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          yield* Match.valueTags(event, {
            PostTracked: (e) =>
              snapshots.putPost({
                targetId: key.id,
                postId: e.postId,
                workspaceId: e.workspaceId,
                socialAccountId: e.socialAccountId,
                platform: e.platform,
                platformPostId: e.platformPostId,
                permalink: e.permalink,
                publishedAt: e.publishedAt,
                source: e.source,
              }),
            PostUntracked: (e) => snapshots.untrackPost(key.id, e.reason),
            PostMoved: (e) => snapshots.movePost(key.id, e.socialAccountId),
          });
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        const removed = new Set(
          batch.filter(({ after }) => after === undefined).map(({ key }) => key.id),
        );
        for (const targetId of removed) yield* snapshots.releasePost(targetId);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
