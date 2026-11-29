import { Schema } from "effect";

import { SpendGroupSchema } from "./billing.ts";
import { errorEnvelope } from "./error-envelope.ts";

export class SpendCeilingNotOffered extends Schema.TaggedError<SpendCeilingNotOffered>()(
  "SpendCeilingNotOffered",
  {
    ...errorEnvelope,
    group: SpendGroupSchema.annotateKey({
      description: "The group of meters the ceiling was asked for.",
    }),
  },
  {
    description:
      "No spending ceiling is taken for `group` yet: the price of its meters past their monthly allowances is not confirmed, so nothing past the allowances is billed. Nothing was changed.",
    httpApiStatus: 409,
  }
) {}
