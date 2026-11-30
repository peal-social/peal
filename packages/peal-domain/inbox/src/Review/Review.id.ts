import * as Schema from "effect/Schema";

/**
 * A review of a business location, by Peal's id, as the collector made it
 * when it first read the review. Never the platform's id, which only the
 * reviews' store keeps.
 */
export const ReviewId = Schema.String.pipe(Schema.brand("ReviewId"));
export type ReviewId = typeof ReviewId.Type;
