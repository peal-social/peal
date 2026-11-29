import { Schema } from "effect";

import { ArticleViolationSchema } from "./article-violation.ts";
import { errorEnvelope } from "./error-envelope.ts";

export class ArticleRejected extends Schema.TaggedError<ArticleRejected>()(
  "ArticleRejected",
  {
    ...errorEnvelope,
    violations: Schema.Array(ArticleViolationSchema).annotateKey({
      description: "Every reason the article was refused, all at once.",
    }),
  },
  {
    description:
      "The article was refused: `violations` lists every reason at once. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
