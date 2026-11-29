import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AssistantInputRejected extends Schema.TaggedError<AssistantInputRejected>()(
  "AssistantInputRejected",
  {
    ...errorEnvelope,
    maxLength: Schema.Int.annotateKey({
      description:
        "The longest text the assistant takes, in UTF-16 code units.",
    }),
    reason: Schema.Literals(["empty", "tooLong"]).annotateKey({
      description:
        "`empty`: the text is blank. `tooLong`: it is longer than `maxLength`.",
    }),
  },
  {
    description:
      "The text is blank, or longer than the assistant takes (`maxLength`).",
    httpApiStatus: 422,
  }
) {}
