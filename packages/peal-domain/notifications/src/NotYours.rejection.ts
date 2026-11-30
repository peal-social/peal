import * as Domain from "@alchemy.run/domain";

/** A person's notices and choices are theirs alone: the caller is someone else. */
export class NotYours extends Domain.Rejection(
  "NotYours",
  {},
  { httpApiStatus: 403, description: "A person's notices and choices are theirs alone." },
) {}
