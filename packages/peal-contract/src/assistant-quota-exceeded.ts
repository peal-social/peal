import { Schema } from "effect";

import { PaidPlanSchema, PlanSchema } from "./billing-plans.ts";
import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export class AssistantQuotaExceeded extends Schema.TaggedError<AssistantQuotaExceeded>()(
  "AssistantQuotaExceeded",
  {
    ...errorEnvelope,
    billingUrl: Schema.NullOr(
      Schema.String.annotate({ format: "uri" })
    ).annotateKey({
      description:
        "The workspace's billing page in the web app; null on a server that does not bill, where the operator sets the allowance.",
    }),
    dailyLimit: Schema.Int.annotateKey({
      description:
        "How many assistant requests the workspace may send each day.",
    }),
    plan: Schema.NullOr(PlanSchema).annotateKey({
      description:
        "The plan the workspace is on; null on a server that does not bill.",
    }),
    planWithRoom: Schema.NullOr(PaidPlanSchema).annotateKey({
      description:
        "The smallest larger plan that allows more requests a day; null on the largest plan and on a server that does not bill.",
    }),
    resetsAt: InstantSchema.annotateKey({
      description:
        "When the workspace's requests count from zero again, at midnight UTC (ISO 8601).",
    }),
  },
  {
    description:
      "The workspace used every assistant request it has today. Try again after `resetsAt`, or, on a server that bills, move to `planWithRoom`, which allows more, on the billing page (`billingUrl`).",
    httpApiStatus: 429,
  }
) {}
