import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ArticleId } from "./Article.id.ts";
import { ArticleNotFound } from "./ArticleNotFound.rejection.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { Standing } from "./Standing.ts";

/** A scheduled article is a draft again, under a new revision; the files it held are let go. */
export class ArticleUnscheduled extends Domain.Event("ArticleUnscheduled", {
  revision: Schema.Int,
  released: Schema.Array(MediaAssetId),
}) {}

/** Take a scheduled article back to draft. */
export class UnscheduleArticle extends Domain.Command(
  "UnscheduleArticle",
  {
    middleware: [Session, Audited],
    input: { articleId: ArticleId },
    events: [ArticleUnscheduled],
    rejects: [MissingPermission, ArticleNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description: "Takes a scheduled article back to draft before it is sent. Needs post:schedule.",
  },
) {}
