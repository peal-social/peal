import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import type { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import type { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import type { Absent, Live, Unknown } from "peal-domain-blogs/Send/Call";
import type { MediaRejected } from "peal-domain-blogs/Send/MediaRejected.rejection";
import type { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import type { RateLimited } from "peal-domain-blogs/Send/RateLimited.rejection";
import type { TokenExpired } from "peal-domain-blogs/Send/TokenExpired.rejection";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Secret } from "../SocialAccounts/TokenVault.ts";
import type { SiteFile } from "./SiteFiles.ts";

/** How a site refuses a call, nothing having been made. */
export type Refusal = PlatformUnavailable | RateLimited | TokenExpired | MediaRejected | BadRequest;

/** The files this social account's site took, for the adapter to read before it uploads and write once it did. */
export interface TakenFiles {
  readonly get: (assetId: MediaAssetId) => Effect.Effect<Option.Option<SiteFile>>;
  readonly put: (assetId: MediaAssetId, file: SiteFile) => Effect.Effect<void>;
}

/** What the gate hands an adapter for one call: the token in force, what the article says, and the files the site took. */
export interface Granted {
  readonly socialAccountId: SocialAccountId;
  /** The social account's workspace: the media model delivers its files by it. */
  readonly workspaceId: WorkspaceId;
  readonly platform: SitePlatform;
  readonly secret: Secret;
  readonly files: TakenFiles;
}

/** One call making, or looking for, an article's post. */
export interface SiteCall extends Granted {
  readonly articleId: ArticleId;
  readonly content: Content;
  /** Shared by every run of the call: what the adapter derives anything it sends from. */
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
  /** Where a search starts. */
  readonly since: DateTime.Utc;
  /** The article's time, when it has one: a post the site publishes itself (`future`) is sent with it. */
  readonly scheduledAt: DateTime.Utc | null;
}

/** One change of the article's post on its site: `content` is the update's, null to unpublish. */
export interface SiteChange extends Granted {
  readonly platformPostId: string;
  readonly content: Content | null;
}

/**
 * One kind of website, as the server speaks to it, each call inside the
 * social account's gate (the `Site` external system's contract, in
 * `peal-domain-blogs/Send/Site.external.ts`):
 *
 * - `publish` sends the files the site has not taken (`files`), finds or
 *   makes its terms, then makes the post in one request, with the body
 *   written by `ArticleHtml.ts` or `ArticleMarkdown.ts`, never otherwise.
 *   A defect after that request left is read as unknown.
 * - `resume` never makes a post: it searches since `startedAt`, by title
 *   (or by body where the site rewrites titles). One found is `Live`
 *   `found`; several `Unknown` `severalOnSite`; none `Unknown`
 *   `interrupted`.
 * - `find` searches since `since`: `Live` `found`, `Absent`, or `Unknown`
 *   `severalOnSite`.
 * - `unpublish` and `update` change the post; both are safe to make twice.
 */
export interface SiteAdapter {
  readonly publish: (call: SiteCall) => Effect.Effect<Live | Unknown, Refusal>;
  readonly resume: (call: SiteCall) => Effect.Effect<Live | Unknown, Refusal>;
  readonly find: (call: SiteCall) => Effect.Effect<Live | Absent | Unknown, Refusal>;
  readonly unpublish: (call: SiteChange) => Effect.Effect<void, Refusal>;
  readonly update: (call: SiteChange) => Effect.Effect<void, Refusal>;
}

/**
 * The site adapters the server has, by platform. None of the four real
 * ones (WordPress, WordPress.com, DEV, Hashnode) is ported yet: a site
 * without one is unavailable, and nothing is sent. The fake site stands in
 * for one in tests and the local entry.
 */
export class SiteAdapters extends Context.Service<
  SiteAdapters,
  { readonly of: (platform: SitePlatform) => SiteAdapter | undefined }
>()("Peal/Blogs/SiteAdapters") {}

/** The registry with these adapters. */
export const siteAdaptersOf = (adapters: Partial<Record<SitePlatform, SiteAdapter>>) =>
  Layer.succeed(SiteAdapters, { of: (platform) => adapters[platform] });

/** No adapter at all: what a server runs until the sites are ported. */
export const NoSites = siteAdaptersOf({});
