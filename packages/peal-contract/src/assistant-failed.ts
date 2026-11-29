import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AssistantFailed extends Schema.TaggedError<AssistantFailed>()(
  "AssistantFailed",
  {
    ...errorEnvelope,
    reason: Schema.Literals([
      "unreachable",
      "timedOut",
      "declined",
      "invalidAnswer",
    ]).annotateKey({
      description:
        "`unreachable`: the model's provider could not be reached or failed; the request does not count toward the quota. `timedOut`: the model took too long; it may have worked on the request, so it counts. `declined`: the provider refused the text under its policies. `invalidAnswer`: the model answered with something the assistant cannot use; trying again usually works.",
    }),
  },
  {
    description:
      "The language model gave no answer the assistant can offer (`reason`). Trying again may work, unless the provider declined the text.",
    httpApiStatus: 502,
  }
) {}
