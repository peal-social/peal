import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { PostStatusSchema } from "./post-status.ts";

export class PostStatusConflict extends Schema.TaggedError<PostStatusConflict>()(
  "PostStatusConflict",
  {
    ...errorEnvelope,
    status: PostStatusSchema.annotateKey({
      description: "The status the post has.",
    }),
  },
  {
    description:
      "The post's status does not allow this: only a draft is edited or given channels, and a post that finished or was cancelled stays as it is. `status` is the status it has.",
    httpApiStatus: 409,
  }
) {}
