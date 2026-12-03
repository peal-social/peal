import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Live, Unknown } from "../Post/Target.ts";
import { BadRequest } from "./BadRequest.rejection.ts";
import { MediaRejected } from "./MediaRejected.rejection.ts";
import { PlatformUnavailable } from "./PlatformUnavailable.rejection.ts";
import { RateLimited } from "./RateLimited.rejection.ts";
import { TokenExpired } from "./TokenExpired.rejection.ts";

/**
 * One call: one attempt at one part of a target. Ids only: the gate reads
 * what to send from the `Outgoing` view, so no post's text travels in a
 * saga's payload or this call. Whatever the adapter sends is derived from
 * `idempotencyKey` and `startedAt`, which every run of the call shares.
 */
const CallArgs = {
  socialAccountId: SocialAccountId,
  postId: PostId,
  targetId: PostTargetId,
  // The round and the attempt the call belongs to, for `DispatchCall`.
  round: Schema.Int,
  attempt: Schema.Int,
  // The part to send: 0 for the post itself.
  part: Schema.Int,
  idempotencyKey: Schema.String,
  startedAt: Schema.DateTimeUtc,
};

const Refusals = [PlatformUnavailable, RateLimited, TokenExpired, MediaRejected, BadRequest];

/**
 * One call of a change to a live post: one attempt at one part. Ids only:
 * an edit's text is read from the `Outgoing` view (the target's pending
 * change). `resumed` is true for a call a run began and never saw end,
 * made again: deleting and editing are safe to repeat, but a post found
 * gone then may be the one the first call deleted, so it is not
 * `alreadyGone`.
 */
const ChangeArgs = {
  socialAccountId: SocialAccountId,
  postId: PostId,
  targetId: PostTargetId,
  changeId: Schema.String,
  part: Schema.Int,
  platformPostId: Schema.String,
  attempt: Schema.Int,
  resumed: Schema.Boolean,
};

/**
 * The platforms, reached through the social accounts model's gate, one
 * call at a time per social account. The server implements it with that model's
 * Api; the platform adapters live behind the gate.
 *
 * - `publish` makes the call once it holds the social account's turn,
 *   having first sent `DispatchCall` and been told `go` (otherwise it
 *   sends nothing and refuses `PlatformUnavailable` `notSent`): the post goes live (`Live`, with the
 *   platform's id and address), may have gone live (`Unknown`), or is
 *   refused, nothing having gone live.
 * - `resume` is asked for a call a run began and never saw end. It must
 *   never send blindly: it looks the post up where the platform allows
 *   (by a key chosen before the call, or a search that answers found or
 *   unknown, never absent), sends again only where the platform keeps the
 *   idempotency key, and answers `Unknown` otherwise.
 * - `remove` deletes one live part from the platform; a post the platform
 *   no longer has is deleted (`alreadyGone`, unless `resumed`). A platform
 *   that deletes nothing, or an id it cannot tell is the social account's, is
 *   refused before any call (`BadRequest` with `notSupported` or
 *   `invalidPlatformId`).
 * - `edit` replaces one live part's text with the pending change's; the
 *   same text again is an edit done (`BadRequest` `editRefusedOrSame` where
 *   the platform cannot tell).
 */
export class Platform extends Domain.ExternalSystem(
  "Platform",
  {
    publish: { args: CallArgs, success: Schema.Union([Live, Unknown]), error: Refusals },
    resume: { args: CallArgs, success: Schema.Union([Live, Unknown]), error: Refusals },
    remove: {
      args: ChangeArgs,
      success: Schema.Struct({ alreadyGone: Schema.Boolean }),
      error: Refusals,
    },
    edit: { args: ChangeArgs, success: Schema.Struct({}), error: Refusals },
    pin: { args: ChangeArgs, success: Schema.Struct({}), error: Refusals },
    unpin: { args: ChangeArgs, success: Schema.Struct({}), error: Refusals },
    setCommentsEnabled: {
      args: ChangeArgs,
      success: Schema.Struct({ enabled: Schema.Boolean }),
      error: Refusals,
    },
    updateMetadata: { args: ChangeArgs, success: Schema.Struct({}), error: Refusals },
  },
  {
    description:
      "The social platforms, through the connected social accounts' gate: publish one part, or find out what became of a call.",
  },
) {}
