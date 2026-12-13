import * as Effect from "effect/Effect";
import type { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { ArticleIndex } from "peal-domain-blogs/Article/ArticleIndex";
import { InternalApi as BlogsInternalApi } from "peal-domain-blogs/InternalApi.api";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The library deleted a file: every article of the workspace that shows it
 * (the index's superset) is sent `ForgetAsset`, named after the file and
 * the article, so a second call asks once. An article on its way keeps it
 * (it held it); the others lose it. What the media model's
 * `Attachments.forget` does for articles.
 */
export const forgetInArticles = Effect.fn("Peal.Blogs.forgetInArticles")(function* (args: {
  readonly workspaceId: WorkspaceId;
  readonly assetId: MediaAssetId;
}) {
  const index = yield* ArticleIndex;
  const blogs = yield* BlogsInternalApi.Client;
  const articleIds = yield* index.showing(args.workspaceId, args.assetId);
  yield* Effect.forEach(
    articleIds,
    (articleId) =>
      blogs
        .ForgetAsset(
          { articleId, assetId: args.assetId },
          { commandId: `forget:${args.assetId}:${articleId}` },
        )
        .pipe(Effect.orDie),
    { concurrency: 1 },
  );
});

/**
 * A workspace's erasure, for its articles: each is sent `EraseArticle`
 * (named after it). An article whose call to its site is under way is
 * refused and kept; the erasure asks again later. Answers the articles
 * still kept. Removing the erased histories (`DropArticle`) is a rewrite
 * only a policy or saga of the model can run: the workspace erasure's
 * saga, which is not built.
 */
export const eraseArticles = Effect.fn("Peal.Blogs.eraseArticles")(function* (
  workspaceId: WorkspaceId,
) {
  const index = yield* ArticleIndex;
  const blogs = yield* BlogsInternalApi.Client;
  const articleIds = yield* index.ofWorkspace(workspaceId);
  const kept: Array<ArticleId> = [];
  for (const articleId of articleIds) {
    const erased = yield* blogs
      .EraseArticle({ articleId }, { commandId: `erase:${articleId}`, consistency: "strong" })
      .pipe(
        Effect.as(true),
        Effect.catchTag("CallInFlight", () => Effect.succeed(false)),
        Effect.orDie,
      );
    if (erased) yield* index.remove(articleId);
    else kept.push(articleId);
  }

  return kept;
});
