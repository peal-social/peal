import { defineMeta } from "blume";

// Settings / Workspace group inside PealCreative. Shared order across EN and FR;
// fr/peal-creative/workspace/meta.ts sets the French title.
export const shared = {
  directory: "none",
  display: "flat",
  pages: ["index", "account", "notifications", "billing"],
  title: "Settings",
} as const;

export default defineMeta(shared);
