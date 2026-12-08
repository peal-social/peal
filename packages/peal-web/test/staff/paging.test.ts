import { describe, expect, it } from "@effect/vitest";
import { afterOf, nextPageHref, offsetOfCursor, queryOf } from "#staff/paging.ts";

describe("the console's lists", () => {
  it("reads a search's text, trimmed, and nothing for blank or repeated parameters", () => {
    expect(queryOf("  abc1234 ")).toBe("abc1234");
    expect(queryOf("   ")).toBeUndefined();
    expect(queryOf(["a", "b"])).toBeUndefined();
    expect(queryOf("x".repeat(201))).toBeUndefined();
  });

  it("reads a page's cursor, as the models write them, and nothing else", () => {
    expect(afterOf("eyJhdCI6MSwiaWQiOiJ4In0")).toBe("eyJhdCI6MSwiaWQiOiJ4In0");
    expect(afterOf(undefined)).toBeUndefined();
    expect(afterOf("a b")).toBeUndefined();
  });

  it("links the next page, keeping the page's own parameters", () => {
    expect(
      nextPageHref("/admin/workspaces/ws_1", "abc", {
        answer: undefined,
        status: "failed",
      }),
    ).toBe("/admin/workspaces/ws_1?status=failed&after=abc");
  });

  it("parses non-negative integer offsets from the after parameter and defaults others to 0", () => {
    expect(offsetOfCursor("30")).toBe(30);
    expect(offsetOfCursor("0")).toBe(0);
    expect(offsetOfCursor(undefined)).toBe(0);
    expect(offsetOfCursor("not-a-number")).toBe(0);
    expect(offsetOfCursor("-10")).toBe(0);
  });
});
