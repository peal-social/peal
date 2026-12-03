import * as Domain from "@alchemy.run/domain";

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description: "The cursor is not one this list gave. Start again from the first page.",
  },
) {}
