import { defineMeta } from "blume";

// Platforms subgroup under Channels: 15 publishing platforms, WhatsApp
// (inbox-only), and 4 blog/website platforms.
export const shared = {
  icon: "layout-grid",
  pages: [
    "index",
    "mastodon",
    "bluesky",
    "threads",
    "x",
    "linkedin",
    "facebook",
    "instagram",
    "tiktok",
    "youtube",
    "pinterest",
    "snapchat",
    "google-business",
    "discord",
    "telegram",
    "slack",
    "whatsapp",
    "wordpress",
    "wordpress-com",
    "devto",
    "hashnode",
  ],
  title: "Platforms",
} as const;

export default defineMeta(shared);
