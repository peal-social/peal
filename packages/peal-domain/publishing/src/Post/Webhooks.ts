import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Settlement } from "./Target.ts";

/** One target's round, settled: what the workspace's endpoints are told. Ids, instants and codes only. */
export interface SettledRound {
  /** The settled event's `<stream>:<seq>`: told twice, it is published once. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly postId: PostId;
  readonly targetId: PostTargetId;
  readonly socialAccountId: SocialAccountId;
  readonly round: number;
  readonly parts: { readonly count: number; readonly live: number };
  readonly settlement: Settlement;
}

/**
 * The webhooks model, as publishing tells it what became of a post
 * (`post.published`, `post.failed`, `post.unconfirmed`, `post.cancelled`
 * for the workspace's endpoints). The server sends the webhooks model's
 * `PublishEvent` under an id derived from `eventId`, so a second telling
 * publishes nothing. It answers nothing the model decides on: a port, not
 * an external system a story asserts.
 */
export class Webhooks extends Context.Service<
  Webhooks,
  { readonly settled: (round: SettledRound) => Effect.Effect<void> }
>()("Peal/Publishing/Webhooks") {}
