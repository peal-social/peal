import * as Schema from "effect/Schema";
import type { ArticleId } from "../Article/Article.id.ts";

/** One round of an article: `<articleId>#<round>`. A retry is a new round, so a new run of `SendArticle`. */
export const RoundId = Schema.String.pipe(Schema.brand("RoundId"));
export type RoundId = typeof RoundId.Type;

export const roundIdOf = (articleId: ArticleId, round: number): RoundId =>
  RoundId.make(`${articleId}#${round}`);
