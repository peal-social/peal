import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class CompositionNeedsPayment extends Schema.TaggedError<CompositionNeedsPayment>()(
  "CompositionNeedsPayment",
  {
    ...errorEnvelope,
    billingUrl: Schema.String.annotate({ format: "uri" }).annotateKey({
      description:
        "The workspace's billing page in the web app, where an owner or an admin adds a payment method.",
    }),
  },
  {
    description:
      "Slide videos need a payment method on the workspace's billing account: an owner or an admin adds one on the billing page (`billingUrl`). Peal bills nothing for them, as the workspace's own Shotstack account pays for each render. Nothing was asked or counted. A server that does not bill never answers it.",
    httpApiStatus: 402,
  }
) {}
