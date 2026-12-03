import * as Domain from "@alchemy.run/domain";
import { BoostId } from "../Boost/Boost.id.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { CommitmentAdjusted } from "../Ceiling/CommitmentAdjusted.event.ts";
import { NetworkAccountId } from "../Network.ts";
import { Operator } from "../Operator.middleware.ts";
import { CallStarted, Go } from "./CallStarted.event.ts";

/**
 * Record the one request that spends, turning the campaign on, decided
 * with the account's ceiling as it is now: the boost must still be asked,
 * with what it committed; the server must still spend on the network; an
 * owner must still allow the account to spend; the ceiling, lowered since
 * perhaps, must still fit the boost in every month; the account's own
 * spend cap, as the network gave it just before, must leave room for it
 * and every other boost that may still spend. Otherwise the boost fails,
 * nothing having run, and its commitment is let go in the same step. Never
 * refused: a boost no longer being placed answers `Stop`.
 */
export class StartSpending extends Domain.Command(
  "StartSpending",
  {
    middleware: [Operator],
    input: { boostId: BoostId, networkAccountId: NetworkAccountId },
    events: [CallStarted, BoostFailed, CommitmentAdjusted],
    reply: { call: Go },
  },
  {
    description:
      "Records the request that turns a boost's campaign on, after the ceiling's last check.",
  },
) {}
