import * as Domain from "@alchemy.run/domain";

/**
 * The request the reviewer was shown no longer waits, or the post says
 * something else since: show the post again, and decide on what it says now.
 */
export class ApprovalChanged extends Domain.Rejection(
  "ApprovalChanged",
  {},
  {
    httpApiStatus: 409,
    description: "The post or its request changed since it was shown. Read it again.",
  },
) {}
