import * as Schema from "effect/Schema";

/**
 * A connect link, as its holder's token names it: the SHA-256 (hex) of the
 * token in the link's address. The token goes once to the member who made
 * the link and is never kept; anyone who holds it can only connect
 * accounts through it, and the digest alone opens nothing.
 */
export const ConnectLinkId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("ConnectLinkId"),
);
export type ConnectLinkId = typeof ConnectLinkId.Type;
