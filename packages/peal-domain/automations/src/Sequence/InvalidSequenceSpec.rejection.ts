import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The drip sequence specification failed static validation (e.g. HUMAN_AGENT tag or missing payload). */
export class InvalidSequenceSpec extends Domain.Rejection(
  "InvalidSequenceSpec",
  { violations: Schema.Array(Schema.String) },
  {
    httpApiStatus: 400,
    description:
      "The drip sequence configuration violates validation or platform compliance rules.",
  },
) {}
