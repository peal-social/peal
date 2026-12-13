import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
          yield* Match.valueTags(event, {
            ArticleCreated: (e) =>
              index
                .insert({
                  articleId,
                  workspaceId: e.workspaceId,
                  socialAccountId: e.socialAccountId,
                  platform: e.platform,
                  title: e.content.title,
                  status: "draft",
                  scheduledAt: null,
                  unpublished: false,
                  createdAt: envelope.at,
                })
                .pipe(Effect.andThen(index.show(articleId, assetsShown(e.content)))),
            ArticleEdited: (e) =>
              index
                .update(articleId, { title: e.content.title })
                .pipe(Effect.andThen(index.show(articleId, assetsShown(e.content)))),
            AssetForgotten: (e) => index.hide(articleId, e.assetId),
            ArticleScheduled: (e) =>
              index.update(articleId, { status: "scheduled", scheduledAt: e.sendAt }),
            ArticleUnscheduled: () => index.update(articleId, { status: "draft" }),
            PublishingStarted: () => index.update(articleId, { status: "publishing" }),
            ArticleMissed: () => index.update(articleId, { status: "failed" }),
            ArticleSettled: (e) => {
              let status: "published" | "failed" | "unconfirmed" = "unconfirmed";
              if (e.settlement._tag === "Published") status = "published";
              else if (e.settlement._tag === "Failed") status = "failed";
              return index.update(articleId, { status });
            },
            UpdateRequested: (e) =>
              index
                .stage(articleId, e.content.title)
                .pipe(Effect.andThen(index.show(articleId, assetsShown(e.content)))),
            ArticleUpdated: () => index.settle(articleId, true),
            ChangeFailed: () => index.settle(articleId, false),
            ArticleUnpublished: () => index.update(articleId, { unpublished: true }),
            ArticleDeleted: () => index.remove(articleId),
          });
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
