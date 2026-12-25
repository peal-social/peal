import { describe, expect, it } from "bun:test";
import { validateTargetOptions } from "../src/PostText.ts";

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

  it("takes the number of an X community, not its address", () => {
    expect(codesOf({ communityId: "1493446837214187523", platform: "x" })).toEqual([]);
    for (const communityId of ["", "https://x.com/i/communities/1", "12345678901234567890"]) {
      expect(codesOf({ communityId, platform: "x" })).toEqual(["x_community_id_invalid"]);
    }
  });
});
