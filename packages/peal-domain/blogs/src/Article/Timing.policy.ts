import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Article } from "./Article.aggregate.ts";
import type { ArticleId } from "./Article.id.ts";
import { ArticleDeleted } from "./DeleteArticle.command.ts";
import { ArticleScheduled } from "./ScheduleArticle.command.ts";
import { StartPublishing } from "./StartPublishing.command.ts";
import { ArticleUnscheduled } from "./UnscheduleArticle.command.ts";

/** The command id of an article's deadline: one per article, so arming it again replaces it. */
export const deadlineOf = (articleId: ArticleId): string => `publish:${articleId}`;

/**
 * Whenever an article gets its time, arm its deadline for that revision and
 * round; when it loses it, disarm it. No cron scans for what is due. A
 * deadline that fires anyway, for a revision or round since replaced,
 * finds a state that refuses it (`StartPublishing` records nothing).
 */
export class Timing extends Domain.Policy(
  "Timing",
  { from: Article, on: [ArticleScheduled, ArticleUnscheduled, ArticleDeleted] },
  {
    description:
      "Arms an article's deadline when it gets its time, and disarms it when it loses it.",
  },
) {}

export const TimingLive = Timing.toLayer(
  Effect.gen(function* () {
    const articles = yield* Article;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "ArticleScheduled") {
        yield* articles.schedule(
          StartPublishing.make({
            articleId: source.id,
            revision: event.revision,
            round: event.round,
          }),
          { at: event.sendAt, commandId: deadlineOf(source.id) },
        );
        return;
      }
      yield* articles
        .unschedule(source.id, deadlineOf(source.id))
        .pipe(
          Effect.catchTag(
            ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
            () => Effect.void,
          ),
        );
    });
  }),
);
