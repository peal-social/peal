import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ArticleUnpublished, ArticleUpdated, ChangeFailed } from "../Change/EndChange.command.ts";
import { UpdateRequested } from "../Change/UpdateArticle.command.ts";
import { ArticleSettled } from "../Send/EndCall.command.ts";
import { Article } from "./Article.aggregate.ts";
import { ArticleIndex } from "./ArticleIndex.ts";
import { assetsShown } from "./Content.ts";
import { ArticleCreated } from "./CreateArticle.command.ts";
import { ArticleDeleted } from "./DeleteArticle.command.ts";
import { ArticleEdited } from "./EditArticle.command.ts";
import { AssetForgotten } from "./ForgetAsset.command.ts";
import { ArticleScheduled } from "./ScheduleArticle.command.ts";
import { ArticleMissed, PublishingStarted } from "./StartPublishing.command.ts";
import { ArticleUnscheduled } from "./UnscheduleArticle.command.ts";

/**
 * Every workspace's articles, where each stands and the files each shows,
 * one row each, in the index outside the model: for the list, for the
 * deleted files taken off drafts, and for a workspace's erasure.
 */
export class ArticleLedger extends Domain.Projection(
  "ArticleLedger",
  {
    from: [Article],
    key: Article,
    on: [
      ArticleCreated,
      ArticleEdited,
      AssetForgotten,
      ArticleScheduled,
      ArticleUnscheduled,
      PublishingStarted,
      ArticleMissed,
      ArticleSettled,
      UpdateRequested,
      ArticleUpdated,
      ChangeFailed,
      ArticleUnpublished,
      ArticleDeleted,
    ],
  },
  {
    description:
      "Every workspace's articles, their status and the files they show, for the list, deletions and erasure.",
  },
) {}

/**
 * Moves each article's row as it moves: one article's events arrive in
 * order, so a replay ends where the first run did. A deleted article
 * leaves the index.
 */
export const ArticleLedgerLive = ArticleLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* ArticleIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          const articleId = key.id;
          switch (event._tag) {
            case "ArticleCreated":
              yield* index.insert({
                articleId,
                workspaceId: event.workspaceId,
                socialAccountId: event.socialAccountId,
                platform: event.platform,
                title: event.content.title,
                status: "draft",
                scheduledAt: null,
                unpublished: false,
                createdAt: envelope.at,
              });
              yield* index.show(articleId, assetsShown(event.content));
              break;
            case "ArticleEdited":
              yield* index.update(articleId, { title: event.content.title });
              yield* index.show(articleId, assetsShown(event.content));
              break;
            case "AssetForgotten":
              yield* index.hide(articleId, event.assetId);
              break;
            case "ArticleScheduled":
              yield* index.update(articleId, { status: "scheduled", scheduledAt: event.sendAt });
              break;
            case "ArticleUnscheduled":
              yield* index.update(articleId, { status: "draft" });
              break;
            case "PublishingStarted":
              yield* index.update(articleId, { status: "publishing" });
              break;
            case "ArticleMissed":
              yield* index.update(articleId, { status: "failed" });
              break;
            case "ArticleSettled": {
              let status: "published" | "failed" | "unconfirmed" = "unconfirmed";
              if (event.settlement._tag === "Published") status = "published";
              else if (event.settlement._tag === "Failed") status = "failed";
              yield* index.update(articleId, { status });
              break;
            }
            case "UpdateRequested":
              yield* index.stage(articleId, event.content.title);
              yield* index.show(articleId, assetsShown(event.content));
              break;
            case "ArticleUpdated":
              yield* index.settle(articleId, true);
              break;
            case "ChangeFailed":
              yield* index.settle(articleId, false);
              break;
            case "ArticleUnpublished":
              yield* index.update(articleId, { unpublished: true });
              break;
            case "ArticleDeleted":
              yield* index.remove(articleId);
              break;
          }
        }
      }),
      // `DropArticle` removes an erased article, whose row `ArticleDeleted` removed already;
      // `ForgetAuthor` changes nothing the index holds.
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
