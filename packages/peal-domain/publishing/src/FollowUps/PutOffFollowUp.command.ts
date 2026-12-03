import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FollowUpExpired } from "./CheckFollowUp.command.ts";
import { FollowUpId } from "./FollowUp.id.ts";
import { Hold } from "./FollowUpState.ts";

/** The follow-up was not sent when it fell due, as `hold` says: due again at `dueAt`. */
export class FollowUpPutOff extends Domain.Event("FollowUpPutOff", {
  attempt: Schema.Int,
  dueAt: Schema.DateTimeUtc,
  hold: Hold,
}) {}

/**
 * Put a due follow-up off: below its threshold, its rule paused or not
 * approved (due again after the backoff, 10 minutes doubled each attempt,
 * 6 hours at most), its social account's day full (due again at the next UTC
 * midnight). One that would go past its window expires instead. Sent by `SendFollowUp` for the
 * attempt it runs; another attempt's does nothing.
 */
export class PutOffFollowUp extends Domain.Command(
  "PutOffFollowUp",
  {
    input: { followUpId: FollowUpId, attempt: Schema.Int, hold: Hold },
    events: [FollowUpPutOff, FollowUpExpired],
  },
  { description: "Puts a due follow-up off, or expires it when that would pass its window." },
) {}
