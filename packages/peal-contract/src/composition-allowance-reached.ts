import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export class CompositionAllowanceReached extends Schema.TaggedError<CompositionAllowanceReached>()(
  "CompositionAllowanceReached",
  {
    ...errorEnvelope,
    dailyLimit: Schema.Int.annotateKey({
      description: "How many slide videos a workspace may ask for each day.",
    }),
    resetsAt: InstantSchema.annotateKey({
      description:
        "When the day's count starts again, at midnight UTC (ISO 8601).",
    }),
  },
  {
    description:
      "The workspace asked for `dailyLimit` slide videos today, the most a day allows, whatever each ended with; ask again from `resetsAt`. Nothing was asked.",
    httpApiStatus: 429,
  }
) {}
