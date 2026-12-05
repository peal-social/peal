import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The named contact enrollment does not exist or is no longer active. */
export class EnrollmentNotFound extends Domain.Rejection(
  "EnrollmentNotFound",
  { sequenceId: Schema.String, contactId: Schema.String },
  {
    httpApiStatus: 404,
    description: "No active enrollment for this contact exists in the sequence.",
  },
) {}
