import { Schema } from "effect";

import { ArticleStateNameSchema } from "./article-state-name.ts";
import { errorEnvelope } from "./error-envelope.ts";

export class ArticleStateConflict extends Schema.TaggedError<ArticleStateConflict>()(
  "ArticleStateConflict",
  {
    ...errorEnvelope,
    state: ArticleStateNameSchema.annotateKey({
      description: "The state the article is in.",
    }),
  },
  {
    description:
      "The article's state does not allow this; `state` is the one it has.",
    httpApiStatus: 409,
  }
) {}
