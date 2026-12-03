import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { filesNamedBy } from "../Rules/OptionProblems.ts";
import { TargetOptionsSchema } from "../Rules/TargetOptions.ts";
import type { Violation } from "../Rules/Violation.ts";

/**
 * The options new posts take on one account: its platform's own, kept as
 * given. Whether they are its platform's, and complete, is checked when a
 * post that took them gets its time.
 */
export const SocialAccountOptions = Schema.Struct({
  socialAccountId: SocialAccountId,
  options: TargetOptionsSchema,
});
export type SocialAccountOptions = typeof SocialAccountOptions.Type;

/**
 * What options saved to start posts from may not hold (a social account set's,
 * a social account's defaults): a file of the library, which a post started from
 * them would depend on, and which may be deleted meanwhile. Each such
 * option is invalid there, as the old server's `checkSavedOptions` said.
 */
export const savedOptionViolations = (
  saved: ReadonlyArray<SocialAccountOptions>,
): ReadonlyArray<Violation> =>
  saved.flatMap(({ socialAccountId, options }) =>
    filesNamedBy(options).map((named) => ({
      _tag: "optionInvalid" as const,
      socialAccountId,
      platform: options.platform,
      field: named.field,
    })),
  );
