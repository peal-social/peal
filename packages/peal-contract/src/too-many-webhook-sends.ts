import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyWebhookSends extends Schema.TaggedError<TooManyWebhookSends>()(
  "TooManyWebhookSends",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many a workspace may send by hand in an hour, of the kind asked for: test events and single deliveries sent again, or deliveries sent again many at a time.",
    }),
    retryAfterSeconds: Schema.Int.annotateKey({
      description:
        "How many seconds until the hour ends, as the `Retry-After` header says.",
    }),
  },
  {
    description:
      "The workspace's members sent `allowed` test events and deliveries again within an hour, the most it may, or the call would send more than are left (a call to send many again is taken whole or not at all): nothing was sent. Try again in `retryAfterSeconds` seconds.",
    httpApiStatus: 429,
  }
) {}
