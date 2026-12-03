import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Violation } from "./SiteRules.ts";

/** The article cannot go out as it is, or when it was asked to: every reason at once. */
export class ArticleRejected extends Domain.Rejection(
  "ArticleRejected",
  { violations: Schema.NonEmptyArray(Violation) },
  {
    httpApiStatus: 422,
    description: "What the article says, or when it goes out, is not what its site takes.",
  },
) {}
