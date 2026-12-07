import { Schema } from "effect";

/**
 * The social networks a channel can connect to. The server's list
 * (src/channels/domain/platform.ts) is the source; a test keeps the two equal.
 */
export const PlatformSchema = Schema.Literals([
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
]).annotate({
  description: "A social network a channel connects to.",
  identifier: "Platform",
});

export type Platform = typeof PlatformSchema.Type;

/** Every platform supported in the inbox direct messaging API (social platforms plus messaging-only platforms). */
export const InboxPlatformSchema = Schema.Literals([
  ...PlatformSchema.literals,
  "whatsapp",
]).annotate({
  description: "A social or business messaging platform supported by the inbox API.",
  identifier: "InboxPlatform",
});

/**
 * The chats a channel posts to, connected with a secret the member pastes
 * (`connectChat`) rather than a sign-in: `discord`, a Discord channel by
 * its webhook's address; `telegram`, a Telegram channel or group by the
 * member's own bot and the chat. The server's list is the source; a test
 * keeps the two equal.
 */
export const ChatPlatformSchema = Schema.Literals(["discord", "telegram"]).annotate({
  description: "A chat a channel posts to, connected with a secret.",
  identifier: "ChatPlatform",
});

/**
 * The websites a channel can publish articles to: `wordpress`, a WordPress
 * site of its own, reached with an application password; `devto`, an
 * account on DEV (dev.to), reached with the member's API key; `hashnode`,
 * a publication on Hashnode, reached with the member's personal access
 * token (Hashnode's API needs its Pro plan on the publication);
 * `wordpressCom`, a site on WordPress.com, signed in to there. The
 * server's list (src/shared/domain/platform.ts) is the source; a test
 * keeps the two equal.
 */
export const SitePlatformSchema = Schema.Literals([
  "wordpress",
  "devto",
  "hashnode",
  "wordpressCom",
]).annotate({
  description: "A kind of website a channel publishes articles to.",
  identifier: "SitePlatform",
});

/**
 * What a channel connects to: a social network, whose channels take posts,
 * or a website, whose channels take articles.
 */
export const ChannelPlatformSchema = Schema.Literals([
  ...PlatformSchema.literals,
  "whatsapp",
  ...SitePlatformSchema.literals,
]).annotate({
  description: "What a channel connects to: a social network (posts) or a website (articles).",
  identifier: "ChannelPlatform",
});

export type ChannelPlatform = typeof ChannelPlatformSchema.Type;
