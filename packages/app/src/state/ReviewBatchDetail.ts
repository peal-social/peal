import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";

/** One reviewer's answer about one post, as the server gives it. */
export const ReviewAnswer = Schema.Struct({
  comment: Schema.NullOr(Schema.String),
  decidedAt: Schema.String,
  decision: Schema.Literals(["approved", "changesRequested"]),
  reviewerName: Schema.String,
  revision: Schema.optional(Schema.NullOr(Schema.Finite)),
});

/** What a review link holds beyond the list: every answer in full, by post, and the link itself. */
export const ReviewBatchDetail = UiSchema.TaggedEnum({
  Failed: {},
  Loaded: {
    decisions: Schema.Record(Schema.String, ReviewAnswer),
    /** `null` when the link is closed, or when this person can't share it. */
    reviewUrl: Schema.NullOr(Schema.String),
  },
  Loading: {},
});
export type ReviewBatchDetail = typeof ReviewBatchDetail.Type;
