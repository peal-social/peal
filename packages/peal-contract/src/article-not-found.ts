import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ArticleNotFound extends Schema.TaggedError<ArticleNotFound>()(
  "ArticleNotFound",
  { ...errorEnvelope },
  {
    description: "The workspace has no article with this id.",
    httpApiStatus: 404,
  }
) {}
