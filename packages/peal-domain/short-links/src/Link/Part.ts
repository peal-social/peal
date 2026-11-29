import * as Schema from "effect/Schema";

/** The part of a post a link is in: 0 for the post, then its thread's. */
export const Part = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
