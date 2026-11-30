import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A post that went live on one social account, ids and instants only. */
export interface WentLive {
  readonly workspaceId: WorkspaceId;
  readonly socialAccountId: SocialAccountId;
  readonly postId: PostId;
  readonly targetId: PostTargetId;
  readonly platformPostId: string;
  readonly permalink: string | null;
  readonly publishedAt: DateTime.Utc;
  /** A story disappears: neither commented on for long nor counted. */
  readonly story: boolean;
}

/**
 * The models that watch a post once it is live: the inbox follows its
 * comments (`follow`), analytics counts its metrics (`track`). The server
 * sends each model's command keyed by the target, so a second telling acts
 * once. It answers nothing the model decides on: a port.
 */
export class Watching extends Context.Service<
  Watching,
  {
    readonly follow: (live: WentLive) => Effect.Effect<void>;
    readonly track: (live: WentLive) => Effect.Effect<void>;
  }
>()("Peal/Publishing/Watching") {}
