import * as Domain from "@alchemy.run/domain";
import { ChannelId } from "peal-domain-shared/Channel.id";

/** The account that left came back as `to`: its posts and metrics are `to`'s now, and it goes. */
export class AccountHandedOver extends Domain.Event("AccountHandedOver", { to: ChannelId }) {}

/**
 * Hand an account that left to the account it came back as. `Return` sends
 * it with the command id `return:<accountId>`. An account already
 * forgotten, or handed over, records nothing: the new one starts afresh.
 */
export class HandOverAccount extends Domain.Command(
  "HandOverAccount",
  {
    input: { accountId: ChannelId, to: ChannelId },
    events: [AccountHandedOver],
  },
  { description: "Hands an account that left to the account it came back as." },
) {}
