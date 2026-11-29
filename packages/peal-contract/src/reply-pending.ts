import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ReplyPending extends Schema.TaggedError<ReplyPending>()(
  "ReplyPending",
  {
    ...errorEnvelope,
    replyId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description: "The id of the reply to settle first.",
    }),
  },
  {
    description:
      "A reply to this comment is on its way, or may have gone out: settle it before writing another, so the same answer never shows twice.",
    httpApiStatus: 409,
  }
) {}
