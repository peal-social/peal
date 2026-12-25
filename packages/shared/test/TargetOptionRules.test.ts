import { describe, expect, it } from "bun:test";
import { platformRules, validateTargetOptions, youTubeRecordingTime } from "../src/PostText.ts";

const codesOf = (...input: Parameters<typeof validateTargetOptions>) =>
  validateTargetOptions(...input).map(({ code }) => code);

describe("settings a network can't take together", () => {
  it("allows a target without options", () => {
    expect(codesOf(undefined)).toEqual([]);
  });

  it("includes TikTok's disclosure rules", () => {
    expect(codesOf({ platform: "tiktok" })).toEqual(["tiktok_privacy_level_required"]);
  });

  it("lets X share with followers only from a community", () => {
    const code = "x_share_with_followers_needs_community";
    expect(codesOf({ platform: "x", shareWithFollowers: true })).toEqual([code]);
    expect(codesOf({ communityId: "1", platform: "x", shareWithFollowers: true })).toEqual([]);
    expect(codesOf({ platform: "x", shareWithFollowers: false })).toEqual([]);
    expect(codesOf({ platform: "bluesky" })).toEqual([]);
  });

  it("takes a day or a time as YouTube's recording date, and nothing else", () => {
    expect(youTubeRecordingTime("2026-12-01")).toBe("2026-12-01T00:00:00.000Z");
    expect(youTubeRecordingTime("2026-12-01T10:30:00+02:00")).toBe("2026-12-01T08:30:00.000Z");
    for (const recordingDate of ["1 December", "2026-02-31", "2026-12-01 at noon"]) {
      expect(codesOf({ platform: "youtube", recordingDate })).toEqual([
        "youtube_recording_date_invalid",
      ]);
    }
    expect(codesOf({ platform: "youtube", recordingDate: "2026-12-01" })).toEqual([]);
    expect(codesOf({ platform: "youtube" })).toEqual([]);
  });

  it("keeps Instagram's Reel options to a feed post with one video", () => {
    const code = "instagram_option_needs_reel";
    const options = { platform: "instagram", trialReel: "manual" } as const;
    expect(codesOf(options, ["video/mp4"])).toEqual([]);
    expect(codesOf(options)).toEqual([]);
    expect(codesOf(options, [])).toEqual([code]);
    expect(codesOf(options, ["image/jpeg"])).toEqual([code]);
    expect(codesOf(options, ["video/mp4", "video/mp4"])).toEqual([code]);
    expect(codesOf({ ...options, format: "story" }, ["video/mp4"])).toEqual([code]);
    expect(codesOf({ platform: "instagram", shareToFeed: true }, ["image/jpeg"])).toEqual([]);
  });

  it("refuses collaborators on an Instagram story, and an audio name that is too long", () => {
    const collaborators = ["partner"];
    expect(codesOf({ collaborators, format: "story", platform: "instagram" })).toEqual([
      "instagram_story_has_no_collaborators",
    ]);
    expect(codesOf({ collaborators, platform: "instagram" }, ["image/jpeg"])).toEqual([]);
    expect(codesOf({ collaborators: [], format: "story", platform: "instagram" })).toEqual([]);
    expect(codesOf({ audioName: "a".repeat(100), platform: "instagram" })).toEqual([]);
    expect(codesOf({ audioName: "a".repeat(101), platform: "instagram" })).toEqual([
      "instagram_audio_name_too_long",
    ]);
  });

  it("takes the number of an X community, not its address", () => {
    expect(codesOf({ communityId: "1493446837214187523", platform: "x" })).toEqual([]);
    for (const communityId of ["", "https://x.com/i/communities/1", "12345678901234567890"]) {
      expect(codesOf({ communityId, platform: "x" })).toEqual(["x_community_id_invalid"]);
    }
  });

  it("asks for a page administrator on LinkedIn's first comment only", () => {
    expect(platformRules.linkedin.followUps?.comment?.needs).toBe("pageAdministrator");
    expect(platformRules.facebook.followUps?.comment).toEqual({
      textLimits: [{ maximum: 63_206, unit: "codePoints" }],
    });
  });
});
