import * as Schema from "effect/Schema";

// From packages/peal-server/src/shared/domain/platform.ts and
// analytics/domain/counted-platforms.ts on main. The social accounts model keeps
// its own copy of the list: models share no code but `shared`.

/**
 * The social networks and chats a tracked social account lives on. Only social
 * social accounts reach analytics: websites take articles, which have no metrics
 * here.
 */
export const Platform = Schema.Literals([
  "x",
  "linkedin",
  "bluesky",
  "mastodon",
  "threads",
  "instagram",
  "facebook",
  "tiktok",
  "youtube",
  "pinterest",
  "googleBusiness",
  "discord",
  "telegram",
  "slack",
  "snapchat",
]);
export type Platform = typeof Platform.Type;

/**
 * The platforms Peal reads a post's metrics on. A post anywhere else is
 * tracked until its first refresh, which the reader answers `unsupported`,
 * and the reports leave it out. A platform that gains a reader joins this
 * list in the same change, or it is never asked. On LinkedIn, only a
 * company page's posts are read; on X, only where the operator turned its
 * reads on, which X bills.
 */
export const countedPlatforms: ReadonlyArray<Platform> = [
  "mastodon",
  "bluesky",
  "tiktok",
  "youtube",
  "instagram",
  "pinterest",
  "linkedin",
  "facebook",
  "threads",
  "x",
  "snapchat",
];
