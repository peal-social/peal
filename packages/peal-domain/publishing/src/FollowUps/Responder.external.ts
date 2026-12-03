import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Live, Unknown } from "../Post/Target.ts";
import { BadRequest } from "../Send/BadRequest.rejection.ts";
import { MediaRejected } from "../Send/MediaRejected.rejection.ts";
import { PlatformUnavailable } from "../Send/PlatformUnavailable.rejection.ts";
import { RateLimited } from "../Send/RateLimited.rejection.ts";
import { TokenExpired } from "../Send/TokenExpired.rejection.ts";
import { FollowUpId } from "./FollowUp.id.ts";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { Kind } from "./Terms.ts";

/**
 * One follow-up's call. Ids only: the gate reads the comment from the
 * `RuleOutgoing` view by the rule's id, so no text travels in a saga's
 * payload or this call. Whatever the adapter sends is derived from
 * `idempotencyKey` and `startedAt`, which every run of the call shares.
 */
const CallArgs = {
  socialAccountId: SocialAccountId,
  followUpId: FollowUpId,
  ruleId: FollowUpRuleId,
  kind: Kind,
  postId: PostId,
  targetId: PostTargetId,
  // The post on the platform the comment answers, or the repost repeats.
  platformPostId: Schema.String,
  idempotencyKey: Schema.String,
  startedAt: Schema.DateTimeUtc,
};

/**
 * The platforms, through the social accounts model's gate, as a
 * follow-up reaches them: the social account's own reply under its post (as a
 * thread's next part), or its repost (Bluesky's repost record, Mastodon's
 * reblog). The server implements it with that model's Api.
 *
 * - `send` makes the call: live (with the platform's id for the comment or
 *   the repost), may be live (`Unknown`), or refused, nothing having gone.
 * - `resume` is asked for a call a run began and never saw end. It never
 *   sends blindly: it looks the comment or repost up where the platform
 *   allows (a key chosen before the call, the social account's recent posts),
 *   sends again only where the platform keeps the key, and answers
 *   `Unknown` otherwise.
 */
export class Responder extends Domain.ExternalSystem(
  "Responder",
  {
    send: {
      args: CallArgs,
      success: Schema.Union([Live, Unknown]),
      error: [PlatformUnavailable, RateLimited, TokenExpired, MediaRejected, BadRequest],
    },
    resume: {
      args: CallArgs,
      success: Schema.Union([Live, Unknown]),
      error: [PlatformUnavailable, RateLimited, TokenExpired, MediaRejected, BadRequest],
    },
  },
  {
    description:
      "The platforms, through the connected social accounts' gate: a follow-up's comment or repost, or what became of one.",
  },
) {}
