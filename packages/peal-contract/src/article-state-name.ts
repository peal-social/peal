import { Schema } from "effect";

export const ArticleStateNameSchema = Schema.Literals([
  "draft",
  "scheduled",
  "publishing",
  "published",
  "failed",
  "unconfirmed",
]).annotate({
  description:
    "The name of an article's state, as its `_tag`: `draft`, `scheduled`, `publishing`, `published`, `failed`, or `unconfirmed` (it may be on the site, which a member checks).",
  identifier: "ArticleStateName",
});

export type ArticleStateName = typeof ArticleStateNameSchema.Type;
