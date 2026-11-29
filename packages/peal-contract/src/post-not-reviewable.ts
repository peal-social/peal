import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class PostNotReviewable extends Schema.TaggedError<PostNotReviewable>()(
  "PostNotReviewable",
  {
    ...errorEnvelope,
    status: Schema.Literals(["published", "cancelled"]).annotateKey({
      description:
        "`published`: the post was published or is going out. `cancelled`: it was cancelled.",
    }),
  },
  {
    description:
      "The post is past reviewing: it was published or is going out (`published`), or was cancelled.",
    httpApiStatus: 409,
  }
) {}
