import { Schema } from "effect";

import {
  PaidPlanSchema,
  PlanLimitSchema,
  PlanSchema,
} from "./billing-plans.ts";
import { errorEnvelope } from "./error-envelope.ts";
import { Int64Schema } from "./int64.ts";

export class PlanLimitReached extends Schema.TaggedError<PlanLimitReached>()(
  "PlanLimitReached",
  {
    ...errorEnvelope,
    allowed: Int64Schema.annotateKey({
      description:
        "How many of `limit` the plan allows; a count of bytes for `mediaStorage`.",
    }),
    billingUrl: Schema.String.annotate({ format: "uri" }).annotateKey({
      description:
        "The workspace's billing page in the web app, where an owner or an admin orders a plan.",
    }),
    limit: PlanLimitSchema.annotateKey({
      description: "What the plan allows no more of.",
    }),
    plan: PlanSchema.annotateKey({
      description: "The plan the workspace is on.",
    }),
    planWithRoom: Schema.NullOr(PaidPlanSchema).annotateKey({
      description:
        "The plan with room for what was refused: `payAsYouGo` when a payment method gives room; null when no plan holds that much.",
    }),
    used: Int64Schema.annotateKey({
      description:
        "How many the workspace holds now, counted as the limit counts them: more than `allowed` after a move to a smaller plan.",
    }),
  },
  {
    description:
      "The workspace's plan (`plan`) allows `allowed` of `limit`, across every workspace of its billing account, and holds `used`: nothing was changed. `planWithRoom` is `payAsYouGo` when a payment method gives room (as for a third connected account on the free tier), which an owner or an admin adds by ordering on the billing page (`billingUrl`); it is null when no plan holds that much. Removing some makes room too. A workspace holding more than its plan allows, as after a subscription ended, adds nothing until it is back within it.",
    httpApiStatus: 402,
  }
) {}
