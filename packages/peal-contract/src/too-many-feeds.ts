import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyFeeds extends Schema.TaggedError<TooManyFeeds>()(
  "TooManyFeeds",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description: "How many feeds a workspace may keep, which it has reached.",
    }),
  },
  {
    description:
      "The workspace follows `allowed` feeds, the most it may: delete one before adding another. Nothing was added.",
    httpApiStatus: 409,
  }
) {}
