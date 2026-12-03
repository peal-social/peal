import * as Schema from "effect/Schema";

/**
 * Accounts a sign-in reached, waiting for a pick, as the member's browser
 * names them: the SHA-256 (hex) of the selection the server drew. The
 * accounts' token sets wait in the `Tokens` store under it.
 */
export const ChoiceId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("ChoiceId"),
);
export type ChoiceId = typeof ChoiceId.Type;
