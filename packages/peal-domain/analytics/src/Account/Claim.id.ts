import * as Schema from "effect/Schema";

/**
 * The accounts model's claim of a platform account in a workspace: the
 * SHA-256 (hex) the server makes of the workspace, the platform and the
 * account's own id there. It comes with each account the accounts model
 * announces, so analytics knows the same platform account when it is
 * connected again under a new id. Never looked inside.
 */
export const ClaimKey = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(Schema.brand("ClaimKey"));
export type ClaimKey = typeof ClaimKey.Type;
