import * as Domain from "@alchemy.run/domain";

/** The customer never went through a checkout: the payment provider has nothing of it to show. */
export class NoProviderCustomer extends Domain.Rejection(
  "NoProviderCustomer",
  {},
  {
    httpApiStatus: 409,
    description:
      "The customer has no record at the payment provider yet: start a subscription first.",
  },
) {}
