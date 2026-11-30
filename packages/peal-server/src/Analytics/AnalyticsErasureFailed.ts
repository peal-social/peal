import * as Schema from "effect/Schema";

/** PostHog did not confirm the deletion of an erasure's persons: try it again later. */
export class AnalyticsErasureFailed extends Schema.TaggedError<AnalyticsErasureFailed>()("AnalyticsErasureFailed", {
  cause: Schema.Defect(),
}) {}
