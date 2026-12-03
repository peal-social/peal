import * as Schema from "effect/Schema";

/** Where a post stands, as the commands that change it answer. */
export const Standing = {
  status: Schema.Literals([
    "Draft",
    "PendingApproval",
    "Scheduled",
    "Publishing",
    "Finished",
    "Cancelled",
    "Deleted",
  ]),
  // Raised each time the post gets a time or loses one; a deadline or a
  // step of an earlier revision does nothing.
  revision: Schema.Int,
};
