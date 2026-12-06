import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { TargetNotFound } from "./RetryTarget.command.ts";
import { Standing } from "./Standing.ts";

/** The target is the last the post still goes to: cancel the post instead. */
export class LastTargetLeft extends Domain.Rejection(
  "LastTargetLeft",
  {},
  { httpApiStatus: 409, description: "The post would go out nowhere: cancel it instead." },
) {}

/**
 * A member took one social account off a post that waits for its time: the target
 * is cancelled, marked dropped, and never sent; what the post's parts had
 * of their own there goes with it. The post goes out on its other social accounts,
 * and its result counts the dropped one for nothing.
 */
export class TargetDropped extends Domain.Event("TargetDropped", {
  targetId: PostTargetId,
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
}) {}

/** Take one social account off a post that waits for its time or for an approval. */
export class DropTarget extends Domain.Command(
  "DropTarget",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, targetId: PostTargetId },
    events: [TargetDropped],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, InvalidTransition, LastTargetLeft],
    reply: Standing,
  },
  {
    description:
      "Takes one social account off a post that waits for its time or for an approval: it goes out on the others. The last social account left is refused: cancel the post instead. Needs post:schedule.",
  },
) {}
