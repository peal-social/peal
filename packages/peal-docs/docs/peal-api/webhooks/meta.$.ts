import { defineMeta } from "blume";

const shared = {
  icon: "webhook",
  pages: ["index", "events"],
  title: "Webhooks",
} as const;

export default defineMeta(shared);
