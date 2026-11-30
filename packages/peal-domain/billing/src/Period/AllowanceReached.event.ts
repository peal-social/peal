import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Meter, Units } from "../Meter.ts";

/**
 * A customer without a payment method used all a meter includes this
 * period: past `allowed`, the meter pauses until `resetsAt`, unless a
 * payment method is added. Recorded by the claim that reached it, once per
 * crossing; whoever tells the payers keys it by book and meter.
 */
export class AllowanceReached extends Domain.Event("AllowanceReached", {
  meter: Meter,
  allowed: Units,
  resetsAt: Schema.DateTimeUtc,
}) {}
