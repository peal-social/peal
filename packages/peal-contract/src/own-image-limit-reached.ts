import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export class OwnImageLimitReached extends Schema.TaggedError<OwnImageLimitReached>()(
  "OwnImageLimitReached",
  {
    ...errorEnvelope,
    dailyLimit: Schema.Int.annotateKey({
      description:
        "How many images a workspace may ask its own provider for each day.",
    }),
    resetsAt: InstantSchema.annotateKey({
      description:
        "When the day's count starts again, at midnight UTC (ISO 8601).",
    }),
  },
  {
    description:
      "The workspace asked its own image provider for `dailyLimit` images today, the most a day allows, whatever each ended with; ask again from `resetsAt`. Nothing of Peal's assistant requests was spent.",
    httpApiStatus: 429,
  }
) {}
