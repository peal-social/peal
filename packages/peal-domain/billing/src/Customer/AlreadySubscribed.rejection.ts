import * as Domain from "@alchemy.run/domain";

/** The customer already pays per social account: its payment method and plan change in the portal. */
export class AlreadySubscribed extends Domain.Rejection(
  "AlreadySubscribed",
  {},
  {
    httpApiStatus: 409,
    description:
      "The customer already pays per social account: change its payment method in the portal.",
  },
) {}
