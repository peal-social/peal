import { describe, expect, it } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { allSocialPlatforms } from "../src/Platforms.ts";
import {
  MAX_BINARY_UPLOAD_VIDEO_BYTES,
  MAX_URL_PULL_VIDEO_BYTES,
  countHashtags,
  countLinks,
  countMentions,
  hasXLink,
  measureText,
  platformRules,
  rulesFor,
  validatePostForTarget,
  validatePostPart,
  weightedLinkLength,
} from "../src/PostText.ts";
import { TargetOptionsSchema } from "../src/TargetOptions.ts";

describe("8 social platforms", () => {
  it("defines exact rules for all 8 platforms", () => {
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
    expect(countHashtags("Launching #Peal #SocialMedia #123")).toBe(2);
    expect(countMentions("Shoutout @peal_social and user@example.com")).toBe(1);
    expect(measureText("👩🏽‍💻", "graphemes")).toBe(1);
    expect(measureText("🚀", "emojiBytes")).toBe(4);

    const ytIssues = validatePostPart("youtube", "Release <v2>", [
      { byteSize: 1024, contentType: "video/mp4" },
    ]);

    expect(ytIssues.map((issue) => issue.code)).toContain("forbidden_character");
  });

  it("accepts a LinkedIn video of 30 minutes and refuses one of 31", () => {
    const codesFor = (minutes: number) =>
      validatePostPart("linkedin", "Factory tour", [
        { byteSize: 500_000, contentType: "video/mp4", durationMs: minutes * 60 * 1000 },
      ]).map((issue) => issue.code);

    expect(codesFor(30)).toEqual([]);
    expect(codesFor(31)).toEqual(["duration_out_of_range"]);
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
    const maybeOptions = Schema.decodeOption(TargetOptionsSchema)({
      deliveryMode: "draftInbox",
      platform: "tiktok",
      privacyLevel: "PUBLIC_TO_EVERYONE",
    });

    expect(Option.isSome(maybeOptions)).toBe(true);

    const noMediaIssues = validatePostPart("tiktok", "No video attached", []);

    expect(noMediaIssues.map((issue) => issue.code)).toContain("media_required");
  });

  it("caps binary-upload platform videos at 100 MiB pre-flight while allowing URL-pull platforms up to their limits", () => {
    const twoHundredMiB = 200 * 1024 * 1024;
    const fiftyMiB = 50 * 1024 * 1024;
    const binaryUploadPlatforms = ["x", "linkedin", "youtube", "bluesky", "tiktok"] as const;

    for (const platform of binaryUploadPlatforms) {
      const oversized = validatePostPart(platform, "Launch video", [
        { byteSize: twoHundredMiB, contentType: "video/mp4" },
      ]);
      expect(oversized.map((issue) => issue.code)).toContain("media_byte_size_out_of_range");

      const atLimit = validatePostPart(platform, "Launch video", [
        { byteSize: MAX_BINARY_UPLOAD_VIDEO_BYTES, contentType: "video/mp4" },
      ]);
      expect(atLimit.map((issue) => issue.code)).not.toContain("media_byte_size_out_of_range");

      const small = validatePostPart(platform, "Launch video", [
        { byteSize: fiftyMiB, contentType: "video/mp4" },
      ]);
      expect(small.map((issue) => issue.code)).not.toContain("media_byte_size_out_of_range");
    }

    // URL-pull networks (Instagram feed/Reels 300 MiB, Threads/Facebook 1 GiB) allow 200 MiB videos
    expect(
      validatePostPart("instagram", "Reel", [
        { byteSize: twoHundredMiB, contentType: "video/mp4" },
      ]).map((issue) => issue.code),
    ).not.toContain("media_byte_size_out_of_range");
    expect(
      validatePostPart("threads", "Clip", [
        { byteSize: twoHundredMiB, contentType: "video/mp4" },
      ]).map((issue) => issue.code),
    ).not.toContain("media_byte_size_out_of_range");
    expect(
      validatePostPart("facebook", "Clip", [
        { byteSize: twoHundredMiB, contentType: "video/mp4" },
      ]).map((issue) => issue.code),
    ).not.toContain("media_byte_size_out_of_range");

    // Facebook and Threads still reject > 1 GiB videos matching MediaStorage MAX_VIDEO_BYTES
    expect(
      validatePostPart("facebook", "Huge", [
        { byteSize: MAX_URL_PULL_VIDEO_BYTES + 1, contentType: "video/mp4" },
      ]).map((issue) => issue.code),
    ).toContain("media_byte_size_out_of_range");
    expect(
      validatePostPart("threads", "Huge", [
        { byteSize: MAX_URL_PULL_VIDEO_BYTES + 1, contentType: "video/mp4" },
      ]).map((issue) => issue.code),
    ).toContain("media_byte_size_out_of_range");
  });

  it("defines Threads thread follow-ups and enforces unified validatePostForTarget rules", () => {
    expect(platformRules.threads.followUps).toEqual({ kind: "thread", maximum: 24 });

    // Over-limit X tweet
    const longTweet = validatePostForTarget({
      parts: [{ media: [], text: "a".repeat(300) }],
      platform: "x",
    });
    expect(longTweet.map((issue) => issue.code)).toEqual(["text_too_long"]);

    // Text-only Instagram requires media
    const textOnlyInstagram = validatePostForTarget({
      parts: [{ media: [], text: "Hello Instagram" }],
      platform: "instagram",
    });
    expect(textOnlyInstagram.map((issue) => issue.code)).toEqual(["media_required"]);

    // 3-part LinkedIn rejects unsupported 3rd+ part
    const threePartLinkedIn = validatePostForTarget({
      parts: [
        { media: [], text: "Main update" },
        { media: [], text: "First comment" },
        { media: [], text: "Unsupported third part" },
      ],
      platform: "linkedin",
    });
    expect(threePartLinkedIn).toEqual([
      expect.objectContaining({ code: "too_many_follow_ups", partIndex: 2 }),
    ]);

    // Explicit firstComment + extra parts conflict on comment-only networks
    const conflictLinkedIn = validatePostForTarget({
      firstComment: "Explicit comment",
      parts: [
        { media: [], text: "Main update" },
        { media: [], text: "Extra part" },
      ],
      platform: "linkedin",
    });
    expect(conflictLinkedIn.map((issue) => issue.code)).toContain(
      "first_comment_conflicts_with_extra_parts",
    );

    // Platforms without follow-ups reject extra parts and first comments
    const twoPartTikTok = validatePostForTarget({
      parts: [
        { media: [{ byteSize: 1024, contentType: "video/mp4" }], text: "Main clip" },
        { media: [], text: "Follow-up" },
      ],
      platform: "tiktok",
    });
    expect(twoPartTikTok.map((issue) => issue.code)).toEqual(["follow_up_not_supported"]);

    // Threads 2-part text thread passes; follow-up media is rejected consistently with worker
    expect(
      validatePostForTarget({
        parts: [
          { media: [], text: "Root thread post" },
          { media: [], text: "Reply 2/2" },
        ],
        platform: "threads",
      }),
    ).toEqual([]);

    const followUpMediaX = validatePostForTarget({
      parts: [
        { media: [], text: "Root tweet" },
        { media: [{ byteSize: 10_000, contentType: "image/jpeg" }], text: "Reply with image" },
      ],
      platform: "x",
    });
    expect(followUpMediaX.map((issue) => issue.code)).toContain("follow_up_media_not_supported");

    // First comments validate length when non-empty and skip validation when empty/blank
    expect(
      validatePostForTarget({
        firstComment: "   ",
        parts: [{ media: [], text: "Hello LinkedIn" }],
        platform: "linkedin",
      }),
    ).toEqual([]);
    const tooLongFirstComment = validatePostForTarget({
      firstComment: "a".repeat(3100),
      parts: [{ media: [], text: "Hello LinkedIn" }],
      platform: "linkedin",
    });
    expect(tooLongFirstComment.map((issue) => issue.code)).toContain("text_too_long");
  });
});
