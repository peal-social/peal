import * as Domain from "@alchemy.run/domain";
import { ArticleId } from "./Article.id.ts";

/** No article of the workspace has this id: never written, deleted, or another workspace's. */
export class ArticleNotFound extends Domain.Rejection(
  "ArticleNotFound",
  { articleId: ArticleId },
  { httpApiStatus: 404, description: "No article of the workspace has this id." },
) {}
