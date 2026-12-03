import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RecyclingEnded } from "./EndRecycling.command.ts";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";

/** The rule's occurrence `occurrence` is to be made, for `dueAt`: `Recycler` makes its post. */
export class OccurrenceDue extends Domain.Event("OccurrenceDue", {
  occurrence: Schema.Int,
  dueAt: Schema.DateTimeUtc,
}) {}

/**
 * The rule's deadline, armed at its latest occurrence's time, so there is
 * one occurrence ahead: the next is due at the time planned, or, when that
 * passed while nothing ran, at the next due time after now, never a burst
 * of missed ones. Past the ending, the rule ends `completed`. A deadline
 * for another occurrence, or a rule paused or ended, records nothing.
 */
export class MakeOccurrence extends Domain.Command(
  "MakeOccurrence",
  {
    input: { ruleId: RecyclingRuleId, occurrence: Schema.Int },
    events: [OccurrenceDue, RecyclingEnded],
  },
  {
    description: "Marks a recycling rule's next occurrence due, or ends the rule past its ending.",
  },
) {}
