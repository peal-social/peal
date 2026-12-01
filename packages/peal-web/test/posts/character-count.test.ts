import { describe, expect, it } from "@effect/vitest";
import { partRulesFor } from "peal-domain-publishing/Rules/PostText";

import { fitOn, fits } from "#posts/character-count.ts";

describe(fitOn, () => {
  it("counts Bluesky in graphemes and bytes, showing the closest limit", () => {
    const fit = fitOn("bluesky", "👨‍👩‍👧".repeat(10), 0);

    expect(fit.counts).toStrictEqual([
      { length: 10, maximum: 300, remaining: 290, unit: "graphemes" },
      { length: 180, maximum: 3000, remaining: 2820, unit: "utf8Bytes" },
    ]);
    expect(fit.tightest?.unit).toBe("graphemes");

    const heavy = fitOn("bluesky", "👨‍👩‍👧".repeat(200), 0);

    expect(heavy.tightest).toStrictEqual({
      length: 3600,
      maximum: 3000,
      remaining: -600,
      unit: "utf8Bytes",
    });
    expect(fits(heavy)).toBeFalsy();
  });

  it("weighs X, a link counting 23", () => {
    const link = `https://example.com/${"path/".repeat(40)}`;
    const fit = fitOn("x", `Read ${link}`, 0);

    expect(fit.tightest).toStrictEqual({
      length: 28,
      maximum: 280,
      remaining: 252,
      unit: "weighted",
    });
    expect(fits(fitOn("x", "日".repeat(141), 0))).toBeFalsy();
    expect(fits(fitOn("x", "日".repeat(140), 0))).toBeTruthy();
  });

  it("weighs a domain without a scheme as a link on X, as X does", () => {
    expect(fitOn("x", "Read peal.social now", 0).tightest?.length).toBe(32);
    expect(fits(fitOn("x", `${"x".repeat(256)} peal.social`, 0))).toBeTruthy();
    expect(fits(fitOn("x", `${"x".repeat(257)} peal.social`, 0))).toBeFalsy();
  });

  it("counts a Threads emoji by its UTF-8 bytes, as Threads does", () => {
    expect(
      fitOn("threads", `${"a".repeat(480)}${"😀".repeat(5)}`, 0).tightest
    ).toStrictEqual({
      length: 500,
      maximum: 500,
      remaining: 0,
      unit: "emojiBytes",
    });
    expect(
      fits(fitOn("threads", `${"a".repeat(481)}${"😀".repeat(5)}`, 0))
    ).toBeFalsy();
  });

  it("takes 5 different links on Threads", () => {
    const links = Array.from(
      { length: 6 },
      (_, index) => `https://example.com/${index}`
    );

    expect(fits(fitOn("threads", links.slice(0, 5).join(" "), 0))).toBeTruthy();
    expect(fitOn("threads", links.join(" "), 0).problems).toStrictEqual([
      { _tag: "tooManyLinks", count: 6, maximum: 5 },
    ]);
  });

  it("asks Instagram for media, and counts its tags", () => {
    const tags = Array.from({ length: 31 }, (_, index) => `#tag${index}`);

    expect(fitOn("instagram", tags.join(" "), 0).problems).toStrictEqual([
      { _tag: "mediaRequired" },
      { _tag: "tooManyHashtags", count: 31, maximum: 30 },
    ]);
    expect(fits(fitOn("instagram", "A caption", 1))).toBeTruthy();
  });

  it("counts a YouTube description in bytes, and refuses < and >", () => {
    expect(fitOn("youtube", "é".repeat(2500), 1).tightest).toStrictEqual({
      length: 5000,
      maximum: 5000,
      remaining: 0,
      unit: "utf8Bytes",
    });
    expect(fitOn("youtube", "1 < 2", 1).problems).toStrictEqual([
      { _tag: "forbiddenCharacters", characters: ["<"] },
    ]);
    expect(fitOn("youtube", "A description", 0).problems).toStrictEqual([
      { _tag: "mediaRequired" },
    ]);
    expect(fits(fitOn("youtube", "A description", 1))).toBeTruthy();
  });

  it("flags an empty post, and too many images", () => {
    expect(fitOn("mastodon", "  ", 0).problems).toStrictEqual([
      { _tag: "empty" },
    ]);
    expect(fitOn("mastodon", "Hi", 5).problems).toStrictEqual([
      { _tag: "tooManyMedia", count: 5, maximum: 4 },
    ]);
  });

  it("counts a Mastodon content warning with the text, as Mastodon does", () => {
    const warned = {
      contentWarning: "a".repeat(100),
      platform: "mastodon",
    } as const;

    expect(fits(fitOn("mastodon", "b".repeat(400), 0, warned))).toBeTruthy();
    expect(
      fitOn("mastodon", "b".repeat(401), 0, warned).tightest
    ).toStrictEqual({
      length: 501,
      maximum: 500,
      remaining: -1,
      unit: "codePoints",
    });
    expect(fits(fitOn("mastodon", "b".repeat(401), 0))).toBeTruthy();
  });

  it("counts TikTok's caption in UTF-16 code units, and asks for media", () => {
    const fit = fitOn("tiktok", "👍".repeat(1100), 0);

    expect(fit.tightest).toStrictEqual({
      length: 2200,
      maximum: 2200,
      remaining: 0,
      unit: "utf16Units",
    });
    expect(fit.problems).toStrictEqual([{ _tag: "mediaRequired" }]);
  });

  it("holds a Pin's description to 800 characters, with an image or a video", () => {
    const fit = fitOn("pinterest", "é".repeat(801), 0);

    expect(fit.tightest).toStrictEqual({
      length: 801,
      maximum: 800,
      remaining: -1,
      unit: "codePoints",
    });
    expect(fit.problems).toContainEqual({ _tag: "mediaRequired" });
    expect(fits(fitOn("pinterest", "é".repeat(800), 1))).toBeTruthy();
  });

  it("holds a Spotlight's description to 160 UTF-16 code units, and asks for a video", () => {
    const fit = fitOn("snapchat", "👻".repeat(81), 0);

    expect(fit.tightest).toStrictEqual({
      length: 162,
      maximum: 160,
      remaining: -2,
      unit: "utf16Units",
    });
    expect(fit.problems).toContainEqual({ _tag: "mediaRequired" });
    expect(fits(fitOn("snapchat", "a".repeat(160), 1))).toBeTruthy();
  });
});

describe("a chat's count", () => {
  it("holds a Telegram caption to 1,024, a text alone to 4,096", () => {
    const caption = fitOn("telegram", "a".repeat(1025), 1);
    const alone = fitOn("telegram", "a".repeat(1025), 0);

    expect(caption.tightest).toStrictEqual({
      length: 1025,
      maximum: 1024,
      remaining: -1,
      unit: "utf16Units",
    });
    expect(fits(caption)).toBeFalsy();
    expect(alone.tightest?.maximum).toBe(4096);
    expect(fits(alone)).toBeTruthy();
  });

  it("counts an emoji as two on Discord, up to 2,000", () => {
    expect(
      fitOn("discord", "\u{1F600}".repeat(1000), 0).tightest
    ).toStrictEqual({
      length: 2000,
      maximum: 2000,
      remaining: 0,
      unit: "utf16Units",
    });
  });

  it("counts Slack's text as sent, & as five, up to 4,000 alone and 3,000 with images", () => {
    expect(fitOn("slack", "&".repeat(800), 0).tightest).toStrictEqual({
      length: 4000,
      maximum: 4000,
      remaining: 0,
      unit: "escapedUtf16Units",
    });
    expect(fitOn("slack", "<!here>", 1).tightest).toStrictEqual({
      length: "&lt;!here&gt;".length,
      maximum: 3000,
      remaining: 3000 - "&lt;!here&gt;".length,
      unit: "escapedUtf16Units",
    });
  });
});

describe("the text of a story", () => {
  const story = { format: "story", platform: "instagram" } as const;

  it("is neither counted nor checked, and said not to be sent", () => {
    const fit = fitOn("instagram", "#a ".repeat(2000), 1, story);

    expect(fit.counts).toStrictEqual([]);
    expect(fit.tightest).toBeUndefined();
    expect(fit.problems).toStrictEqual([]);
    expect(fit.textNotSent).toBeTruthy();
    expect(fitOn("instagram", "", 1, story).textNotSent).toBeFalsy();
  });

  it("takes one file", () => {
    expect(fitOn("instagram", "", 2, story).problems).toStrictEqual([
      { _tag: "tooManyMedia", count: 2, maximum: 1 },
    ]);
    expect(fitOn("instagram", "A caption", 1).textNotSent).toBeFalsy();
  });
});

describe("a first comment's count", () => {
  it("follows the comment's rules: text alone, no file needed", () => {
    const fit = fitOn(
      "instagram",
      "The link is here",
      0,
      undefined,
      partRulesFor("instagram")
    );

    expect(fit.problems).toStrictEqual([]);
    expect(
      fitOn("instagram", "With a file", 1, undefined, partRulesFor("instagram"))
        .problems
    ).toStrictEqual([{ _tag: "tooManyMedia", count: 1, maximum: 0 }]);
  });
});
