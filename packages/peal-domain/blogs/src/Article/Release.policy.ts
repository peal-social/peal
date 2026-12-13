import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ArticleUpdated, ChangeFailed } from "../Change/EndChange.command.ts";
import { UpdateRequested } from "../Change/UpdateArticle.command.ts";
import { holderOf, Media } from "../Clearance/Media.external.ts";
import { ArticleSettled } from "../Send/EndCall.command.ts";
import { Article, heldBy } from "./Article.aggregate.ts";
import type { ArticleId } from "./Article.id.ts";
import { ArticleDeleted } from "./DeleteArticle.command.ts";
import { DropArticle } from "./DropArticle.rewrite.ts";
import { ArticleScheduled } from "./ScheduleArticle.command.ts";
import { ArticleMissed } from "./StartPublishing.command.ts";
import { ArticleUnscheduled } from "./UnscheduleArticle.command.ts";

/**
 * Whenever an article stops being on its way (sent, failed, left to check,
 * missed, taken back, deleted) or an update of its post ends, let go of the
 * files it held (`released`), so the library may delete them again, but
 * for a file the article holds again by then (sent again before this ran).
 * Safe to run twice: a file released already stays released. A deleted
 * article's history is then removed (`DropArticle`, named after it), its
 * text and its author with it: after its files are let go, which the
 * deletion's event names.
 *
 * A release that lands just after the article was sent again would let go
 * of a file it holds anew, which its hold found held still and so did not
 * record. So whenever an article is on its way again (a schedule or a try
 * after its first, an update after the first), which this policy hears
 * after every release before it, the files it holds still are held once
 * more. The first schedule and the first update hold nothing more.
 */
export class Release extends Domain.Policy(
  "Release",
  {
    from: Article,
    on: [
      ArticleSettled,
      ArticleMissed,
      ArticleUnscheduled,
      ArticleDeleted,
      ArticleUpdated,
      ChangeFailed,
      ArticleScheduled,
      UpdateRequested,
    ],
  },
  { description: "Lets go of the files an article held once it is no longer on its way." },
) {}

export const ReleaseLive = Release.toLayer(
  Effect.gen(function* () {
    const media = yield* Media;
    const articles = yield* Article;

    // The files the article holds now, as it stands.
    const holdingNow = (articleId: ArticleId) =>
      articles
        .get(articleId)
        .pipe(
          Effect.map((s) =>
            s._tag === "Created" ? { workspaceId: s.workspaceId, held: heldBy(s) } : null,
          ),
        );
    return Effect.fn(function* ({ source, event, envelope }) {
      const occurrence = `${envelope.stream}:${envelope.seq}`;
      if (event._tag === "ArticleScheduled" || event._tag === "UpdateRequested") {
        const again = event._tag === "ArticleScheduled" ? event.revision > 1 : event.change > 1;
        if (!again || event.held.length === 0) return;
        const now = yield* holdingNow(source.id);
        if (now === null) return;
        for (const assetId of event.held.filter((id) => now.held.includes(id))) {
          yield* media.hold({
            assetId,
            holder: holderOf(source.id),
            workspaceId: now.workspaceId,
            occurrence,
          });
        }
        return;
      }
      for (const assetId of event.released) {
        const now = yield* holdingNow(source.id);
        if (now?.held.includes(assetId) === true) continue;
        yield* media.release({ assetId, holder: holderOf(source.id), occurrence });
      }
      if (event._tag === "ArticleDeleted") {
        yield* articles
          .rewrite(source, DropArticle.make(), { rewriteId: `drop:${source.id}` })
          .pipe(Effect.orDie);
      }
    });
  }),
);
