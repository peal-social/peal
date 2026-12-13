import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Article } from "./Article.aggregate.ts";
import { ArticleId } from "./Article.id.ts";
import { ArticleState } from "./State.ts";

/**
 * Reads an article's current aggregate state directly, with no view lag, for
 * the server's site adapter and clearance middleware. Internal: no
 * middleware, served only in process.
 */
export class ArticleSnapshot extends Domain.Query(
  "ArticleSnapshot",
  {
    input: { articleId: ArticleId },
    success: ArticleState,
  },
  {
    description:
      "Reads an article's current aggregate state directly, with no view lag. Internal, in process only.",
  },
) {}

export const ArticleSnapshotLive = ArticleSnapshot.toLayer(
  Effect.gen(function* () {
    const articles = yield* Article;

    return Effect.fn(function* ({ articleId }) {
      return yield* articles.get(Article.ref(articleId));
    });
  }),
);
