import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class FeedReadsLimited extends Schema.TaggedError<FeedReadsLimited>()(
  "FeedReadsLimited",
  {
    ...errorEnvelope,
    retryAfterSeconds: Schema.Int.annotateKey({
      description:
        "How many seconds until the hour ends, as the `Retry-After` header says.",
    }),
  },
  {
    description:
      "The workspace's members had Peal read 30 addresses within the hour, the most it may (adding a feed, changing its address, resuming one and previewing one each read it): nothing was read. Try again in `retryAfterSeconds` seconds.",
    httpApiStatus: 429,
  }
) {}
