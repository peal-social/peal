import * as Domain from "@alchemy.run/domain";

/** This server does not bill: nothing is limited, and there is nothing to set. */
export class BillingOff extends Domain.Rejection(
  "BillingOff",
  {},
  { httpApiStatus: 409, description: "This server does not bill: nothing is limited." },
) {}
