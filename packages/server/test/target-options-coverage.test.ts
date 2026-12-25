import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { TargetOptionsSchema, unsentTargetOptions } from "@peal/shared/TargetOptions";

const adapterFiles = {
  bluesky: "BlueskyAdapter.ts",
  facebook: "FacebookAdapter.ts",
  instagram: "InstagramAdapter.ts",
  linkedin: "LinkedInAdapter.ts",
  threads: "ThreadsAdapter.ts",
  tiktok: "TikTokAdapter.ts",
  x: "XAdapter.ts",
  youtube: "YouTubeAdapter.ts",
} as const;

/** What the caller states about the post for Peal's own checks. The network has no field for it. */
const forPealOnly = new Set(["tiktok.commercialContent", "tiktok.creatorInfoPreflightChecked"]);

const optionsByPlatform = TargetOptionsSchema.members.map((member) => {
  const { platform, ...options } = member.fields;

  return [platform.literal, Object.keys(options)] as const;
});

describe("post options and the adapters", () => {
  // Adapters read an option as `targetOptions.name` or from a `…Options` variable narrowed to the
  // network, so this looks for exactly that. The request itself is checked in each adapter's tests.
  it.each(optionsByPlatform)(
    "%s: every option is sent, or refused as not sent",
    (platform, options) => {
      const source = readFileSync(
        new URL(`../src/adapters/social/${adapterFiles[platform]}`, import.meta.url),
        "utf-8",
      );
      const unread = options.filter(
        (option) =>
          !new RegExp(String.raw`[oO]ptions\??\.${option}\b`, "u").test(source) &&
          !forPealOnly.has(`${platform}.${option}`),
      );

      expect(new Set(unread)).toEqual(new Set(unsentTargetOptions[platform]));
    },
  );
});
