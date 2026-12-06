import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Announcing, AnnouncingLive } from "./Article/Announcing.policy.ts";
import { Article } from "./Article/Article.aggregate.ts";
import { ArticleLedger, ArticleLedgerLive } from "./Article/ArticleLedger.projection.ts";
import { ArticleSnapshot, ArticleSnapshotLive } from "./Article/ArticleSnapshot.query.ts";
import { Details, DetailsLive } from "./Article/Details.view.ts";
import { DropArticle } from "./Article/DropArticle.rewrite.ts";
import { ForgetAuthor } from "./Article/ForgetAuthor.rewrite.ts";
import { List, ListLive } from "./Article/List.query.ts";
import { Outgoing } from "./Article/Outgoing.view.ts";
import { Release, ReleaseLive } from "./Article/Release.policy.ts";
import { Timing, TimingLive } from "./Article/Timing.policy.ts";
import { ChangeArticle, ChangeArticleLive } from "./Change/ChangeArticle.saga.ts";
import { Dispatch, DispatchLive } from "./Send/Dispatch.policy.ts";
import { Recording } from "./Send/Recording.decision.ts";
import { SendArticle, SendArticleLive } from "./Send/SendArticle.saga.ts";
import { SitePost } from "./Send/SitePost.aggregate.ts";

/**
 * Peal's blogs: articles, long-form pieces for a workspace's connected
 * websites (each a social account on a site platform), scheduled, sent once by
 * the call journal, then updated or unpublished on the site.
 */
export class Blogs extends Domain.Model(
  "Blogs",
  {
    aggregates: [Article, SitePost],
    decisions: [Recording],
    views: [Details, Outgoing],
    projections: [ArticleLedger],
    queries: [List, ArticleSnapshot],
    policies: [Timing, Dispatch, Release, Announcing],
    sagas: [SendArticle, ChangeArticle],
    rewrites: [DropArticle, ForgetAuthor],
  },
  {
    description:
      "Articles for a workspace's websites: their time, the calls that send each one once, and the changes of what is on the site.",
  },
) {}

/**
 * The policies, the sagas, the projection, the list and who may read the
 * guarded view. They require the `Site`, `Plan` and `Media` external
 * systems and the `ArticleIndex` store.
 */
export const BlogsHandlers = Layer.mergeAll(
  AnnouncingLive,
  DetailsLive,
  TimingLive,
  DispatchLive,
  ReleaseLive,
  SendArticleLive,
  ChangeArticleLive,
  ArticleLedgerLive,
  ArticleSnapshotLive,
  ListLive,
);
