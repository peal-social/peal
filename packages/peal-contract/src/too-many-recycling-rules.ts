import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyRecyclingRules extends Schema.TaggedError<TooManyRecyclingRules>()(
  "TooManyRecyclingRules",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many recycling rules a workspace may keep active or paused, which it has reached.",
    }),
  },
  {
    description:
      "The workspace keeps `allowed` recycling rules active or paused, the most it may: stop one before starting another. Nothing was started.",
    httpApiStatus: 409,
  }
) {}
