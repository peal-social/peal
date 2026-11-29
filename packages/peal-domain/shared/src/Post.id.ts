import * as Schema from "effect/Schema";

/** A post's id, as the context that owns it issues it. Branded: the models never look inside it. */
export const PostId = Schema.String.pipe(Schema.brand("PostId"));
export type PostId = typeof PostId.Type;
