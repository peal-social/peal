import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { InstantSchema } from "./instant.ts";

export class RecyclingEndsTooSoon extends Schema.TaggedError<RecyclingEndsTooSoon>()(
  "RecyclingEndsTooSoon",
  {
    ...errorEnvelope,
    firstDueAt: InstantSchema.annotateKey({
      description: "When the rule's next post would be due, in UTC (ISO 8601).",
    }),
  },
  {
    description:
      "The rule's ending leaves no post to make: its `until` date comes before the next post is due (`firstDueAt`), or its `count` is already reached. Nothing was changed.",
    httpApiStatus: 422,
  }
) {}
