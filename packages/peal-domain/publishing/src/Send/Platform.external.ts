import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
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
  accountId: ChannelId,
  postId: PostId,
  targetId: PostTargetId,
  // The part to send: 0 for the post itself.
  part: Schema.Int,
  idempotencyKey: Schema.String,
  startedAt: Schema.DateTimeUtc,
};

const Refusals = [PlatformUnavailable, RateLimited, TokenExpired, MediaRejected, BadRequest];

/**
 * The platforms, reached through the connected-accounts model's gate, one
 * call at a time per account. The server implements it with that model's
 * Api; the platform adapters live behind the gate.
 *
 * - `publish` makes the call: the post goes live (`Live`, with the
 *   platform's id and address), may have gone live (`Unknown`), or is
 *   refused, nothing having gone live.
 * - `resume` is asked for a call a run began and never saw end. It must
 *   never send blindly: it looks the post up where the platform allows
 *   (by a key chosen before the call, or a search that answers found or
 *   unknown, never absent), sends again only where the platform keeps the
 *   idempotency key, and answers `Unknown` otherwise.
 */
export class Platform extends Domain.ExternalSystem(
  "Platform",
  {
    publish: { args: CallArgs, success: Schema.Union([Live, Unknown]), error: Refusals },
    resume: { args: CallArgs, success: Schema.Union([Live, Unknown]), error: Refusals },
  },
  { description: "The social platforms, through the connected accounts' gate: publish one part, or find out what became of a call." },
) {}
