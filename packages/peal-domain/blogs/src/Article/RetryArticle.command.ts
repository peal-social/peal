import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { Clearance } from "../Clearance/Clearance.middleware.ts";
import { ArticleId } from "./Article.id.ts";
import { ArticleNotFound } from "./ArticleNotFound.rejection.ts";
import { ArticleRejected } from "./ArticleRejected.rejection.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PlanLimitReached } from "./PlanLimitReached.rejection.ts";
import { ArticleScheduled } from "./ScheduleArticle.command.ts";
import { Standing } from "./Standing.ts";
import { UnknownMedia } from "./UnknownMedia.rejection.ts";

/**
 * Send an article that failed, or was left to check, again: now, in a
 * round of its own. A round that follows one left to check first searches
 * the site for that round's post, and takes it when found: nothing is sent
 * twice because a member asked again.
 */
export class RetryArticle extends Domain.Command(
  "RetryArticle",
  {
    middleware: [Session, Audited, Clearance],
    input: { articleId: ArticleId },
    events: [ArticleScheduled],
    rejects: [
      MissingPermission,
      ArticleNotFound,
      InvalidTransition,
      ArticleRejected,
      UnknownMedia,
      PlanLimitReached,
    ],
    reply: Standing,
  },
  {
    description:
      "Sends an article that failed, or is left to check, again now. One left to check is first looked for on its site, and taken when found. Needs post:schedule.",
  },
) {}
