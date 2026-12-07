import { defineMeta } from "blume";

export const shared = {
  icon: "webhook",
  pages: ["index", "events"],
  title: "Webhooks",
} as const;

export default defineMeta(shared);
