import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class PlatformRateLimited extends Schema.TaggedError<PlatformRateLimited>()(
  "PlatformRateLimited",
  {
    ...errorEnvelope,
    retryAfterSeconds: Schema.NullOr(Schema.Int).annotateKey({
      description:
        "How many seconds the platform asked to wait before trying again; null when it did not say.",
    }),
  },
  {
    description:
      "The platform asked to slow down, or an allowance of the day is spent. `retryAfterSeconds` is how long it asked to wait, when it said.",
    httpApiStatus: 429,
  }
) {}
