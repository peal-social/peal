import * as Schema from "effect/Schema";

/** A selection of a workspace's social accounts kept under a name. */
export const SocialAccountSetId = Schema.String.pipe(Schema.brand("SocialAccountSetId"));
export type SocialAccountSetId = typeof SocialAccountSetId.Type;
