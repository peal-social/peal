import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyWebhookEndpoints extends Schema.TaggedError<TooManyWebhookEndpoints>()(
  "TooManyWebhookEndpoints",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many webhook endpoints a workspace may have, which it has reached.",
    }),
  },
  {
    description:
      "The workspace has `allowed` webhook endpoints, the most it may, whatever its plan: delete one before adding another. Nothing was created.",
    httpApiStatus: 409,
  }
) {}
