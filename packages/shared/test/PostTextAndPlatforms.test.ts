import { describe, expect, it } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { allSocialPlatforms } from "../src/Platforms.ts";
import {
  countHashtags,
  countLinks,
  countMentions,
  hasXLink,
  measureText,
  platformRules,
  rulesFor,
  validatePostPart,
  weightedLinkLength,
} from "../src/PostText.ts";
import { TargetOptionsSchema } from "../src/TargetOptions.ts";

describe("8 V1 social platforms", () => {
  it("defines exact rules for all 8 V1 platforms", () => {
    expect(Object.keys(platformRules).toSorted()).toEqual([...allSocialPlatforms].toSorted());
    expect(allSocialPlatforms).toHaveLength(8);
  });

  it("counts X weighted text accurately and detects outbound links for cost guardrails", () => {
    const longUrl = "https://peal.social/docs/platform-specs/x-api-link-pricing-2026";
    const text = `Ship faster with ${longUrl}`;

    expect(measureText(text, "weighted")).toBe("Ship faster with ".length + weightedLinkLength);
    expect(hasXLink(text)).toBe(true);
    expect(hasXLink("Check peal.social today")).toBe(true);
    expect(hasXLink("Running locally on localhost:3001")).toBe(false);
    expect(countLinks("https://peal.social and https://peal.social")).toBe(1);
  });

  it("counts hashtags, mentions, graphemes, emojiBytes, and forbids < > on YouTube", () => {
    expect(countHashtags("Launching #PealV2 #SocialMedia #123")).toBe(2);
    expect(countMentions("Shoutout @peal_social and user@example.com")).toBe(1);
    expect(measureText("👩🏽‍💻", "graphemes")).toBe(1);
    expect(measureText("🚀", "emojiBytes")).toBe(4);

    const ytIssues = validatePostPart("youtube", "Release <v2>", [
      { byteSize: 1024, contentType: "video/mp4" },
    ]);

    expect(ytIssues.map((issue) => issue.code)).toContain("forbidden_character");
  });

  it("switches Instagram rules between feed and story formats", () => {
    const storyOptions = { format: "story" as const, platform: "instagram" as const };
    const storyRules = rulesFor("instagram", storyOptions);

    expect(storyRules.sendsText).toBe(false);
    expect(storyRules.maxMedia).toBe(1);

    // A 9:16 vertical JPEG (1080x1920, ratio 0.5625) is rejected on feed (min 0.8) but accepted on Story (min 0.1).
    const verticalPhoto = {
      byteSize: 200_000,
      contentType: "image/jpeg" as const,
      height: 1920,
      width: 1080,
    };

    const feedIssues = validatePostPart("instagram", "Feed caption", [verticalPhoto]);
    const storyIssues = validatePostPart(
      "instagram",
      "Ignored story caption",
      [verticalPhoto],
      storyOptions,
    );

    expect(feedIssues.map((issue) => issue.code)).toContain("aspect_ratio_out_of_range");
    expect(storyIssues).toEqual([]);
  });

  it("enforces LinkedIn PDF single-file limit and first-comment text-only rule", () => {
    const twoPdfs = validatePostPart("linkedin", "Slide deck", [
      { byteSize: 500_000, contentType: "application/pdf" },
      { byteSize: 500_000, contentType: "application/pdf" },
    ]);

    expect(twoPdfs.map((issue) => issue.code)).toContain("too_many_media");

    const commentWithMedia = validatePostPart(
      "linkedin",
      "Link in first comment!",
      [{ byteSize: 10_000, contentType: "image/png" }],
      undefined,
      true,
    );

    expect(commentWithMedia.map((issue) => issue.code)).toContain("too_many_media");
  });

  it("supports TikTok directPost and draftInbox options and requires media", () => {
    const decoded = Schema.decodeOption(TargetOptionsSchema)({
      deliveryMode: "draftInbox",
      platform: "tiktok",
      privacyLevel: "PUBLIC_TO_EVERYONE",
    });

    expect(Option.isSome(decoded)).toBe(true);

    const noMediaIssues = validatePostPart("tiktok", "No video attached", []);

    expect(noMediaIssues.map((issue) => issue.code)).toContain("media_required");
  });
});
