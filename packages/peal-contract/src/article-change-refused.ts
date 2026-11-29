import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ArticleChangeRefused extends Schema.TaggedError<ArticleChangeRefused>()(
  "ArticleChangeRefused",
  {
    ...errorEnvelope,
    code: Schema.String.annotateKey({
      description:
        "The error's stable name, `article_change_refused`, as on every error: the server writes it over the site's own code.",
    }),
  },
  {
    description:
      "The site refused to change the article's post, or the website must be connected again. Nothing changed.",
    httpApiStatus: 422,
  }
) {}
