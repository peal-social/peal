import * as Schema from "effect/Schema";
import { ClaimKey } from "../Account/Claim.id.ts";
import { Profile } from "../Account/Profile.ts";

/**
 * One account a sign-in reached: a Page, a business's Instagram account, a
 * LinkedIn page, a YouTube channel, a Business Profile location. Its
 * `claim` tells whether the workspace has it already.
 */
export const Option = Schema.Struct({
  platformAccountId: Schema.NonEmptyString,
  claim: ClaimKey,
  ...Profile,
});
export type Option = typeof Option.Type;
