import * as Schema from "effect/Schema";

/** A selection of a workspace's accounts kept under a name. */
export const AccountSetId = Schema.String.pipe(Schema.brand("AccountSetId"));
export type AccountSetId = typeof AccountSetId.Type;
