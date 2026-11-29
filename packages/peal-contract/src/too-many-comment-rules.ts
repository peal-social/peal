import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyCommentRules extends Schema.TaggedError<TooManyCommentRules>()(
  "TooManyCommentRules",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many comment rules a workspace may keep active or paused, which it has reached.",
    }),
  },
  {
    description:
      "The workspace keeps `allowed` comment rules active or paused, the most it may: stop one before starting another. Nothing was started.",
    httpApiStatus: 409,
  }
) {}
