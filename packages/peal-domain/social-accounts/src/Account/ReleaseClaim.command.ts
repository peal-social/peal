import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ClaimKey } from "./Claim.id.ts";

/** The platform account is free in its workspace again: the next sign-in that reaches it adds a new account. */
export class ClaimReleased extends Domain.Event("ClaimReleased", { accountId: SocialAccountId }) {}

/**
 * Let a platform account go once the account that held it was refused or
 * disconnected. `Departure` sends it. Never refused: a claim another
 * account holds by now stays as it is.
 */
export class ReleaseClaim extends Domain.Command(
  "ReleaseClaim",
  {
    input: { claim: ClaimKey, accountId: SocialAccountId },
    events: [ClaimReleased],
  },
  {
    description: "Frees a platform account in its workspace once the account that held it is gone.",
  },
) {}
