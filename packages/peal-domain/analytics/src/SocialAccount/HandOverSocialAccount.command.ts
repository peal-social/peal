import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** The social account that left came back as `to`: its posts and metrics are `to`'s now, and it goes. */
export class SocialAccountHandedOver extends Domain.Event("SocialAccountHandedOver", {
  to: SocialAccountId,
}) {}

/**
 * Hand a social account that left to the social account it came back as. `Return` sends
 * it with the command id `return:<socialAccountId>`. A social account already
 * forgotten, or handed over, records nothing: the new one starts afresh.
 */
export class HandOverSocialAccount extends Domain.Command(
  "HandOverSocialAccount",
  {
    input: { socialAccountId: SocialAccountId, to: SocialAccountId },
    events: [SocialAccountHandedOver],
  },
  { description: "Hands a social account that left to the social account it came back as." },
) {}
