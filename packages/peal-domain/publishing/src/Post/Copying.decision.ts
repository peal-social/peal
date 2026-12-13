import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { createPosts, readPosts } from "../Permissions.ts";
import { copiedTargetOf, CopyPost } from "./CopyPost.command.ts";
import { PostCreated, PostExists } from "./CreatePost.command.ts";
import { viaOf } from "./Origin.ts";
import { standingOf } from "./Placement.ts";
import { Post } from "./Post.aggregate.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import type { Written } from "./PostState.ts";
import type { Destination } from "./Target.ts";

/** The social accounts a copy goes to: the post's, but those dropped from it, with their options. */
export const copiedTargets = (
  post: Written,
  copy: CopyPost["postId"],
): ReadonlyArray<Destination> =>
  post.targets
    .filter((target) => !(target.status._tag === "Cancelled" && target.status.dropped === true))
    .map((target) => ({
      targetId: copiedTargetOf(copy, target.socialAccountId),
      socialAccountId: target.socialAccountId,
      ...(target.options === undefined ? {} : { options: target.options }),
    }));

/**
 * Make a draft of a post, as one decision across the post copied and the
 * copy: the copy is written from what the post says now, and an id already
 * taken is refused. The post copied is read, never changed. A post of
 * another workspace, deleted or never written, is not found.
 */
export class Copying extends Domain.Decision(CopyPost, {
  reads: { source: Post, copy: Post },
  keyOf: (cmd) => ({ source: cmd.fromPostId, copy: cmd.postId }),
  decide: Effect.fn(function* ({ source, copy }, cmd) {
    const s = source.state;
    if (s._tag !== "Created" || s.workspaceId !== cmd.workspaceId)
      return yield* PostNotFound.make({ postId: cmd.fromPostId });
    yield* memberWith(readPosts, s.workspaceId);
    const actor = yield* memberWith(createPosts, s.workspaceId);
    if (copy.state._tag !== "Absent") return yield* PostExists.make({ postId: cmd.postId });

    // A post always keeps one social account at least: its last is never dropped (`LastTargetLeft`).
    const targets = copiedTargets(s, cmd.postId);
    return [
      copy.record(
        PostCreated.make({
          workspaceId: s.workspaceId,
          authorId: actor.userId,
          content: s.content,
          targets,
          ...viaOf(actor.via),
          ...(s.shortenLinks === true ? { shortenLinks: true } : {}),
        }),
      ),
    ];
  }),
  reply: ({ copy }) => standingOf(copy),
}) {}
