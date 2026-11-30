import * as Domain from "@alchemy.run/domain";

/** The reply holds nothing but spaces. */
export class ReplyEmpty extends Domain.Rejection(
  "ReplyEmpty",
  {},
  { httpApiStatus: 400, description: "The reply is empty." },
) {}
