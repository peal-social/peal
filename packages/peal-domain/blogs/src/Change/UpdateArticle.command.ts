import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ArticleId } from "../Article/Article.id.ts";
import { ArticleNotFound } from "../Article/ArticleNotFound.rejection.ts";
import { ArticleRejected } from "../Article/ArticleRejected.rejection.ts";
import { Content } from "../Article/Content.ts";
import { InvalidTransition } from "../Article/InvalidTransition.rejection.ts";
import { PlanLimitReached } from "../Article/PlanLimitReached.rejection.ts";
import { Standing } from "../Article/Standing.ts";
import { UnknownMedia } from "../Article/UnknownMedia.rejection.ts";
import { Clearance } from "../Clearance/Clearance.middleware.ts";

/**
 * A member asked for the post on the site to say `content`: change
 * `change` of the article. The article keeps what it said until the site
 * takes it; `held` lists the files held meanwhile.
 */
export class UpdateRequested extends Domain.Event("UpdateRequested", {
  change: Schema.Int,
  content: Content,
  held: Schema.Array(MediaAssetId),
}) {}

/**
 * Send new content over a published article's post on its site. It is
 * public at once, so it is checked as a send would be: the site's rules
 * (but its time), its files, the plan and approvals.
 */
export class UpdateArticle extends Domain.Command(
  "UpdateArticle",
  {
    middleware: [Session, Audited, Clearance],
    input: { articleId: ArticleId, content: Content },
    events: [UpdateRequested],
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
      "Changes what a published article's post says on its site. Checked as its site would take it; refused where posts would wait for an approval, while the workspace is over its plan, and while another change of it is under way. Needs post:publish.",
  },
) {}
