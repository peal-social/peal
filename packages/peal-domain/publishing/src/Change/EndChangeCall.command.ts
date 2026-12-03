import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { ChangeAfter, ChangeId, ChangeOutcome } from "./Change.ts";

/** A call of a change ended, and how; `after` is what the change does next. */
export class ChangeCallEnded extends Domain.Event("ChangeCallEnded", {
  targetId: PostTargetId,
  changeId: ChangeId,
  part: Schema.Int,
  attempt: Schema.Int,
  outcome: ChangeOutcome,
  after: ChangeAfter,
}) {}

/**
 * The post is off the social account's platform, every part of it. It stays
 * published in Peal, removed there: what it counted stays counted.
 * `alreadyGone` when the platform had none of it, someone deleted it there
 * before.
 */
export class TargetRemoved extends Domain.Event("TargetRemoved", {
  targetId: PostTargetId,
  changeId: ChangeId,
  alreadyGone: Schema.Boolean,
}) {}

/** The platform shows the edit: `text` is now the part's own text on the social account. */
export class TargetEdited extends Domain.Event("TargetEdited", {
  targetId: PostTargetId,
  changeId: ChangeId,
  part: Schema.Int,
  text: Schema.String,
}) {}

/** The published post is pinned on the social account's platform. */
export class TargetPinned extends Domain.Event("TargetPinned", {
  targetId: PostTargetId,
  changeId: ChangeId,
}) {}

/** The published post was unpinned on the social account's platform. */
export class TargetUnpinned extends Domain.Event("TargetUnpinned", {
  targetId: PostTargetId,
  changeId: ChangeId,
}) {}

/** Comments were enabled or disabled on the published post on the social account's platform. */
export class TargetCommentsUpdated extends Domain.Event("TargetCommentsUpdated", {
  targetId: PostTargetId,
  changeId: ChangeId,
  enabled: Schema.Boolean,
}) {}

/** Live metadata was updated on the published post on the social account's platform. */
export class TargetMetadataUpdated extends Domain.Event("TargetMetadataUpdated", {
  targetId: PostTargetId,
  changeId: ChangeId,
}) {}

/** The change gave up, with a code of Peal's or the platform's; the parts left stay for the next change. */
export class ChangeFailed extends Domain.Event("ChangeFailed", {
  targetId: PostTargetId,
  changeId: ChangeId,
  code: Schema.String,
}) {}

/**
 * Record how a call of a change ended. Sent by the `ChangeTarget` saga; it
 * reports a fact, so it is never refused, and a call already ended records
 * nothing.
 */
export class EndChangeCall extends Domain.Command(
  "EndChangeCall",
  {
    input: {
      postId: PostId,
      targetId: PostTargetId,
      changeId: ChangeId,
      part: Schema.Int,
      attempt: Schema.Int,
      outcome: ChangeOutcome,
    },
    events: [
      ChangeCallEnded,
      TargetRemoved,
      TargetEdited,
      TargetPinned,
      TargetUnpinned,
      TargetCommentsUpdated,
      TargetMetadataUpdated,
      ChangeFailed,
    ],
    reply: { after: ChangeAfter },
  },
  { description: "Records how a call changing a live part ended, and what the change does next." },
) {}
