import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { TargetNotFound } from "./RetryTarget.command.ts";
import { Standing } from "./Standing.ts";
import { TargetSettled } from "./TargetSettled.event.ts";

/**
 * Say what a member found on the platform for an unconfirmed target. Found,
 * it went live when the call was made: published when that was its last
 * part, else failed as `partsNotSent` (a part found by hand gives no id to
 * reply to). Not found, it failed as `notPublished`, and can be retried.
 */
export class ConfirmTarget extends Domain.Command(
  "ConfirmTarget",
  {
    middleware: [Session, Audited],
    input: {
      postId: PostId,
      targetId: PostTargetId,
      found: Schema.Boolean,
      // What the member read on the platform, when found; null when not given.
      platformPostId: Schema.NullOr(Schema.String),
      permalink: Schema.NullOr(Schema.String),
    },
    events: [TargetSettled, PostFinished],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Records what a member found on the platform for an unconfirmed target: live, or not there. The post's result is revised. Needs post:schedule.",
  },
) {}
