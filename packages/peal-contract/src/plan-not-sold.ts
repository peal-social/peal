import { Schema } from "effect";

import { BillingIntervalSchema, PaidPlanSchema } from "./billing-plans.ts";
import { errorEnvelope } from "./error-envelope.ts";

export class PlanNotSold extends Schema.TaggedError<PlanNotSold>()(
  "PlanNotSold",
  {
    ...errorEnvelope,
    interval: BillingIntervalSchema.annotateKey({
      description: "The billing interval the order asked for.",
    }),
    plan: PaidPlanSchema.annotateKey({
      description: "The plan the order asked for.",
    }),
  },
  {
    description:
      "The plan or the interval ordered is no longer sold: order `payAsYouGo`, monthly, which prices each connected account and each use. A subscription to an older plan keeps working until it ends. Nothing was ordered.",
    httpApiStatus: 409,
  }
) {}
