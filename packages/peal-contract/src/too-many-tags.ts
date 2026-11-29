import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyTags extends Schema.TaggedError<TooManyTags>()(
  "TooManyTags",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description: "How many tags a workspace may keep, which it has reached.",
    }),
  },
  {
    description:
      "The workspace keeps `allowed` tags, the most it may: delete one before adding another. Nothing was created.",
    httpApiStatus: 409,
  }
) {}
