import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { PostId } from "peal-domain-shared/Post.id";
import { Post } from "./Post.aggregate.ts";
import { PostState } from "./PostState.ts";

/**
 * Reads a post's current aggregate state directly, with no view lag, for the
 * server's allowance middleware and release fencing. Internal: no middleware,
 * served only in process.
 */
export class PostSnapshot extends Domain.Query(
  "PostSnapshot",
  {
    input: { postId: PostId },
    success: PostState,
  },
  {
    description:
      "Reads a post's current aggregate state directly, with no view lag. Internal, in process only.",
  },
) {}

export const PostSnapshotLive = PostSnapshot.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;

    return Effect.fn(function* ({ postId }) {
      return yield* posts.get(Post.ref(postId));
    });
  }),
);
