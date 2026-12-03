import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Where the workspace's managed ads stand with billing when a boost is
 * asked: `paused` when billing would count no more this month (no payment
 * method and what is included without one used, a legacy plan's included
 * ads used), with billing's reason and when the month resets; null
 * otherwise, and on a server that does not bill. `Metering` provides it,
 * so `decide` reads billing's answer as data.
 */
export const Allowance = Schema.Struct({
  paused: Schema.NullOr(Schema.Struct({ reason: Schema.String, resetsAt: Schema.DateTimeUtc })),
});
export type Allowance = typeof Allowance.Type;

/** The workspace's managed ads as billing has them, for the boost being decided. */
export class CurrentAllowance extends Domain.RequestContext<CurrentAllowance>()(
  "Peal/Ads/CurrentAllowance",
  Allowance,
) {}
