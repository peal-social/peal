import * as Schema from "effect/Schema";

/** Where an article stands, as a member command replies it: its status, its revision and its round. */
export const Standing = {
  status: Schema.Literals([
    "Draft",
    "Scheduled",
    "Publishing",
    "Published",
    "Failed",
    "Unconfirmed",
    "Deleted",
  ]),
  revision: Schema.Int,
  round: Schema.Int,
};
