import { Schema } from "effect";

import { PaidPlanSchema } from "./billing-plans.ts";
import { ExcessSchema } from "./billing.ts";
import { errorEnvelope } from "./error-envelope.ts";

export class PlanTooSmall extends Schema.TaggedError<PlanTooSmall>()(
  "PlanTooSmall",
  {
    ...errorEnvelope,
    over: Schema.Array(ExcessSchema).annotateKey({
      description:
        "What the workspace holds beyond the plan ordered, to remove first.",
    }),
    plan: PaidPlanSchema.annotateKey({
      description: "The plan ordered.",
    }),
    planWithRoom: Schema.NullOr(PaidPlanSchema).annotateKey({
      description:
        "The smallest plan that holds everything; null when even the largest does not.",
    }),
  },
  {
    description:
      "The plan ordered is too small for what the workspace holds: `over` lists each thing with what `plan` allows, to remove first (disconnect channels, remove members, delete media), and `planWithRoom` is the smallest plan that holds everything. Nothing was ordered.",
    httpApiStatus: 409,
  }
) {}
