import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Generation } from "./Generation.ts";
import { TokenLifetime } from "./TokenLifetime.ts";

/**
 * The platform renewed the account's token without a member, and the
 * `Tokens` store saved the new set as `generation`: how long it lasts and
 * what it allows now. The account's standing does not change.
 */
export class TokenRenewed extends Domain.Event("TokenRenewed", {
  generation: Generation,
  lifetime: TokenLifetime,
  scopes: Schema.Array(Schema.String),
}) {}

/**
 * Record a renewal the `Tokens` store already saved: `Renewal` sends it
 * after a deadline, and the account's gate after a call renewed the token
 * it needed. Never refused; a set no newer than the one in force (a second
 * report, a renewal that lost the race with a sign-in) records nothing.
 */
export class RecordRenewal extends Domain.Command(
  "RecordRenewal",
  {
    input: {
      accountId: SocialAccountId,
      generation: Generation,
      lifetime: TokenLifetime,
      scopes: Schema.Array(Schema.String),
    },
    events: [TokenRenewed],
  },
  { description: "Records that an account's token was renewed and saved as a newer set." },
) {}
