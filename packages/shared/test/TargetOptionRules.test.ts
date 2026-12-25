import { describe, expect, it } from "bun:test";
import { platformRules, validateTargetOptions, youTubeRecordingTime } from "../src/PostText.ts";

const codesOf = (options: Parameters<typeof validateTargetOptions>[0]) =>
  validateTargetOptions(options).map(({ code }) => code);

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
