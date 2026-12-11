import * as Schema from "effect/Schema";

/** PostHog did not confirm the deletion of an erasure's persons: try it again later. */
export class ProductAnalyticsErasureFailed extends Schema.TaggedError<
  ProductAnalyticsErasureFailed,
  { readonly brand: unique symbol }
>()("ProductAnalyticsErasureFailed", {
  cause: Schema.Defect(),
}) {}
