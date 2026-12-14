import { Component } from "effect/ui";

/**
 * Single shared lazy loader for `RichEditor` so `@tiptap/core` and
 * `@tiptap/starter-kit` stay out of the initial bundle and every screen
 * (`Posts`, `Blogs`) shares one dynamic chunk.
 */
export const LazyRichEditor = Component.lazy("RichEditor", () =>
  import("#editor/RichEditor").then((module) => module.RichEditor),
);
