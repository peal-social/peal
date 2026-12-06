import * as Domain from "@alchemy.run/domain";
import { BoostId } from "../Boost/Boost.id.ts";
import { ResumeRefused } from "../Boost/ResumeBoost.command.ts";
import { CommitmentAdjusted } from "../Ceiling/CommitmentAdjusted.event.ts";
import { NetworkAccountId } from "../Network.ts";
import { Operator } from "../Operator.middleware.ts";
import { CallStarted, Go } from "./CallStarted.event.ts";

/**
 * Record the request that turns a paused boost's campaign back on, decided
 * with the account's ceiling as it is now (`Resumption`): the boost must be
 * paused with a resume asked and no request under way, and nothing must
 * say now that it may not run, or the resume is refused, the boost staying
 * paused. Never rejected: a boost no longer waiting to resume answers `Stop`.
 */
export class StartResume extends Domain.Command(
  "StartResume",
  {
    middleware: [Operator],
    input: { boostId: BoostId, networkAccountId: NetworkAccountId },
    events: [CallStarted, ResumeRefused, CommitmentAdjusted],
    reply: { call: Go },
  },
  {
    description:
      "Records the request that turns a paused boost's campaign back on, after the ceiling's check.",
  },
) {}
