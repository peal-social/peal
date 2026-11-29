import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export const SubscriptionToCancelSchema = Schema.Struct({
  paidUntil: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the period paid for ends, in UTC (ISO 8601); null when billing does not know yet.",
  }),
  plan: Schema.NullOr(Schema.String).annotateKey({
    description: "The plan it buys; null when billing does not know yet.",
  }),
  workspaceId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the workspace it bills.",
  }),
}).annotate({ description: "A subscription a deletion would cancel." });

export type SubscriptionToCancel = typeof SubscriptionToCancelSchema.Type;

export class WorkspaceSubscribed extends Schema.TaggedError<WorkspaceSubscribed>()(
  "WorkspaceSubscribed",
  {
    ...errorEnvelope,
    subscriptions: Schema.Array(SubscriptionToCancelSchema).annotateKey({
      description:
        "Every subscription the deletion would cancel, in each workspace it would erase.",
    }),
  },
  {
    description:
      "A workspace the deletion would erase has a subscription Stripe may still bill, unpaid or paused ones included, and the request did not say to cancel it: nothing was deleted. `subscriptions` lists each one, with its workspace, its plan and when the period paid for ends. Tell the person, then send the deletion again with `cancelSubscriptions: true`: each subscription is cancelled at once and nothing more is charged. The period already paid for is not refunded, except where the law gives a refund, as to a consumer who withdraws within 14 days of subscribing.",
    httpApiStatus: 409,
  }
) {}
