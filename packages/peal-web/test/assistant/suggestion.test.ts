import { describe, expect, it } from "@effect/vitest";
import {
  acceptedText,
  shortenablePlatforms,
  shortenAction,
  writeAction,
  writablePlatforms,
} from "#assistant/suggestion.ts";

describe(acceptedText, () => {
  it("adds hashtags on a line of their own", () => {
    expect(
      acceptedText("Our spring sale.\n", {
        _tag: "hashtags",
        hashtags: ["#spring", "#sale"],
      }),
    ).toBe("Our spring sale.\n\n#spring #sale");
  });

  it("gives the hashtags alone to an empty text", () => {
    expect(acceptedText("  ", { _tag: "hashtags", hashtags: ["#spring"] })).toBe("#spring");
  });
});

describe(shortenablePlatforms, () => {
  it("offers the platforms of the post's channels that have a limit", () => {
    expect(shortenablePlatforms(["x", "pinterest", "x", "bluesky"])).toStrictEqual([
      "x",
      "bluesky",
      "pinterest",
    ]);
  });
});

describe(writablePlatforms, () => {
  it("offers the post's platforms whose text limit is short", () => {
    expect(writablePlatforms(["linkedin", "threads", "x", "pinterest", "x"])).toStrictEqual([
      "x",
      "threads",
    ]);
  });
});

describe("the actions for a post that shows media", () => {
  it("asks for the platform's caption limit", () => {
    expect(shortenAction("telegram", true)).toStrictEqual({
      _tag: "shorten",
      media: true,
      platform: "telegram",
    });
    expect(shortenAction("telegram", false)).toStrictEqual({
      _tag: "shorten",
      platform: "telegram",
    });
    expect(writeAction({ platform: "telegram", tone: null }, true)).toStrictEqual({
      _tag: "write",
      media: true,
      platform: "telegram",
    });
    // No platform, no limit: media changes nothing.
    expect(writeAction({ platform: null, tone: null }, true)).toStrictEqual({
      _tag: "write",
    });
  });
});
