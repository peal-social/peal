import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { Article } from "../src/Article/Article.aggregate.ts";
import { ArticleId } from "../src/Article/Article.id.ts";
import { MemoryArticleIndex } from "../src/Article/ArticleIndex.ts";
import type { Content } from "../src/Article/Content.ts";
import { ArticleCreated } from "../src/Article/CreateArticle.command.ts";
import { ArticleScheduled } from "../src/Article/ScheduleArticle.command.ts";
import type { SitePlatform } from "../src/Article/SiteRules.ts";
import { PublishingStarted } from "../src/Article/StartPublishing.command.ts";
import { Blogs, BlogsHandlers } from "../src/Blogs.model.ts";
import {
  type ClearanceAnswer,
  CurrentClearance,
  type HeldFile,
} from "../src/Clearance/Clearance.context.ts";
import { Media } from "../src/Clearance/Media.external.ts";
import { SiteSocialAccount } from "../src/Clearance/SiteSocialAccount.context.ts";
import type { Schedule } from "../src/Schedule/Schedule.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";
import { Plan } from "../src/Send/Plan.external.ts";
import { roundIdOf } from "../src/Send/Round.id.ts";
import { Site } from "../src/Send/Site.external.ts";

// Synthetic ids and text only.

/** What the articles told the workspace's endpoints, in order: read it right after a story, emptied by none. */
export const told: Array<Fact> = [];

export const story = Story.make(Blogs, {
  layer: BlogsHandlers.pipe(
    Layer.provide(MemoryArticleIndex),
    Layer.provide(
      Layer.succeed(
        Announcements,
        Announcements.of({ announce: (fact) => Effect.sync(() => void told.push(fact)) }),
      ),
    ),
  ),
  stub: [Site, Plan, Media],
});

export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const articleId = ArticleId.make("article-1");
export const article = Article.ref(articleId);
export const otherId = ArticleId.make("article-2");
export const other = Article.ref(otherId);
export const author = UserId.make("user-of-ws-1");
export const blog = SocialAccountId.make("social-account-blog");
export const paris = TimeZone.make("Europe/Paris");

export const cover = MediaAssetId.make("asset-cover");
export const figure = MediaAssetId.make("asset-figure");

export const at = (iso: string) => DateTime.makeUnsafe(iso);
export const scheduleAt = (iso: string): Schedule => ({ at: at(iso), timeZone: paris });

export const hello: Content = {
  title: "Hello from a synthetic workspace",
  body: {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "A synthetic body." }] }],
  },
  excerpt: null,
  tags: ["synthetic"],
  categories: [],
  coverId: null,
  siteStatus: "publish",
};

/** The same article with a cover and an image in its body. */
export const illustrated: Content = {
  ...hello,
  coverId: cover,
  body: {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "A synthetic body." }] },
      { type: "image", attrs: { alt: "A synthetic figure", assetId: figure } },
    ],
  },
};

export const writer = [
  "post:read",
  "post:create",
  "post:update",
  "post:delete",
  "post:schedule",
  "post:publish",
];

export const as = (
  permissions: ReadonlyArray<string> = writer,
  userId = "user-of-ws-1",
  via?: Credential,
) => Story.provide(CurrentActor, member(ws, permissions, userId, via));

export const site = (platform: SitePlatform = "wordpress", workspaceId = ws) =>
  Story.provide(SiteSocialAccount, { _tag: "Found", workspaceId, platform });

export const images = (...assetIds: ReadonlyArray<MediaAssetId>): ReadonlyArray<HeldFile> =>
  assetIds.map((assetId) => ({ assetId, answer: "image" }));

export const cleared = (answer: Partial<ClearanceAnswer> = {}) =>
  Story.provide(CurrentClearance, {
    approvalRequired: false,
    overPlan: false,
    files: [],
    ...answer,
  });

export const created = (content: Content = hello, platform: SitePlatform = "wordpress") =>
  ArticleCreated.make({
    workspaceId: ws,
    socialAccountId: blog,
    platform,
    authorId: author,
    content,
  });

export const scheduled = (
  iso: string,
  revision = 1,
  round = 0,
  held: ReadonlyArray<MediaAssetId> = [],
) => ArticleScheduled.make({ schedule: scheduleAt(iso), sendAt: at(iso), revision, round, held });

export const started = (iso: string, revision = 1, round = 0) =>
  PublishingStarted.make({ revision, round, dueAt: at(iso) });

export const roundOf = (n = 0, id = articleId) => roundIdOf(id, n);

/** A member command's reply. */
export const standing = (
  status: "Draft" | "Scheduled" | "Publishing" | "Published" | "Failed" | "Unconfirmed" | "Deleted",
  revision: number,
  round = 0,
) => Story.replied({ status, revision, round });
