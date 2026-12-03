import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import { firstPostRefresh, windowEnd } from "../Schedule.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { Post } from "./Post.aggregate.ts";
import { PostTracked, TrackPost } from "./TrackPost.command.ts";

/**
 * Track a post with its workspace: a post whose workspace's erasure began
 * is never tracked, which is what the old advisory lock between following
 * and erasing held. A post tracked already records nothing, so publishing's
 * events may come twice; so does one removed from its platform, even
 * before it was tracked (`Removed`), since publishing tells the removal and
 * the post going live in no order; and so does one past its 30 days, which
 * a post dropped once settled would otherwise be when told again.
 */
export class Tracking extends Domain.Decision(TrackPost, {
  reads: { post: Post, workspace: Workspace },
  keyOf: (cmd) => ({ post: cmd.targetId, workspace: cmd.workspaceId }),
  decide: ({ post, workspace }, cmd, { now }) =>
    post.state._tag !== "Absent" ||
    workspace.state._tag === "Erased" ||
    !DateTime.isLessThan(now, windowEnd(cmd.publishedAt))
      ? []
      : [
          post.record(
            PostTracked.make({
              postId: cmd.postId,
              workspaceId: cmd.workspaceId,
              socialAccountId: cmd.socialAccountId,
              platform: cmd.platform,
              platformPostId: cmd.platformPostId,
              permalink: cmd.permalink,
              publishedAt: cmd.publishedAt,
              source: cmd.source,
              next: firstPostRefresh(cmd.publishedAt, cmd.socialAccountId),
            }),
          ),
        ],
  transitions: {
    /** Nothing of an erased workspace is tracked. */
    NothingTrackedAfterErasure: ({ before, after }) =>
      before.workspace._tag !== "Erased" || after.post._tag === before.post._tag,
  },
}) {}
