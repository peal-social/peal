import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Generation } from "./Generation.ts";
import { TokenLifetime } from "./TokenLifetime.ts";

/**
 * A sign-in gave the account a new token set, which the `Tokens` store
 * holds as `generation`: how long it lasts and what the account allowed
 * Peal to do with it, in the platform's own words. Never the token.
 */
export class TokenIssued extends Domain.Event("TokenIssued", {
  generation: Generation,
  lifetime: TokenLifetime,
  scopes: Schema.Array(Schema.String),
}) {}
