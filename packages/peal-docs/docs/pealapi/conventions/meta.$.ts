import { defineMeta } from "blume";

export const shared = {
  icon: "book-open",
  pages: ["index", "idempotency", "errors"],
  title: "API conventions",
} as const;

export default defineMeta(shared);
