import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { Article } from "../Article/Article.aggregate.ts";
import { ArticleId } from "../Article/Article.id.ts";
import { Site } from "../Send/Site.external.ts";
import { ChangeOutcome, EndChange } from "./EndChange.command.ts";

/** One change of an article's post on its site: `<articleId>~<change>`. */
export const ChangeId = Schema.String.pipe(Schema.brand("ChangeId"));
export type ChangeId = typeof ChangeId.Type;

export const changeIdOf = (articleId: ArticleId, change: number): ChangeId =>
  ChangeId.make(`${articleId}~${change}`);

/**
 * Makes one change of an article's post on its site, then records how it
 * ended. An update and an unpublish are both safe to make twice (the site
 * takes the same content again; a post gone already is done), so a run
 * that stops during the call makes it again, and a lost answer leaves the
 * member to ask again. One try: the member sees the outcome and decides,
 * as with the old server, which made the call in the request.
 */
export class ChangeArticle extends Domain.Saga(
  "ChangeArticle",
  { key: ChangeId, input: { articleId: ArticleId, change: Schema.Int } },
  { description: "Updates an article's post on its site, or takes it off, once." },
) {}

export const ChangeArticleLive = ChangeArticle.toLayer(
  Effect.gen(function* () {
    const articles = yield* Article;
    const site = yield* Site;

    return Effect.fn(function* ({ articleId, change }) {
      const outcome = yield* Activity.make({
        name: "call",
        success: Schema.NullOr(ChangeOutcome),
        execute: Effect.gen(function* () {
          const s = yield* articles.get(articleId);
          if (s._tag !== "Created" || s.change === null || s.change.change !== change) return null;
          if (s.status._tag !== "Published") return null;
          const args = {
            socialAccountId: s.socialAccountId,
            articleId,
            platformPostId: s.status.platformPostId,
            change,
          };
          return yield* (
            s.change._tag === "Unpublish" ? site.unpublish(args) : site.update(args)
          ).pipe(
            Effect.as<ChangeOutcome>({ _tag: "Done" }),
            Effect.catch((refusal) =>
              Effect.succeed<ChangeOutcome>({
                _tag: "Refused",
                refusal: refusal._tag,
                code: refusal._tag === "TokenExpired" ? null : refusal.code,
                retryAfterMillis: refusal._tag === "RateLimited" ? refusal.retryAfterMillis : null,
              }),
            ),
            Effect.catchDefect(() =>
              Effect.succeed<ChangeOutcome>({ _tag: "Unknown", reason: "adapterFailure" }),
            ),
          );
        }),
      });
      if (outcome === null) return;
      yield* Activity.make({
        name: "record",
        execute: articles.send(EndChange.make({ articleId, change, outcome })).pipe(Effect.asVoid),
      });
    });
  }),
);
