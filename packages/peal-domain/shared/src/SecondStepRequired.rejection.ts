import * as Domain from "@alchemy.run/domain";

/**
 * The workspace requires two-step verification of its members, or the
 * server requires it of its staff, and the caller's account does not have
 * it on: turn it on in the account's settings, then sign in again.
 */
export class SecondStepRequired extends Domain.Rejection(
  "SecondStepRequired",
  {},
  {
    httpApiStatus: 403,
    description:
      "Two-step verification is required here: turn it on for your account, then sign in again.",
  },
) {}
