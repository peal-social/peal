import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The named drip sequence does not exist in this workspace or was deleted. */
export class SequenceNotFound extends Domain.Rejection(
  "SequenceNotFound",
  { sequenceId: Schema.String },
  {
    httpApiStatus: 404,
    description: "No drip sequence with this id exists in the workspace.",
  },
) {}
