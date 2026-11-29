import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ReplyStatusConflict extends Schema.TaggedError<ReplyStatusConflict>()(
  "ReplyStatusConflict",
  {
    ...errorEnvelope,
    status: Schema.String.annotateKey({
      description:
        "The reply's status: `sending`, `sent`, `failed`, `unconfirmed` or `withdrawn`.",
    }),
  },
  {
    description:
      "The reply is not in a state that allows this: only an unconfirmed reply is confirmed, and only a sent one, which Peal knows the address of, is taken back.",
    httpApiStatus: 409,
  }
) {}
