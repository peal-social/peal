import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { PostTargetStatusSchema } from "./post-target-status.ts";

export class TargetStatusConflict extends Schema.TaggedError<TargetStatusConflict>()(
  "TargetStatusConflict",
  {
    ...errorEnvelope,
    status: PostTargetStatusSchema.annotateKey({
      description: "The status the post has on that channel.",
    }),
  },
  {
    description:
      "The post's status on that channel does not allow this: only a failed or unconfirmed post is posted again, and only an unconfirmed one is confirmed. `status` is the status it has.",
    httpApiStatus: 409,
  }
) {}
