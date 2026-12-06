import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";

/** A call to a platform is under way for the post: whether it went out is not known yet. */
export class CallInFlight extends Domain.Rejection(
  "CallInFlight",
  {},
  {
    httpApiStatus: 409,
    description: "A call to a platform is under way for this post. Try again in a moment.",
  },
) {}

/**
 * The post is deleted from Peal; whatever went live stays on the platforms.
 * A deadline or a step of its sending that comes later finds it gone and
 * does nothing.
 */
export class PostDeleted extends Domain.Event("PostDeleted", {
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
}) {}

/** Delete a post from Peal. */
export class DeletePost extends Domain.Command(
  "DeletePost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId },
    events: [PostDeleted],
    rejects: [MissingPermission, PostNotFound, InvalidTransition, CallInFlight],
    reply: Standing,
  },
  {
    description:
      "Deletes a post from Peal only: what is live stays on the platforms. A post waiting for its time or an approval is cancelled first; a publishing one is refused only while a call to a platform is under way, and its sending stops at its next step. Needs post:delete, or post:update for a draft's author.",
  },
) {}
