import * as Schema from "effect/Schema";

/**
 * What makes an account one of a kind in a workspace: the workspace, the
 * platform and the account's own id there, as one opaque value. The server
 * makes it, as the SHA-256 (hex) of the three joined by newlines, so the
 * stream it names holds no platform id; the model never looks inside it.
 * Other models get it with each account, to know the same platform account
 * when it is connected again under a new id.
 */
export const ClaimKey = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("ClaimKey"),
);
export type ClaimKey = typeof ClaimKey.Type;
