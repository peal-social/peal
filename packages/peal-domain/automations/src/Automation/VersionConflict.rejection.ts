import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** Optimistic concurrency check failed: `If-Match` version did not match the current version. */
export class VersionConflict extends Domain.Rejection(
  "VersionConflict",
  {
    expected: Schema.Int,
    actual: Schema.Int,
  },
  {
    httpApiStatus: 412,
    description:
      "The automation was modified since it was last read (`expected` version does not match `actual`).",
  },
) {}
