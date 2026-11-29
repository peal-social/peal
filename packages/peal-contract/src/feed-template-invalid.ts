import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class FeedTemplateInvalid extends Schema.TaggedError<FeedTemplateInvalid>()(
  "FeedTemplateInvalid",
  {
    ...errorEnvelope,
    placeholder: Schema.optionalKey(Schema.String).annotateKey({
      description:
        "The placeholder the template names that Peal does not know; present only for `unknownPlaceholder`.",
    }),
    reason: Schema.Literals([
      "empty",
      "tooLong",
      "unknownPlaceholder",
    ]).annotateKey({
      description:
        "`empty`: the template says nothing. `tooLong`: it is longer than allowed, or could write a post longer than one holds. `unknownPlaceholder`: it names a placeholder other than `{title}`, `{link}` and `{summary}`.",
    }),
  },
  {
    description:
      "The template cannot write posts: it names a placeholder other than `{title}`, `{link}` and `{summary}`, is longer than 1000 characters, would write a post longer than 65,536 characters with each placeholder filled to the most an item gives (a title 300, a link 2048, a summary 280), or is empty. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
