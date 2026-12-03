import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { Clearance } from "../Clearance/Clearance.middleware.ts";
import { Schedule, When } from "../Schedule/Schedule.ts";
import { ArticleId } from "./Article.id.ts";
import { ArticleNotFound } from "./ArticleNotFound.rejection.ts";
import { ArticleRejected } from "./ArticleRejected.rejection.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PlanLimitReached } from "./PlanLimitReached.rejection.ts";
import { Standing } from "./Standing.ts";
import { UnknownMedia } from "./UnknownMedia.rejection.ts";

/**
 * The article goes out at `schedule`: Peal sends it at `sendAt`, the same
 * instant, or at once for a site that publishes it at its time itself
 * (`future`). Each schedule takes a new revision, so a deadline armed for
 * an earlier one finds itself superseded; a new round when it is sent again
 * after failing or being left to check, so no round's calls are read as
 * another's. `held` lists the files it now holds of the library.
 */
export class ArticleScheduled extends Domain.Event("ArticleScheduled", {
  schedule: Schedule,
  sendAt: Schema.DateTimeUtc,
  revision: Schema.Int,
  round: Schema.Int,
  held: Schema.Array(MediaAssetId),
}) {}

/** Give a draft, a scheduled article or one that failed its time. */
export class ScheduleArticle extends Domain.Command(
  "ScheduleArticle",
  {
    middleware: [Session, Audited, Clearance],
    input: { articleId: ArticleId, when: When },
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
      "Gives an article its time: now, an instant, or a date and a time on a zone's wall clock. It is checked as its site would take it, all at once, and its files are held so the library keeps them. Refused where the workspace's posts would wait for an approval, which articles have none of, and while the workspace is over its plan. Needs post:schedule.",
  },
) {}
