import * as Schema from "effect/Schema";

/** A user's id, as the context that owns it issues it. Branded: the models never look inside it. */
export const UserId = Schema.String.pipe(Schema.brand("UserId"));
export type UserId = typeof UserId.Type;
