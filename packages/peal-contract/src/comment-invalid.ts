import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const CommentProblemSchema = Schema.Literals([
  "text",
  "name",
  "parent",
  "anchor",
  "selection",
]).annotate({
  description:
    "Why a comment is not taken. `text`: its text is empty once cleaned, or too long. `name`: the same for the name given. `parent`: it answers a comment that started no thread of the post. `anchor`: it is about a channel the post does not go to, or it is an answer, which has no anchor. `selection`: the words it quotes are not in the text where it says.",
  identifier: "CommentProblem",
});

export type CommentProblem = typeof CommentProblemSchema.Type;

export class CommentInvalid extends Schema.TaggedError<CommentInvalid>()(
  "CommentInvalid",
  {
    ...errorEnvelope,
    problem: CommentProblemSchema.annotateKey({
      description: "What is wrong with the comment.",
    }),
  },
  {
    description:
      "The comment cannot be kept as it was sent. `problem` names what is wrong with it.",
    httpApiStatus: 422,
  }
) {}
