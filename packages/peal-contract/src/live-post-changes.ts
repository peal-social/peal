import { Schema } from "effect";

import { InstantSchema } from "./instant.ts";
import { maxPostTextLength } from "./post-text.ts";

export const LivePostRefusalSchema = Schema.Literals([
  "notPublished",
  "alreadyRemoved",
  "noPlatformId",
  "notSupported",
  "changeInProgress",
  "channelUnavailable",
  "boostRunning",
  "approvalRequired",
  "deletionWindowPassed",
]).annotate({
  description:
    "Why a post cannot be changed on a channel now. `notPublished`: it is not live there (still sending, failed, waiting to be checked, cancelled). `alreadyRemoved`: Peal deleted it from the platform already. `noPlatformId`: Peal has no id for it or one of its parts, as for a post a member confirmed by hand, or an edit names a part that is not live there. `notSupported`: the platform has no call for it, or Peal lacks the permission (the platform's capabilities say which, `livePost`). `changeInProgress`: another change of the post on that channel is pending. `channelUnavailable`: the channel is disconnected, turned off, or must be reconnected. `boostRunning`: a boost that is not over shows the post; stop it first. `approvalRequired`: your posts need an approval, and an edit would put text nobody approved out at once; an approver makes it. `deletionWindowPassed`: the platform deletes a post only for a time after it went out (Telegram: 48 hours), and that time has passed; delete it in the platform's app.",
  identifier: "LivePostRefusal",
});

export type LivePostRefusal = typeof LivePostRefusalSchema.Type;

export const LivePostChangeKindSchema = Schema.Literals([
  "unpublish",
  "edit",
]).annotate({
  description:
    "What a change of a live post does. `unpublish`: deletes it from the platform. `edit`: replaces the text of one of its parts. More kinds may be added.",
  identifier: "LivePostChangeKind",
});

export type LivePostChangeKind = typeof LivePostChangeKindSchema.Type;

export const LivePostChangeStatusSchema = Schema.Literals([
  "pending",
  "done",
  "failed",
]).annotate({
  description:
    "Where a change of a live post stands. `pending`: Peal is deleting or editing the parts left. `done`: none is left. `failed`: Peal gave up, and `code` says why; asking again takes it up.",
  identifier: "LivePostChangeStatus",
});

export type LivePostChangeStatus = typeof LivePostChangeStatusSchema.Type;

const UuidSchema = Schema.String.annotate({ format: "uuid" });

export const LivePostChangeSchema = Schema.Struct({
  alreadyGone: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True when the platform no longer had a part, as when it was deleted there before. Left out until a part was found so.",
  }),
  code: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Why it failed: `unavailable`, `rateLimited`, `channelUnavailable`, or the platform's own code, such as `postGone` when the platform no longer has the post. Null unless its status is `failed`.",
  }),
  finishedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When it ended, done or failed, in UTC (ISO 8601). Null while it is pending.",
  }),
  id: UuidSchema.annotateKey({ description: "The change's id." }),
  kind: LivePostChangeKindSchema.annotateKey({
    description: "What the change does.",
  }),
  partsLeft: Schema.Int.annotateKey({
    description:
      "How many parts are still to delete, or to edit: 0 once done. An edit has 1 until it is done.",
  }),
  postId: UuidSchema.annotateKey({ description: "The post's id." }),
  requestedAt: InstantSchema.annotateKey({
    description: "When the change was asked for, in UTC (ISO 8601).",
  }),
  status: LivePostChangeStatusSchema.annotateKey({
    description: "Where the change stands.",
  }),
  targetId: UuidSchema.annotateKey({
    description: "The id of the post's target on the channel it changes.",
  }),
}).annotate({
  description:
    "A change asked of a post that is live on one channel: `unpublish` deletes every part of it from the platform, the last part of a thread first; `edit` replaces the text of one part. It never holds an edit's text.",
  identifier: "LivePostChange",
});

export type LivePostChange = typeof LivePostChangeSchema.Type;

export const LivePostRefusedTargetSchema = Schema.Struct({
  reason: LivePostRefusalSchema.annotateKey({
    description: "Why it could not be unpublished there.",
  }),
  targetId: UuidSchema.annotateKey({
    description: "The id of the post's target on that channel.",
  }),
}).annotate({
  description: "A channel of the post that could not be unpublished, and why.",
  identifier: "LivePostRefusedTarget",
});

export type LivePostRefusedTarget = typeof LivePostRefusedTargetSchema.Type;

export const PostUnpublishSchema = Schema.Struct({
  changes: Schema.Array(LivePostChangeSchema).annotateKey({
    description: "The change made on each channel where it can be unpublished.",
  }),
  refused: Schema.Array(LivePostRefusedTargetSchema).annotateKey({
    description: "The channels where it cannot be, each with why.",
  }),
}).annotate({
  description:
    "What asking to unpublish a whole post made: a change on each channel where it can be, and why not on the others.",
  identifier: "PostUnpublish",
});

export type PostUnpublish = typeof PostUnpublishSchema.Type;

export const LivePostEditSchema = Schema.Struct({
  part: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  ).annotateKey({
    description:
      "The place of the part to edit, from 0 (the post itself). Left out, 0.",
  }),
  text: Schema.String.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(maxPostTextLength)
  ).annotateKey({
    description: `The part's new text on that channel, never empty, ${String(maxPostTextLength)} characters at most. It is checked as the channel's text is when a post is scheduled.`,
  }),
}).annotate({
  description:
    "An edit of a live post on one channel: the new text of one of its parts. Only the text changes.",
  identifier: "LivePostEdit",
});

export type LivePostEdit = typeof LivePostEditSchema.Type;

export const LivePostChangesSchema = Schema.Struct({
  items: Schema.Array(LivePostChangeSchema).annotateKey({
    description: "The changes, newest first.",
  }),
}).annotate({
  description: "The changes asked of a post once it was live, newest first.",
  identifier: "LivePostChanges",
});

export type LivePostChanges = typeof LivePostChangesSchema.Type;
