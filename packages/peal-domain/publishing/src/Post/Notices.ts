import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { FailureReason } from "./Target.ts";

/** A post that did not go out on a social account: what its author and the members who may act are told. */
export interface FailedRound {
  /** Made from the round (`publishing:settled:<targetId>:<round>`): told twice, the notice is told once. */
  readonly noticeId: string;
  readonly workspaceId: WorkspaceId;
  readonly authorId: UserId | null;
  readonly postId: PostId;
  readonly socialAccountId: SocialAccountId;
  readonly reason: FailureReason;
}

/**
 * The notifications model, as publishing tells the workspace that a post
 * did not go out. The server sends its `IssueNotice` with the notice id as
 * the command id. It answers nothing the model decides on: a port.
 */
export class Notices extends Context.Service<
  Notices,
  { readonly failed: (round: FailedRound) => Effect.Effect<void> }
>()("Peal/Publishing/Notices") {}
