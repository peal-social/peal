import { defineMeta } from "blume";

// Posts group inside PealCreative. Shared order across EN and FR;
// fr/peal-creative/posts/meta.ts sets the French title.
export const shared = {
  directory: "none",
  display: "flat",
  pages: [
    "index",
    "schedule",
    "queues",
    "organise",
    "review",
    "published",
    "assistant",
  ],
  title: "Posts",
} as const;

export default defineMeta(shared);
