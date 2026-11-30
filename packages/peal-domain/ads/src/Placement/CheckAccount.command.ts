import * as Domain from "@alchemy.run/domain";
import { BoostId } from "../Boost/Boost.id.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { Cap } from "../Boost/BoostState.ts";
import { AccountFacts } from "./Network.external.ts";
import { Next } from "./EndCall.command.ts";

/** The account was read from the network just before the boost is made: its own spend cap, kept for the step that spends. */
export class AccountChecked extends Domain.Event("AccountChecked", { cap: Cap }) {}

/**
 * Check the account as the network describes it now, not as last read:
 * its currency must still be the boost's, and it must be able to run ads.
 * It reports a fact, so it never rejects: the boost fails, nothing having
 * run, or the account's cap is kept for the ceiling's last check.
 */
export class CheckAccount extends Domain.Command(
  "CheckAccount",
  {
    input: { boostId: BoostId, facts: AccountFacts },
    events: [AccountChecked, BoostFailed],
    reply: { next: Next },
  },
  { description: "Checks a boost's ad account as the network describes it now." },
) {}
