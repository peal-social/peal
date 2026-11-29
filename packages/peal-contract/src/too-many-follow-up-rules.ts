import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyFollowUpRules extends Schema.TaggedError<TooManyFollowUpRules>()(
  "TooManyFollowUpRules",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many follow-up rules a workspace may keep active or paused, which it has reached.",
    }),
  },
  {
    description:
      "The workspace keeps `allowed` follow-up rules active or paused, the most it may: stop one before starting another. Nothing was started.",
    httpApiStatus: 409,
  }
) {}
