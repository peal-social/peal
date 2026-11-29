import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyQueues extends Schema.TaggedError<TooManyQueues>()(
  "TooManyQueues",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many queues a workspace may keep, which it has reached.",
    }),
  },
  {
    description:
      "The workspace keeps `allowed` queues, the most it may: delete one before adding another. Nothing was created.",
    httpApiStatus: 409,
  }
) {}
