import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The template writes no post: it says nothing (`empty`), is too long
 * (`tooLong`), or names a placeholder other than `{title}`, `{link}` and
 * `{summary}` (`unknownPlaceholder`, with its name).
 */
export class FeedTemplateInvalid extends Domain.Rejection(
  "FeedTemplateInvalid",
  {
    reason: Schema.Literals(["empty", "tooLong", "unknownPlaceholder"]),
    placeholder: Schema.NullOr(Schema.String),
  },
  {
    httpApiStatus: 422,
    description:
      "The template writes no post: it is empty, too long, or names an unknown placeholder.",
  },
) {}
