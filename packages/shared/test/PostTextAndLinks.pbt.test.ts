import { describe, expect, it } from "bun:test";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { allSocialPlatforms } from "../src/Platforms.ts";
import { measureText, validatePostPart, xLinksIn } from "../src/PostText.ts";

const tokenGen = gen.constantFrom(
  "hello",
  "world",
  "🚀",
  "👩🏽‍💻",
  "日本語",
  "https://peal.social/docs",
  "http://example.com/a?b=1&c=2",
  "peal.social",
  "localhost:3000",
  "#PealV2",
  "@peal_social",
  " ",
  "\n",
  ".",
  "!",
  "(",
  ")",
);

const postTextGen = gen
  .array(tokenGen, { maxLength: 14, minLength: 0 })
  .map((parts) => parts.join(""));

describe("PostText & media validation property-based invariants (@anomaly/tear)", () => {
  propTest(
    "measureText units stay non-negative, finite, and respect UTF/code-point ordering",
    property(postTextGen, (text) => {
      const graphemes = measureText(text, "graphemes");
      const codePoints = measureText(text, "codePoints");
      const utf8 = measureText(text, "utf8Bytes");
      const utf16 = measureText(text, "utf16Units");
      const emojiBytes = measureText(text, "emojiBytes");
      const weighted = measureText(text, "weighted");

      for (const value of [graphemes, codePoints, utf8, utf16, emojiBytes, weighted]) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      }

      expect(graphemes).toBeLessThanOrEqual(codePoints);
      expect(codePoints).toBeLessThanOrEqual(utf8);
      expect(codePoints).toBeLessThanOrEqual(utf16);
      expect(emojiBytes).toBeLessThanOrEqual(utf8);
    }),
  );

  propTest(
    "xLinksIn returns valid, in-bounds, ordered non-overlapping spans",
    property(postTextGen, (text) => {
      const links = xLinksIn(text);
      let prevEnd = 0;

      for (const link of links) {
        expect(link.start).toBeGreaterThanOrEqual(prevEnd);
        expect(link.end).toBeGreaterThan(link.start);
        expect(link.end).toBeLessThanOrEqual(text.length);
        expect(text.slice(link.start, link.end)).toBe(link.url);
        prevEnd = link.end;
      }
    }),
  );

  propTest(
    "validatePostPart never throws across all 8 platforms and arbitrary text inputs",
    property(
      gen.record({
        platform: gen.constantFrom(...allSocialPlatforms),
        text: postTextGen,
      }),
      ({ platform, text }) => {
        const issues = validatePostPart(platform, text, []);
        expect(Array.isArray(issues)).toBe(true);
      },
    ),
  );

  it("enforces maxPixels and sideRange media dimension limits (BUG-030)", () => {
    const oversizedLinkedIn = validatePostPart("linkedin", "High-res slide", [
      { byteSize: 500_000, contentType: "image/jpeg", height: 7000, width: 7000 },
    ]);
    expect(oversizedLinkedIn.map((issue) => issue.code)).toContain("dimensions_out_of_range");

    const okLinkedIn = validatePostPart("linkedin", "Standard slide", [
      { byteSize: 500_000, contentType: "image/jpeg", height: 1080, width: 1920 },
    ]);
    expect(okLinkedIn).toEqual([]);

    const tinyTikTokVideo = validatePostPart("tiktok", "Clip", [
      { byteSize: 500_000, contentType: "video/mp4", durationMs: 10_000, height: 240, width: 240 },
    ]);
    expect(tinyTikTokVideo.map((issue) => issue.code)).toContain("dimensions_out_of_range");

    const hugeTikTokVideo = validatePostPart("tiktok", "Clip", [
      {
        byteSize: 500_000,
        contentType: "video/mp4",
        durationMs: 10_000,
        height: 5000,
        width: 1080,
      },
    ]);
    expect(hugeTikTokVideo.map((issue) => issue.code)).toContain("dimensions_out_of_range");

    const okTikTokVideo = validatePostPart("tiktok", "Clip", [
      {
        byteSize: 500_000,
        contentType: "video/mp4",
        durationMs: 10_000,
        height: 1920,
        width: 1080,
      },
    ]);
    expect(okTikTokVideo).toEqual([]);
  });
});
