import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * What a short link's redirect needs from the other contexts, kept as
 * today: whether the part of the post that holds it is live on its platform
 * (publishing), and whether its workspace is in good standing.
 */
export class LinkStanding extends Context.Service<
  LinkStanding,
  {
    readonly isLive: (targetId: PostTargetId, part: number) => Effect.Effect<boolean>;
    readonly isWorkspaceActive: (workspaceId: WorkspaceId) => Effect.Effect<boolean>;
  }
>()("ShortLinks/LinkStanding") {}
