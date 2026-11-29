import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ReplyInvalid extends Schema.TaggedError<ReplyInvalid>()(
  "ReplyInvalid",
  {
    ...errorEnvelope,
    length: Schema.NullOr(Schema.Int).annotateKey({
      description:
        "How long the text that would go out is, in `unit`; null for `empty`.",
    }),
    maximum: Schema.NullOr(Schema.Int).annotateKey({
      description: "The most the platform takes, in `unit`; null for `empty`.",
    }),
    reason: Schema.Literals(["empty", "tooLong"]).annotateKey({
      description:
        "`empty`: the reply says nothing. `tooLong`: it is longer than `maximum`.",
    }),
    unit: Schema.NullOr(Schema.String).annotateKey({
      description:
        "How the platform counts length, such as characters, graphemes or bytes; null for `empty`.",
    }),
  },
  {
    description:
      "The reply says nothing, or is longer than its platform takes, counted as the platform counts. Nothing was sent.",
    httpApiStatus: 422,
  }
) {}
