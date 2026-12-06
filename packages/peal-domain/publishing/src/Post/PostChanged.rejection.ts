import * as Domain from "@alchemy.run/domain";

/**
 * The post changed since it was read: its revision or state digest no longer
 * matches what the caller expected. Read it again before acting.
 */
export class PostChanged extends Domain.Rejection(
  "PostChanged",
  {},
  {
    httpApiStatus: 409,
    description: "The post changed since it was read. Read it again.",
  },
) {}
