import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { Freed } from "./Freed.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";
import { TargetSettled } from "./TargetSettled.event.ts";

/**
 * A member cancelled the post. One that had not started is cancelled whole,
 * every target with it. One that is publishing keeps what went out: each
 * target still sending lets a call in flight end, starts no other, and is
 * cancelled at its next step; any staggered target still waiting is cancelled
 * at once.
 */
export class PostCancelled extends Domain.Event("PostCancelled", {
  freed: Freed,
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
}) {}

/** Cancel a post that has not gone out, or what of it has not gone out yet. */
export class CancelPost extends Domain.Command(
  "CancelPost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId },
    events: [PostCancelled, TargetSettled, PostFinished],
    rejects: [MissingPermission, PostNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Cancels a draft, a post waiting for its time or for an approval, or what of a publishing post has not gone out. A call already made to a platform still ends and counts. Needs post:schedule, or post:update for a draft.",
  },
) {}
