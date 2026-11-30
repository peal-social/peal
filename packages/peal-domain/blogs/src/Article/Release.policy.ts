import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ArticleUpdated, ChangeFailed } from "../Change/EndChange.command.ts";
import { holderOf, Media } from "../Clearance/Media.external.ts";
import { ArticleSettled } from "../Send/EndCall.command.ts";
import { Article } from "./Article.aggregate.ts";
import { ArticleDeleted } from "./DeleteArticle.command.ts";
import { ArticleMissed } from "./StartPublishing.command.ts";
import { ArticleUnscheduled } from "./UnscheduleArticle.command.ts";

/**
 * Whenever an article stops being on its way (sent, failed, left to check,
 * missed, taken back, deleted) or an update of its post ends, let go of the
 * files it held (`released`), so the library may delete them again. Safe
 * to run twice: a file released already stays released.
 */
export class Release extends Domain.Policy(
  "Release",
  { from: Article, on: [ArticleSettled, ArticleMissed, ArticleUnscheduled, ArticleDeleted, ArticleUpdated, ChangeFailed] },
  { description: "Lets go of the files an article held once it is no longer on its way." },
) {}

export const ReleaseLive = Release.toLayer(
  Effect.gen(function* () {
    const media = yield* Media;
    return Effect.fn(function* ({ source, event, envelope }) {
      const occurrence = `${envelope.stream}:${envelope.seq}`;
      for (const assetId of event.released) {
        yield* media.release({ assetId, holder: holderOf(source.id), occurrence });
      }
    });
  }),
);
