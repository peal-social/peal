import { defineMeta } from "blume";

export const shared = {
  icon: "square-pen",
  pages: ["index", "queues"],
  title: "Posting & queues",
} as const;

export default defineMeta(shared);
