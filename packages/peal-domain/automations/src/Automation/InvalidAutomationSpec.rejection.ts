import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The automation specification failed static validation. */
export class InvalidAutomationSpec extends Domain.Rejection(
  "InvalidAutomationSpec",
  {
    violations: Schema.Array(Schema.String),
  },
  {
    httpApiStatus: 422,
    description: "The automation configuration failed validation (`violations` lists each issue).",
  },
) {}
