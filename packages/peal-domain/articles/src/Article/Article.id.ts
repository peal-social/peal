import * as Schema from "effect/Schema";

/**
 * An article's id, drawn by the client that writes it (as a post's is), so
 * a retried `CreateArticle` names the same article. Only this model names
 * it: it stays here until another model has to.
 */
export const ArticleId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(128),
  Schema.isPattern(/^[\w-]+$/u),
).pipe(Schema.brand("ArticleId"));
export type ArticleId = typeof ArticleId.Type;
