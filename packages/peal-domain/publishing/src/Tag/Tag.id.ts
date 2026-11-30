import * as Schema from "effect/Schema";

/** A label a workspace puts on its posts. */
export const TagId = Schema.String.pipe(Schema.brand("TagId"));
export type TagId = typeof TagId.Type;
