import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class PrivateReplyPending extends Schema.TaggedError<PrivateReplyPending>()(
  "PrivateReplyPending",
  {
    ...errorEnvelope,
    privateReplyId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description: "The id of the comment's private reply.",
    }),
  },
  {
    description:
      "The comment has its private reply, on its way, unconfirmed or sent: its platform takes one a comment, so no other is written. One that failed lets another through.",
    httpApiStatus: 409,
  }
) {}
