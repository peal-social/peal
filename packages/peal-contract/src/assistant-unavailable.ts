import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AssistantUnavailable extends Schema.TaggedError<AssistantUnavailable>()(
  "AssistantUnavailable",
  { ...errorEnvelope },
  {
    description:
      "The writing assistant is off on this server: no language model is configured.",
    httpApiStatus: 503,
  }
) {}
