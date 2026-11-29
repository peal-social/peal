import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class DeletionIncomplete extends Schema.TaggedError<DeletionIncomplete>()(
  "DeletionIncomplete",
  {
    ...errorEnvelope,
    subscriptionsCancelled: Schema.Int.annotateKey({
      description:
        "How many subscriptions were cancelled at Stripe before the deletion failed.",
    }),
  },
  {
    description:
      "The deletion cancelled `subscriptionsCancelled` subscriptions at Stripe, at once and for good, then failed: nothing was deleted. The workspaces stay, on the free plan once Stripe confirms, with everything in them. Tell the person their subscriptions were cancelled, then send the deletion again: it cancels nothing more.",
    httpApiStatus: 500,
  }
) {}
