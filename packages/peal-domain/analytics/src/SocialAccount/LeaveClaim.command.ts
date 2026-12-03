import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ClaimKey } from "./Claim.id.ts";

/**
 * The social account that held the claim left: the same platform social account,
 * connected to the workspace again within the week, takes its metrics back,
 * unless `returnable` is false (a data deletion, an erasure, a move).
 */
export class ClaimLeft extends Domain.Event("ClaimLeft", {
  socialAccountId: SocialAccountId,
  returnable: Schema.Boolean,
}) {}

/** Let go of a claim its social account no longer holds. `Departure` sends it. A claim another social account holds records nothing. */
export class LeaveClaim extends Domain.Command(
  "LeaveClaim",
  {
    input: { claim: ClaimKey, socialAccountId: SocialAccountId, returnable: Schema.Boolean },
    events: [ClaimLeft],
  },
  { description: "Lets go of the claim of a social account that left." },
) {}
