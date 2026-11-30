import * as Schema from "effect/Schema";

// The social accounts model keeps its own copy (`SocialPlatform`): a model never
// imports another, so each names the platforms it speaks of.

/**
 * The social networks and chats a post goes out on: each social account a post
 * targets is on one, and the platform's rules (`PostText.ts`) and options
 * (`TargetOptions.ts`) are its own.
 */
export const PlatformName = Schema.Literals([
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
export type PlatformName = typeof PlatformName.Type;

/**
 * Which of Peal's sign-ins a social account came through, where its platform has
 * several and the rules differ by it: a LinkedIn company page takes first
 * comments, a member's profile none. Null elsewhere.
 */
export const Login = Schema.Literals([
  "instagramLogin",
  "facebookLogin",
  "unifiedLogin",
  "linkedinProfile",
  "linkedinPage",
]);
export type Login = typeof Login.Type;
