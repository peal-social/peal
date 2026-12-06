import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { Freed } from "./Freed.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";

/**
 * The post is a draft again, under a new revision: its deadline does
 * nothing, and an approval it waited for is no longer asked.
 */
export class PostUnscheduled extends Domain.Event("PostUnscheduled", {
  revision: Schema.Int,
  freed: Freed,
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
}) {}

/** Take a post that waits for its time, or for an approval, back to draft. */
export class UnschedulePost extends Domain.Command(
  "UnschedulePost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId },
    events: [PostUnscheduled],
    rejects: [MissingPermission, PostNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Takes a post that waits for its time, or for an approval, back to draft: nothing sends it. A draft stays a draft. Needs post:schedule, or post:create for a post that waits for an approval.",
  },
) {}
