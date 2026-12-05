import * as Schema from "effect/Schema";

/**
 * One mention or tag of a connected social account (`<socialAccountId>/<platformMentionId>`).
 */
export const MentionId = Schema.String.pipe(Schema.brand("MentionId"));
export type MentionId = typeof MentionId.Type;
