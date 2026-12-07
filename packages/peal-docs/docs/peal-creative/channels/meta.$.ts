import { defineMeta } from "blume";

// Channels group inside PealCreative. Shared order across EN and FR;
// fr/peal-creative/channels/meta.ts sets the French title.
export const shared = {
  directory: "none",
  display: "flat",
  pages: ["index", "websites", "platforms"],
  title: "Channels",
} as const;

export default defineMeta(shared);
