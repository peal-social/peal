import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";

/**
 * A change the agent may only ask for: what others would see, so it waits
 * for the person. Reads and drafts are not here: a session reads a
 * workspace's posts and writes its drafts itself, through what its prose
 * mentions. Each change names a command of the publishing model, which the
 * server's `Changes` port sends, as the person who approved it, once.
 * Persisted names: add, never rename.
 *
 * - `SchedulePost`: give a draft its time, or move a post's time.
 * - `UnschedulePost`: take a post's time back; it becomes a draft.
 */
export const Change = Schema.Union([
  Schema.TaggedStruct("SchedulePost", { postId: PostId, at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("UnschedulePost", { postId: PostId }),
]);
export type Change = typeof Change.Type;

/**
 * How an approved change ended: made, not made because what it acts on no
 * longer reads as the person saw it (`Changed`), or refused by the model it
 * reached, with that model's reason.
 */
export const Outcome = Schema.Union([
  Schema.TaggedStruct("Applied", {}),
  Schema.TaggedStruct("Changed", {}),
  Schema.TaggedStruct("Refused", { reason: Schema.String }),
]);
export type Outcome = typeof Outcome.Type;

/** Where an approval stands. Persisted names. */
export const Status = Schema.Literals([
  "requested",
  "asked",
  "approved",
  "settled",
  "rejected",
  "expired",
  "withdrawn",
]);
export type Status = typeof Status.Type;

/**
 * One approval as its conversation keeps it: the change, what the person is
 * shown of it and its digest (once shown), until when it may be approved,
 * how it ended, and, once approved and confirmed, the version of what it
 * acts on that still read as shown, just before it was made.
 */
export const Approval = Schema.Struct({
  change: Change,
  status: Status,
  summary: Schema.NullOr(Schema.String),
  digest: Schema.NullOr(Schema.String),
  until: Schema.NullOr(Schema.DateTimeUtc),
  outcome: Schema.NullOr(Outcome),
  confirmed: Schema.optionalKey(Schema.Int),
});
export type Approval = typeof Approval.Type;

/** An approval that still waits: asked for, shown or not yet. A new message expires these. */
export const pending = (approval: Approval): boolean =>
  approval.status === "requested" || approval.status === "asked";
