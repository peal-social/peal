import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** Where a post stands does not allow what was asked: `status` says where it stands. */
export class InvalidTransition extends Domain.Rejection(
  "InvalidTransition",
  { status: Schema.String, action: Schema.String },
  { httpApiStatus: 409, description: "Where the post stands does not allow this." },
) {}
