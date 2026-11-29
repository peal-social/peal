import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The days asked end before they start, or span more than `maxDays`, both ends included. */
export class InvalidClickRange extends Domain.Rejection(
  "InvalidClickRange",
  { maxDays: Schema.Int },
  {
    httpApiStatus: 400,
    description: "The days asked end before they start, or span more than maxDays days.",
  },
) {}
