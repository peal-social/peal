import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The day a cancellation asks its contract to end on is further ahead than a cancellation may ask. */
export class DesiredDayTooFar extends Domain.Rejection(
  "DesiredDayTooFar",
  { horizonDays: Schema.Int },
  { httpApiStatus: 400, description: "The day asked for the contract to end is too far ahead." },
) {}
