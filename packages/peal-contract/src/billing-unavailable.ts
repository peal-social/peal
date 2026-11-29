import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class BillingUnavailable extends Schema.TaggedError<BillingUnavailable>()(
  "BillingUnavailable",
  {
    ...errorEnvelope,
    workspaceId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description:
        "The id of the workspace whose billing Stripe was asked about.",
    }),
  },
  {
    description:
      "Stripe could not be reached about the workspace's billing, so nothing was deleted or changed. Try again later.",
    httpApiStatus: 503,
  }
) {}
