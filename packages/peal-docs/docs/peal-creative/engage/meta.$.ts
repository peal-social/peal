import { defineMeta } from "blume";

// Engage group inside PealCreative. Shared order across EN and FR;
// fr/peal-creative/engage/meta.ts sets the French title.
export const shared = {
  directory: "none",
  display: "flat",
  pages: ["inbox", "analytics", "ads", "boosts"],
  title: "Engage",
} as const;

export default defineMeta(shared);
