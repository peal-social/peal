import * as Schema from "effect/Schema";
import { sha256 } from "../Post/Sha256.ts";

/**
 * A review link, by the SHA-256 of its token, in lowercase hex. The token
 * (256 random bits the server makes and hands out once, in the address's
 * fragment) never enters the model: a visitor's request names the link by
 * the digest of the token it presents, which only a holder can know.
 */
export const LinkId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("LinkId"),
);
export type LinkId = typeof LinkId.Type;

/** The link a token opens. */
export const linkIdOf = (token: string): LinkId => LinkId.make(sha256(token));
