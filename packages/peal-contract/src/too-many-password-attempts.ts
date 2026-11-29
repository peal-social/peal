import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyPasswordAttempts extends Schema.TaggedError<TooManyPasswordAttempts>()(
  "TooManyPasswordAttempts",
  { ...errorEnvelope },
  {
    description:
      "The account's password was tried three times within 10 seconds. Wait a few seconds, then try again.",
    httpApiStatus: 429,
  }
) {}
