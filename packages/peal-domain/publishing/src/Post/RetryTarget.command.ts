import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";

/** No target of the post has this id. */
export class TargetNotFound extends Domain.Rejection(
  "TargetNotFound",
  { targetId: PostTargetId },
  { httpApiStatus: 404, description: "The post has no target with this id." },
) {}

/**
 * A member sent a failed or unconfirmed target again, in a new round: it
 * sends now, from the part after the last that is live, and the post is
 * publishing again until it settles.
 */
export class TargetRetried extends Domain.Event("TargetRetried", {
  targetId: PostTargetId,
  round: Schema.Int,
}) {}

/**
 * Send a failed or unconfirmed target again. An unconfirmed one may be live
 * already: the member chose to send it anyway, after checking the platform.
 */
export class RetryTarget extends Domain.Command(
  "RetryTarget",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, targetId: PostTargetId },
    events: [TargetRetried],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Sends a failed or unconfirmed target again, now, from the part after the last one live. Refused for a target whose every round would stop where this one did. Needs post:schedule.",
  },
) {}
