import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Cents, SpendGroup } from "../Meter.ts";

/**
 * What a group's meters spent this period past what is included reached
 * `percent` (80, then 100) of its spend cap, `cap` cents. Recorded by the
 * claim that crossed it; one claim may cross both. A cap raised later is
 * crossed again at its own figure, so whoever tells the payers keys it by
 * book, group, cap and percent.
 */
export class SpendCapUsed extends Domain.Event("SpendCapUsed", {
  group: SpendGroup,
  percent: Schema.Literals([80, 100]),
  cap: Cents,
  resetsAt: Schema.DateTimeUtc,
}) {}
