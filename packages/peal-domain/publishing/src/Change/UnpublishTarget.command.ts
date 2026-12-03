import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { TargetNotFound } from "../Post/RetryTarget.command.ts";
import { Standing } from "../Post/Standing.ts";
import { ChangeId, ChangeKind, ChangeRefusal, LiveMetadata, PartToChange } from "./Change.ts";

/** The target cannot be changed now: `reason` says why. */
export class NotChangeable extends Domain.Rejection(
  "NotChangeable",
  { reason: ChangeRefusal },
  {
    httpApiStatus: 409,
    description: "The post cannot be changed on this social account now: the reason says why.",
  },
) {}

/**
 * A member asked to change a target that is live: delete it from its
 * platform (`unpublish`, every part, the last first) or replace the text of
 * one part (`edit`, which holds the text). Recorded before any call: the
 * `Changes` policy starts its run.
 */
export class ChangeRequested extends Domain.Event("ChangeRequested", {
  targetId: PostTargetId,
  changeId: ChangeId,
  kind: ChangeKind,
  part: Schema.NullOr(Schema.Int),
  text: Schema.NullOr(Schema.String),
  commentsEnabled: Schema.optionalKey(Schema.Boolean),
  metadata: Schema.optionalKey(LiveMetadata),
  parts: Schema.Array(PartToChange),
  requestedBy: Schema.NullOr(UserId),
}) {}

/**
 * Delete a post from one platform, every part of it, the last first, so a
 * run that stops midway leaves a thread that reads from its start. The
 * post stays published in Peal, removed there.
 */
export class UnpublishTarget extends Domain.Command(
  "UnpublishTarget",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, targetId: PostTargetId },
    events: [ChangeRequested],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, NotChangeable],
    reply: Standing,
  },
  {
    description:
      "Deletes a published post from one social account's platform, every part of it, the last first. Refused while a boost shows the post or another change of it is under way. A failed removal may be asked again: it takes up the parts left. Needs post:publish.",
  },
) {}
