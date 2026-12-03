import * as Domain from "@alchemy.run/domain";
import { ArticleId } from "./Article.id.ts";
import { CallInFlight } from "./CallInFlight.rejection.ts";
import { ArticleDeleted } from "./DeleteArticle.command.ts";

/**
 * Delete an article because its workspace is erased: the workspace's
 * erasure sends it to each of its articles, then removes their histories
 * with the `DropArticle` rewrite. Refused only while a call to the site is
 * under way, which the erasure waits out; an article waiting, scheduled or
 * between two tries, is deleted and its deadline or its round stops, as a
 * post's does. An article never written, or deleted already, records
 * nothing.
 */
export class EraseArticle extends Domain.Command(
  "EraseArticle",
  {
    input: { articleId: ArticleId },
    events: [ArticleDeleted],
    rejects: [CallInFlight],
  },
  {
    description:
      "Deletes an article of a workspace being erased, unless a call to its site is under way.",
  },
) {}
