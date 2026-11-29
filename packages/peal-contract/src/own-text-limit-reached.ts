import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export class OwnTextLimitReached extends Schema.TaggedError<OwnTextLimitReached>()(
  "OwnTextLimitReached",
  {
    ...errorEnvelope,
    dailyLimit: Schema.Int.annotateKey({
      description:
        "How many requests a workspace may send its own text provider each day.",
    }),
    resetsAt: InstantSchema.annotateKey({
      description:
        "When the day's count starts again, at midnight UTC (ISO 8601).",
    }),
  },
  {
    description:
      "The workspace sent its own text provider `dailyLimit` requests today, the most a day allows, whatever each ended with; ask again from `resetsAt`. Nothing of Peal's assistant requests was spent.",
    httpApiStatus: 429,
  }
) {}
