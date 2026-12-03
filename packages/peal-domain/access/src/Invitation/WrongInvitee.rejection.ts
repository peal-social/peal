import * as Domain from "@alchemy.run/domain";

/**
 * The address did not come as plain text to be sealed under the
 * invitation's own key (`invitation.<invitationId>`): sealed under another
 * key, it would outlive the invitation's end.
 */
export class WrongInvitee extends Domain.Rejection(
  "WrongInvitee",
  {},
  {
    httpApiStatus: 422,
    description:
      "The address must come as plain text, to be sealed under the invitation's own key (invitation.<invitationId>).",
  },
) {}
