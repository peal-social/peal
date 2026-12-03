import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ArticleId } from "../Article/Article.id.ts";
import { Kind } from "./Call.ts";

/**
 * A call to the site is about to be made, and nothing else of the article
 * starts until it ends: recorded and committed before the call leaves, so a
 * run that finds a `publish` call without an end knows the post may be on
 * the site, and searches for it instead of making it again. A `find` makes
 * nothing, so one found unended is simply made again.
 */
export class CallStarted extends Domain.Event("CallStarted", {
  round: Schema.Int,
  attempt: Schema.Int,
  kind: Kind,
  since: Schema.DateTimeUtc,
  idempotencyKey: Schema.String,
}) {}

/** Make the call: what it is, when it started, since when a find looks, under which key. */
const Go = Schema.TaggedStruct("Go", {
  kind: Kind,
  startedAt: Schema.DateTimeUtc,
  since: Schema.DateTimeUtc,
  idempotencyKey: Schema.String,
});

/** Make nothing: the article is no longer sending in this round, or is gone. */
const Stop = Schema.TaggedStruct("Stop", {});

/**
 * Ask to make one call: one attempt of the article's round. Sent by the
 * `SendArticle` saga just before it calls the site. The article decides
 * what the call is: a `find` while an earlier round's post may be on the
 * site unfound, a `publish` otherwise. Never refused: an article that moved
 * on, or was deleted, answers `Stop`.
 */
export class StartCall extends Domain.Command(
  "StartCall",
  {
    input: { articleId: ArticleId, round: Schema.Int, attempt: Schema.Int },
    events: [CallStarted],
    reply: { call: Schema.Union([Go, Stop]) },
  },
  {
    description:
      "Records that a call to the site is about to be made, and what it is, or answers that none must be.",
  },
) {}
