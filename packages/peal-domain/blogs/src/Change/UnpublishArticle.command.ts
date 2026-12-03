import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ArticleId } from "../Article/Article.id.ts";
import { ArticleNotFound } from "../Article/ArticleNotFound.rejection.ts";
import { InvalidTransition } from "../Article/InvalidTransition.rejection.ts";
import { Standing } from "../Article/Standing.ts";

/** A member asked for the article's post to be taken off its site: change `change` of the article. */
export class UnpublishRequested extends Domain.Event("UnpublishRequested", {
  change: Schema.Int,
}) {}

/**
 * Take a published article's post off its site (WordPress's trash, DEV's
 * unpublished draft). Not held back by approvals: taking something down is
 * never refused for that.
 */
export class UnpublishArticle extends Domain.Command(
  "UnpublishArticle",
  {
    middleware: [Session, Audited],
    input: { articleId: ArticleId },
    events: [UnpublishRequested],
    rejects: [MissingPermission, ArticleNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Takes a published article's post off its site; Peal keeps the article. Refused while another change of it is under way. Needs post:publish.",
  },
) {}
