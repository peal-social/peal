import * as Schema from "effect/Schema";

/** A post target's id (one post on one social account), as the context that owns it makes it. Branded: the models never look inside it. */
export const PostTargetId = Schema.String.pipe(Schema.brand("PostTargetId"));
export type PostTargetId = typeof PostTargetId.Type;
