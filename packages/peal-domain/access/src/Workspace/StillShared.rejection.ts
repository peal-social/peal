import * as Domain from "@alchemy.run/domain";

/**
 * The system deletes a workspace for a closing account only while that
 * account is its one member: someone joined since the closing planned it,
 * so it is left instead, and nothing is deleted.
 */
export class StillShared extends Domain.Rejection(
  "StillShared",
  {},
  {
    httpApiStatus: 409,
    description:
      "Someone else is a member of the workspace now: a closing account leaves it instead of deleting it.",
  },
) {}
