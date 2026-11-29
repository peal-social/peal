import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyChannelSets extends Schema.TaggedError<TooManyChannelSets>()(
  "TooManyChannelSets",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many channel sets a workspace may keep, which it has reached.",
    }),
  },
  {
    description:
      "The workspace keeps `allowed` channel sets, the most it may: delete one before adding another. Nothing was created.",
    httpApiStatus: 409,
  }
) {}
