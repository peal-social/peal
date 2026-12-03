import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The workspace keeps as many active or paused rules as it may. */
export class TooManyRecyclingRules extends Domain.Rejection(
  "TooManyRecyclingRules",
  { maximum: Schema.Int },
  {
    httpApiStatus: 409,
    description:
      "The workspace keeps as many active or paused recycling rules as it may: stop one first.",
  },
) {}
