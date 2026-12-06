import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { Freed } from "../Post/Freed.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { Standing } from "../Post/Standing.ts";
import { ApprovalChanged } from "./ApprovalChanged.rejection.ts";
import { RequestId } from "./Request.id.ts";

/**
 * A member rejected the post for the request named: it goes back to draft
 * for changes, under a new revision, and gives back its slot and its month.
 */
export class PostRejected extends Domain.Event("PostRejected", {
  requestId: RequestId,
  by: UserId,
  revision: Schema.Int,
  freed: Freed,
  released: MediaAssetId.pipe(Schema.Array, Schema.optionalKey),
  // What the reviewer asks to change, as they wrote it: plain text.
  comment: Schema.optionalKey(Schema.String),
}) {}

/** The longest comment a rejection keeps. */
export const maxRejectionComment = 5000;

/** Send a post that waits back to draft for changes, as the reviewer was shown it. */
export class RejectPost extends Domain.Command(
  "RejectPost",
  {
    middleware: [Session, Audited],
    input: {
      postId: PostId,
      requestId: RequestId,
      subjectHash: Schema.String,
      // What to change, for whoever asked: kept with the decision, in the post's approval history.
      comment: Schema.optionalKey(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxRejectionComment)),
      ),
    },
    events: [PostRejected],
    rejects: [MissingPermission, PostNotFound, ApprovalChanged],
    reply: Standing,
  },
  {
    description:
      "Sends a post that waits for an approval back to draft for changes, naming the request and the subject the reviewer was shown, with what to change. Needs post:approve.",
  },
) {}
