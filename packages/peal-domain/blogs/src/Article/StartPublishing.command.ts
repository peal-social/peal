import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { ArticleId } from "./Article.id.ts";

/** The article's time to be sent came: its round starts, its deadlines counted from `dueAt`. */
export class PublishingStarted extends Domain.Event("PublishingStarted", {
  revision: Schema.Int,
  round: Schema.Int,
  dueAt: Schema.DateTimeUtc,
}) {}

/**
 * The deadline came over an hour after the article was due (the servers
 * were down): nothing is sent late. It fails as `missed`, and lets its
 * files go.
 */
export class ArticleMissed extends Domain.Event("ArticleMissed", {
  revision: Schema.Int,
  round: Schema.Int,
  released: Schema.Array(MediaAssetId),
}) {}

/**
 * The deadline of an article's time, scheduled by the `Timing` policy for
 * one revision and round. It reports that the time came, so it is never
 * refused: an article moved, taken back, retried or deleted since records
 * nothing.
 */
export class StartPublishing extends Domain.Command(
  "StartPublishing",
  {
    input: { articleId: ArticleId, revision: Schema.Int, round: Schema.Int },
    events: [PublishingStarted, ArticleMissed],
  },
  {
    description:
      "The time of an article's revision came: it starts sending, or is missed when over an hour late.",
  },
) {}
