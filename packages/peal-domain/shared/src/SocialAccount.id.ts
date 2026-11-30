import * as Schema from "effect/Schema";

/** A connected social account's id, as the social accounts model makes it. Branded: the models never look inside it. */
export const SocialAccountId = Schema.String.pipe(Schema.brand("SocialAccountId"));
export type SocialAccountId = typeof SocialAccountId.Type;
