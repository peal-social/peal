import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The description is longer than Peal keeps. */
export class AltTextTooLong extends Domain.Rejection(
  "AltTextTooLong",
  { length: Schema.Int, maxLength: Schema.Int },
  { httpApiStatus: 400, description: "The description is longer than Peal keeps." },
) {}
