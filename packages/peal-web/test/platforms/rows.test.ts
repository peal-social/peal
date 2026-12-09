import { describe, expect, it } from "@effect/vitest";
import { platformRules } from "peal-domain-publishing/Rules/PostText";
import { platformRowsOf } from "#platforms/rows.ts";

describe(platformRowsOf, () => {
  it("lists each platform in the server's order, from the publishing model's rules, with the workspace's channels on it", () => {
    const rows = platformRowsOf(
      ["x", "bluesky", "wordpress"],
      [{ platform: "x" }, { platform: "x" }, { platform: "linkedin" }],
      new Set(["x"]),
    );

    expect(rows.map(({ platform }) => platform)).toStrictEqual(["x", "bluesky"]);
    expect(rows[0]).toStrictEqual({
      analytics: true,
      channels: 2,
      followUps: platformRules.x.followUps?.kind ?? null,
      maxMedia: platformRules.x.maxMedia ?? 0,
      platform: "x",
      textLimit: platformRules.x.textLimits[0] ?? null,
      unpublish: null,
    });
    expect(rows[1]?.analytics).toBeFalsy();
    expect(rows[1]?.channels).toBe(0);
  });

  it("reports null (not 0) for platforms that accept media formats without a single platform-wide maxMedia cap", () => {
    const rows = platformRowsOf(["facebook", "googleBusiness"], [], new Set());

    expect(rows.map(({ maxMedia, platform }) => ({ maxMedia, platform }))).toStrictEqual([
      { maxMedia: null, platform: "facebook" },
      { maxMedia: null, platform: "googleBusiness" },
    ]);
  });
});
