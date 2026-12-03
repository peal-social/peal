import * as Schema from "effect/Schema";

/**
 * An address as invitations compare and find it: a keyed digest the server
 * computes from the address in lower case with its own secret, never the
 * address itself, and the same for each spelling of one address. A newer
 * invitation replaces a pending one to the same digest, an acceptance
 * must come from it, and what waits for a person is found by it.
 */
export const AddressDigest = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("AddressDigest"),
);
export type AddressDigest = typeof AddressDigest.Type;
