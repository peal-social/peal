import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { Refused } from "peal-domain-shared/Send";
import { ArticleId } from "../Article/Article.id.ts";
import { Unknown } from "../Send/Call.ts";

/** How a change of the site's post ended: done, refused, or not known (no answer: asking again is safe). */
export const ChangeOutcome = Schema.Union([Schema.TaggedStruct("Done", {}), Refused, Unknown]);
export type ChangeOutcome = typeof ChangeOutcome.Type;

/** The article's post is off its site; Peal keeps the article. */
export class ArticleUnpublished extends Domain.Event("ArticleUnpublished", {
  change: Schema.Int,
}) {}

/** The site's post says what the update asked: the article says it too. */
export class ArticleUpdated extends Domain.Event("ArticleUpdated", {
  change: Schema.Int,
  released: Schema.Array(MediaAssetId),
}) {}

/**
 * The site did not take the change, or did not answer: the post is as it
 * was, as far as Peal knows, and the member may ask again. Both changes are
 * safe to make twice.
 */
export class ChangeFailed extends Domain.Event("ChangeFailed", {
  change: Schema.Int,
  outcome: Schema.Union([Refused, Unknown]),
  released: Schema.Array(MediaAssetId),
}) {}

/**
 * Record how a change of the site's post ended. Sent by the `ChangeArticle`
 * saga; it reports a fact, so it is never refused, and a change that is not
 * the one under way records nothing.
 */
export class EndChange extends Domain.Command(
  "EndChange",
  {
    input: { articleId: ArticleId, change: Schema.Int, outcome: ChangeOutcome },
    events: [ArticleUnpublished, ArticleUpdated, ChangeFailed],
  },
  { description: "Records how an update or an unpublish of an article's post on its site ended." },
) {}
