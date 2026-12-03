import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The caller's role in the workspace lacks `permission`. */
export class MissingPermission extends Domain.Rejection(
  "MissingPermission",
  { permission: Schema.String },
  {
    httpApiStatus: 403,
    description: "The caller's role in this workspace lacks the permission named.",
  },
) {}
