import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The request is not waiting for this: it was applied, refused or closed, is being applied, or waits for something else. */
export class RequestNotOpen extends Domain.Rejection(
  "RequestNotOpen",
  { phase: Schema.String },
  { httpApiStatus: 409, description: "The request is not waiting for this." },
) {}
