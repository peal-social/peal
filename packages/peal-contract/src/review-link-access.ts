import { Schema } from "effect";

export const ReviewLinkAccessSchema = Schema.Literals([
  "view",
  "comment",
  "approve",
]).annotate({
  description:
    "What a review link lets whoever opens it do. `view`: see the post. `comment`: see it and comment. `approve`: see it, comment, and approve it or ask for changes.",
  identifier: "ReviewLinkAccess",
});

export type ReviewLinkAccess = typeof ReviewLinkAccessSchema.Type;
