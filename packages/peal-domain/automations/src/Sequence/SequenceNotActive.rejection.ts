import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** Contacts can only be enrolled while a sequence is active. */
export class SequenceNotActive extends Domain.Rejection(
  "SequenceNotActive",
  { sequenceId: Schema.String, status: Schema.String },
  {
    httpApiStatus: 409,
    description: "Cannot enroll contacts into a sequence that is not active.",
  },
) {}
