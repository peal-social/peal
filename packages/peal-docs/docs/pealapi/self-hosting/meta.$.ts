import { defineMeta } from "blume";

export const shared = {
  icon: "server",
  pages: [
    "index",
    "database",
    "email",
    "storage",
    "platforms",
    "assistant",
    "ads",
    "options",
    "single-sign-on",
    "privacy",
    "monitoring",
    "staff",
    "environment-variables",
  ],
  title: "Self-hosting",
} as const;

export default defineMeta(shared);
