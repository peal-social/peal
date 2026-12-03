import { describe, expect, it } from "@effect/vitest";
import { rulesOnShelf } from "#recycling/rules.ts";

// Synthetic ids only.

describe("the rules the recycling page lists", () => {
  it("lists those that go on, then those that ended", () => {
    expect(rulesOnShelf({ endedRecyclingRule: ["r-2"], recyclingRule: ["r-1"] })).toStrictEqual([
      "r-1",
      "r-2",
    ]);
    expect(rulesOnShelf(null)).toStrictEqual([]);
  });
});
