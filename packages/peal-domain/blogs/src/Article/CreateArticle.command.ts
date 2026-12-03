import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Sites } from "../Clearance/Sites.middleware.ts";
import { ArticleId } from "./Article.id.ts";
import { Content } from "./Content.ts";
import { SitePlatform } from "./SiteRules.ts";
import { Standing } from "./Standing.ts";

/** An article of this id was written already. */
export class ArticleExists extends Domain.Rejection(
  "ArticleExists",
  { articleId: ArticleId },
  { httpApiStatus: 409, description: "An article of this id was written already." },
) {}

/** The social account is not a website connected to the workspace. */
export class SiteNotFound extends Domain.Rejection(
  "SiteNotFound",
  { socialAccountId: SocialAccountId },
  {
    httpApiStatus: 404,
    description: "The social account is not a website connected to the workspace.",
  },
) {}

/**
 * A member wrote an article, as a draft, for one of the workspace's
 * websites. `platform` is the site's kind, which decides what it takes.
 * `authorId` is null for an API key's, and once the author is forgotten.
 */
export class ArticleCreated extends Domain.Event("ArticleCreated", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: SitePlatform,
  authorId: Schema.NullOr(UserId),
  content: Content,
}) {}

/** Write an article for a website of the workspace, as a draft. */
export class CreateArticle extends Domain.Command(
  "CreateArticle",
  {
    middleware: [Session, Audited, Sites],
    input: {
      articleId: ArticleId,
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      content: Content,
    },
    events: [ArticleCreated],
    rejects: [MissingPermission, ArticleExists, SiteNotFound],
    reply: Standing,
  },
  {
    description:
      "Writes an article for one of the workspace's connected websites, as a draft: a title, a body, an excerpt, tags, categories, a cover, and how it lands on the site. Nothing is checked against the site's rules until it is scheduled. Needs post:create.",
  },
) {}
