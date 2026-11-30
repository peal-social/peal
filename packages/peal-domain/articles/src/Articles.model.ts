import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Article } from "./Article/Article.aggregate.ts";
import { Details, DetailsLive } from "./Article/Details.view.ts";
import { DropArticle } from "./Article/DropArticle.rewrite.ts";
import { ForgetAuthor } from "./Article/ForgetAuthor.rewrite.ts";
import { Outgoing } from "./Article/Outgoing.view.ts";
import { Release, ReleaseLive } from "./Article/Release.policy.ts";
import { Timing, TimingLive } from "./Article/Timing.policy.ts";
import { ChangeArticle, ChangeArticleLive } from "./Change/ChangeArticle.saga.ts";
import { Dispatch, DispatchLive } from "./Send/Dispatch.policy.ts";
import { Recording } from "./Send/Recording.decision.ts";
import { SendArticle, SendArticleLive } from "./Send/SendArticle.saga.ts";
import { SitePost } from "./Send/SitePost.aggregate.ts";

/**
 * Peal's articles: long-form pieces for a workspace's connected websites,
 * scheduled, sent once by the call journal, then updated or unpublished on
 * the site.
 */
export class Articles extends Domain.Model(
  "Articles",
  {
    aggregates: [Article, SitePost],
    decisions: [Recording],
    views: [Details, Outgoing],
    policies: [Timing, Dispatch, Release],
    sagas: [SendArticle, ChangeArticle],
    rewrites: [DropArticle, ForgetAuthor],
  },
  {
    description:
      "Articles for a workspace's websites: their time, the calls that send each one once, and the changes of what is on the site.",
  },
) {}

/**
 * The policies, the sagas and who may read the guarded view. They require
 * the `Site`, `Plan` and `Media` external systems.
 */
export const ArticlesHandlers = Layer.mergeAll(DetailsLive, TimingLive, DispatchLive, ReleaseLive, SendArticleLive, ChangeArticleLive);
