import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ArticleId } from "./Article.id.ts";
import { ArticleNotFound } from "./ArticleNotFound.rejection.ts";
import { Content } from "./Content.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { Standing } from "./Standing.ts";

/** The article says something else, in Peal: nothing of it is on a site. */
export class ArticleEdited extends Domain.Event("ArticleEdited", { content: Content }) {}

/**
 * Change what a draft, or an article that failed, says. A scheduled one is
 * unscheduled first, as a post is; one on its site is changed there with
 * `UpdateArticle`.
 */
export class EditArticle extends Domain.Command(
  "EditArticle",
  {
    middleware: [Session, Audited],
    input: { articleId: ArticleId, content: Content },
    events: [ArticleEdited],
    rejects: [MissingPermission, ArticleNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Changes what a draft, or an article that failed, says. A scheduled article is unscheduled first; one on its site is changed with UpdateArticle. Needs post:update.",
  },
) {}
