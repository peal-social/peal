import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { ArticleId } from "../Article/Article.id.ts";
import { After, Outcome, Settlement } from "./Call.ts";

/**
 * A call ended, and how: live, with what the site returned, absent (a
 * search found nothing), unknown, or refused. `after` is what the round
 * does next, decided here so a run that comes back to it reads the same.
 */
export class CallEnded extends Domain.Event("CallEnded", {
  round: Schema.Int,
  attempt: Schema.Int,
  outcome: Outcome,
  after: After,
}) {}

/**
 * The round is over: the article is on its site, failed, or left to check
 * (unconfirmed). `toCheck` is since when a post of the article may be on
 * the site unfound, which the next round searches before it sends; null
 * once the site's post is known, or a search found none. The files it held
 * are let go.
 */
export class ArticleSettled extends Domain.Event("ArticleSettled", {
  round: Schema.Int,
  settlement: Settlement,
  toCheck: Schema.NullOr(Schema.DateTimeUtc),
  released: Schema.Array(MediaAssetId),
}) {}

/** The site's post is the article's: no other article may take it as its own. */
export class SitePostClaimed extends Domain.Event("SitePostClaimed", { articleId: ArticleId }) {}

/**
 * Record how a call ended. Sent by the `SendArticle` saga; it reports a
 * fact, so it is never refused, and a call already ended records nothing.
 * A post the site has is claimed for the article in the same commit
 * (`Recording`): one another article holds already is not taken, and the
 * article is left to check (`severalOnSite`).
 */
export class EndCall extends Domain.Command(
  "EndCall",
  {
    input: {
      articleId: ArticleId,
      socialAccountId: SocialAccountId,
      round: Schema.Int,
      attempt: Schema.Int,
      outcome: Outcome,
    },
    events: [CallEnded, ArticleSettled, SitePostClaimed],
    reply: { after: After },
  },
  { description: "Records how a call to a site ended, and what the article does next." },
) {}
