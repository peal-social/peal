import * as Schema from "effect/Schema";

/** A web feed a workspace follows. */
export const FeedId = Schema.String.pipe(Schema.brand("FeedId"));
export type FeedId = typeof FeedId.Type;
