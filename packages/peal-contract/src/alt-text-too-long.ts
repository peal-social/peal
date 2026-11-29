import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AltTextTooLong extends Schema.TaggedError<AltTextTooLong>()(
  "AltTextTooLong",
  {
    ...errorEnvelope,
    maxLength: Schema.Int.annotateKey({
      description:
        "The longest description Peal keeps, in UTF-16 code units, once spaces at either end are trimmed.",
    }),
  },
  {
    description:
      "The media's description (its alt text) is longer than Peal keeps: `maxLength` says how long it may be. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
