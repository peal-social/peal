import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The rule's ending leaves no occurrence to make: its last day comes before the next due time, or its count is reached. */
export class RecyclingEndsTooSoon extends Domain.Rejection(
  "RecyclingEndsTooSoon",
  { firstDueAt: Schema.DateTimeUtc },
  {
    httpApiStatus: 422,
    description: "The ending leaves no occurrence to make: the next would be due at `firstDueAt`.",
  },
) {}
