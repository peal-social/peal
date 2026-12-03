import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ArticleId } from "./Article.id.ts";
import { ArticleNotFound } from "./ArticleNotFound.rejection.ts";
import { CallInFlight } from "./CallInFlight.rejection.ts";
import { Standing } from "./Standing.ts";

/**
 * The article is deleted from Peal; its post stays on the site. A deadline
 * or a step of its sending that comes later finds it gone and does nothing.
 * The files it held are let go.
 */
export class ArticleDeleted extends Domain.Event("ArticleDeleted", {
  released: Schema.Array(MediaAssetId),
}) {}

/** Delete an article from Peal. */
export class DeleteArticle extends Domain.Command(
  "DeleteArticle",
  {
    middleware: [Session, Audited],
    input: { articleId: ArticleId },
    events: [ArticleDeleted],
    rejects: [MissingPermission, ArticleNotFound, CallInFlight],
    reply: Standing,
  },
  {
    description:
      "Deletes an article from Peal only: what is on the site stays there. Refused only while a call to the site is under way; an article waiting to be sent, or between two tries, is deleted and nothing more is sent. Needs post:delete.",
  },
) {}
