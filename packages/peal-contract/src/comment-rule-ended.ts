import { Schema } from "effect";

import { CommentRuleEndReasonSchema } from "./comment-rule.ts";
import { errorEnvelope } from "./error-envelope.ts";

export class CommentRuleEnded extends Schema.TaggedError<CommentRuleEnded>()(
  "CommentRuleEnded",
  {
    ...errorEnvelope,
    reason: CommentRuleEndReasonSchema.annotateKey({
      description: "Why the comment rule ended.",
    }),
  },
  {
    description:
      "The comment rule ended (`reason`) and changes no more: start another one. Nothing was changed.",
    httpApiStatus: 409,
  }
) {}
