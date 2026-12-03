import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import { Article } from "./Article.aggregate.ts";
import { ArticleCreated } from "./CreateArticle.command.ts";

/**
 * A member who leaves is forgotten as the author of the workspace's
 * articles, which stay with the workspace without one.
 */
export class ForgetAuthor extends Domain.Rewrite(
  "ForgetAuthor",
  {
    of: Article,
    input: { userId: UserId },
    events: {
      ArticleCreated: (event, { userId }) =>
        event.authorId === userId
          ? ArticleCreated.make({
              workspaceId: event.workspaceId,
              socialAccountId: event.socialAccountId,
              platform: event.platform,
              authorId: null,
              content: event.content,
            })
          : event,
    },
  },
  { description: "Forgets a member who left as the author of an article." },
) {}
