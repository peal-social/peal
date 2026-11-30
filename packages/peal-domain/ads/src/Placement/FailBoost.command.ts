import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { BoostId } from "../Boost/Boost.id.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { FailureReason } from "../Boost/BoostState.ts";

/**
 * The placement cannot make the boost: the post cannot be promoted, the
 * connection's token was refused, or the attempts are spent. It reports a
 * fact, so it never rejects, and records nothing for a boost no longer
 * being placed or with a call under way, which the placement settles first.
 */
export class FailBoost extends Domain.Command(
  "FailBoost",
  {
    input: { boostId: BoostId, reason: FailureReason, code: Schema.NullOr(Schema.String) },
    events: [BoostFailed],
  },
  { description: "Fails a boost being placed, nothing of it having run." },
) {}
