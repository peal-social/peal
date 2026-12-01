import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { SiteCall, SiteChange, TakenFiles } from "../../src/Blogs/SiteAdapters.ts";
import type { SiteFile } from "../../src/Blogs/SiteFiles.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { image, socialAccountId, workspaceId } from "./support.ts";

// What the site adapters' tests share: an article with a cover and an
// image in its body, the files a site took kept per test, and the calls
// the blogs model's gate hands an adapter.

/** The files one social account's site took, in memory. */
export const takenFiles = () => {
  const kept = new Map<string, SiteFile>();
  const files: TakenFiles = {
    get: (assetId) => Effect.sync(() => Option.fromUndefinedOr(kept.get(assetId))),
    put: (assetId, file) => Effect.sync(() => void (kept.has(assetId) ? undefined : kept.set(assetId, file))),
  };
  return { files, kept };
};

/** An article of a title, its cover and one image in its body, published at once unless said. */
export const contentOf = (title: string, overrides: Partial<Content> = {}): Content => ({
  title,
  body: {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "A synthetic body & more." }] },
      { type: "image", attrs: { alt: "A synthetic pixel", assetId: image } },
    ],
  },
  excerpt: "A synthetic excerpt",
  tags: ["Synthetic"],
  categories: ["Notes & Tests"],
  coverId: image,
  siteStatus: "publish",
  ...overrides,
});

/** A call making or looking for an article's post, started now. */
export const siteCallOf = (platform: SitePlatform, secret: Secret, files: TakenFiles, content: Content, key: string) =>
  Effect.map(
    DateTime.now,
    (now): SiteCall => ({
      socialAccountId,
      workspaceId,
      platform,
      secret,
      files,
      articleId: ArticleId.make(`article-${key}`),
      content,
      idempotencyKey: key,
      startedAt: now,
      since: now,
      scheduledAt: null,
    }),
  );

/** A change of a post on the site. */
export const siteChangeOf = (platform: SitePlatform, secret: Secret, files: TakenFiles, platformPostId: string, content: Content | null): SiteChange => ({
  socialAccountId,
  workspaceId,
  platform,
  secret,
  files,
  platformPostId,
  content,
});
