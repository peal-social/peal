import { Schema } from "effect";

import { SubscriptionStatusSchema } from "./billing.ts";
import { errorEnvelope } from "./error-envelope.ts";

export class AlreadySubscribed extends Schema.TaggedError<AlreadySubscribed>()(
  "AlreadySubscribed",
  {
    ...errorEnvelope,
    status: SubscriptionStatusSchema.annotateKey({
      description:
        "Where the subscription the account holds stands, as Stripe names it.",
    }),
  },
  {
    description:
      "The billing account already holds `payAsYouGo`, in `status`: a second subscription is never opened. One past due or unpaid is settled by updating the payment method in the customer portal, from the billing page. Nothing was ordered.",
    httpApiStatus: 409,
  }
) {}
