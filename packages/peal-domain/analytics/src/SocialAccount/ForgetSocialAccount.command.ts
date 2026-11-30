import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** The social account that left is forgotten: it, its days and its posts go (`SocialAccountRemoval`). */
export class SocialAccountForgotten extends Domain.Event("SocialAccountForgotten", {}) {}

/**
 * The deadline of a social account that left, scheduled by `Departure` under
 * `forget:<socialAccountId>`: a week after it left, at once for a data deletion
 * or an erasure. Records nothing for a social account handed over or gone.
 */
export class ForgetSocialAccount extends Domain.Command(
  "ForgetSocialAccount",
  {
    input: { socialAccountId: SocialAccountId },
    events: [SocialAccountForgotten],
  },
  { description: "A social account that left is forgotten." },
) {}
