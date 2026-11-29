import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { ContentViolationSchema } from "./post-content-invalid.ts";

export class RecyclingVariantsInvalid extends Schema.TaggedError<RecyclingVariantsInvalid>()(
  "RecyclingVariantsInvalid",
  {
    ...errorEnvelope,
    variants: Schema.Array(
      Schema.Struct({
        variant: Schema.Int.annotateKey({
          description: "The variant's place in the list, from 1.",
        }),
        violations: Schema.Array(ContentViolationSchema).annotateKey({
          description:
            "Every rule the post breaks with this variant, as scheduling it would answer them.",
        }),
      })
    ).annotateKey({
      description:
        "Each text variant that breaks the rules, with its violations.",
    }),
  },
  {
    description:
      "What the source post would say with some of the text variants breaks the rules of its channels' platforms: `variants` names each by its place, from 1, with every violation, as scheduling the post would answer them. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
