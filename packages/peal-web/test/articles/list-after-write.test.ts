import { describe, expect, it } from "@effect/vitest";

import { listOptionsOf, receiptOf } from "#articles/api.ts";

// The articles' list is a projection the blogs model writes a moment after
// a command (its ledger batches for up to a second): a blog opened right
// after an article was saved read the list before it held the article, and
// showed "No articles yet" (the end-to-end run's blogs journey). Its first
// page now waits for the last command this tab sent.
describe("a page of the articles' list", () => {
  it("waits, on its first page, for what this tab wrote last", () => {
    const written = { stream: "Article/art_1", version: 1 };

    expect(listOptionsOf("ws_1", undefined, written)).toStrictEqual({
      atLeast: written,
      headers: { "peal-workspace": "ws_1" },
      take: 100,
    });
  });

  it("waits for nothing when this tab wrote nothing, nor past its first page", () => {
    expect([
      listOptionsOf("ws_1", undefined, null),
      listOptionsOf("ws_1", "cursor", { stream: "Article/art_1", version: 1 }),
    ]).toStrictEqual([
      { headers: { "peal-workspace": "ws_1" }, take: 100 },
      { after: "cursor", headers: { "peal-workspace": "ws_1" }, take: 100 },
    ]);
  });

  it("keeps a command's stream and version alone as the receipt", () => {
    const answer = { reply: { articleId: "art_1" }, stream: "s", version: 3 };

    expect(receiptOf(answer)).toStrictEqual({ stream: "s", version: 3 });
  });
});
