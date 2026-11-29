import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyConnectLinks extends Schema.TaggedError<TooManyConnectLinks>()(
  "TooManyConnectLinks",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many connect links a workspace may have waiting to be used, which it has reached.",
    }),
  },
  {
    description:
      "The workspace has `allowed` connect links waiting to be used, the most it may: revoke some, or wait for them to be used or to expire.",
    httpApiStatus: 429,
  }
) {}
