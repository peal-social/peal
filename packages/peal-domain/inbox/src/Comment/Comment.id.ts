import * as Schema from "effect/Schema";

/**
 * A comment's id in Peal, as the collector made it when it first read the
 * comment: the same comment read again keeps it. Never the platform's id,
 * which only the comments' store keeps.
 */
export const CommentId = Schema.String.pipe(Schema.brand("CommentId"));
export type CommentId = typeof CommentId.Type;
