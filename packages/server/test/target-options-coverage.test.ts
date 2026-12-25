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

/** Files the worker loads first. The adapter gets the file itself, not the option. */
const loadedByWorker = new Set(["instagram.coverMediaId", "youtube.thumbnailMediaId"]);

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
      const isRead = (option: string) =>
        loadedByWorker.has(`${platform}.${option}`)
          ? /\bcoverMedia\b/u.test(source)
          : new RegExp(String.raw`[oO]ptions\??\.${option}\b`, "u").test(source);
      const unread = options.filter(
        (option) => !forPealOnly.has(`${platform}.${option}`) && !isRead(option),
      );

      expect(new Set(unread)).toEqual(new Set(unsentTargetOptions[platform]));
    },
  );
});
