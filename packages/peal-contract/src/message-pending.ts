import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class MessagePending extends Schema.TaggedError<MessagePending>()(
  "MessagePending",
  {
    ...errorEnvelope,
    messageId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description: "The id of the message to settle first.",
    }),
  },
  {
    description:
      "A message to this conversation is on its way, or may have gone out: settle it before writing another, so the same message never goes twice.",
    httpApiStatus: 409,
  }
) {}
