import * as Domain from "@alchemy.run/domain";

/**
 * No pending invitation has this id for this address: never sent,
 * accepted, cancelled, past its seven days, or sent to another address. All
 * read the same, so an invitation's link tells nothing to whoever else
 * opens it.
 */
export class InvitationNotFound extends Domain.Rejection(
  "InvitationNotFound",
  {},
  {
    httpApiStatus: 404,
    description:
      "No pending invitation has this id for your address: it may have expired, been cancelled or accepted, or gone to another address.",
  },
) {}
