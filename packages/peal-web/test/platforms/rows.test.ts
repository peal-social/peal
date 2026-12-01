import { describe, expect, it } from "@effect/vitest";
import { platformRules } from "peal-domain-publishing/Rules/PostText";

import { platformRowsOf, rowMatches } from "#platforms/rows.ts";

describe(platformRowsOf, () => {
  it("lists each platform in the server's order, from the publishing model's rules, with the workspace's channels on it", () => {
    const rows = platformRowsOf(
      ["x", "bluesky", "wordpress"],
      [{ platform: "x" }, { platform: "x" }, { platform: "linkedin" }],
      new Set(["x"])
    );

    expect(rows.map(({ platform }) => platform)).toStrictEqual([
      "x",
      "bluesky",
    ]);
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
});

describe(rowMatches, () => {
  const [row] = platformRowsOf(["googleBusiness"], [], new Set());

  const words = {
    capabilities: ["Analytics"],
    name: "Google Business Profile",
  };

  it("matches the platform's name, its id or a capability, whatever the case", () => {
    expect(row !== undefined && rowMatches(row, "", words)).toBeTruthy();
    expect(
      row !== undefined && rowMatches(row, "google bus", words)
    ).toBeTruthy();
    expect(
      row !== undefined && rowMatches(row, "BUSINESS", words)
    ).toBeTruthy();
    expect(row !== undefined && rowMatches(row, "analyt", words)).toBeTruthy();
    expect(row !== undefined && rowMatches(row, "mastodon", words)).toBeFalsy();
  });
});
