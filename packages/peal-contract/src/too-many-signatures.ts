import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManySignatures extends Schema.TaggedError<TooManySignatures>()(
  "TooManySignatures",
  {
    ...errorEnvelope,
    allowed: Schema.Int.annotateKey({
      description:
        "How many signatures a workspace may keep, which it has reached.",
    }),
  },
  {
    description:
      "The workspace keeps `allowed` signatures, the most it may: delete one before adding another. Nothing was created.",
    httpApiStatus: 409,
  }
) {}
