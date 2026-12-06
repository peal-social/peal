// Verifies all 15 platform-specific landing pages stay synced with
// PlatformSchema and peal-domain-publishing's PostText rules with unique copy.
import { PlatformSchema } from "peal-contract/platform";
import { platformRules } from "peal-domain-publishing/Rules/PostText";
import { describe, expect, it } from "vitest";

import { locales } from "../src/i18n/locales.ts";
import {
  platformBySlug,
  platformHubOverview,
  platformJsonLd,
  platformLimitsSummary,
  platformPageData,
  platformPageMarkdown,
  platformProfiles,
  platformSlugs,
} from "../src/platform-pages.ts";

describe("platform-specific landing pages", () => {
  it("covers every real PlatformSchema literal with unique auth and notes", () => {
    const authStrings = new Set<string>();
    const notesStrings = new Set<string>();

    for (const platform of PlatformSchema.literals) {
      const profile = platformProfiles[platform];

      authStrings.add(profile.auth.en);
      notesStrings.add(profile.notes.en);
      expect(platformBySlug(profile.slug)).toBe(platform);
    }

    expect(platformSlugs).toHaveLength(PlatformSchema.literals.length);
    expect(authStrings.size).toBe(PlatformSchema.literals.length);
    expect(notesStrings.size).toBe(PlatformSchema.literals.length);
  });

  it.each(locales)(
    "matches peal-domain-publishing text limits for every platform in %s",
    (locale) => {
      for (const platform of PlatformSchema.literals) {
        const limits = platformLimitsSummary(platform, locale);
        const firstMax = platformRules[platform].textLimits[0]?.maximum ?? 0;
        const formatted = new Intl.NumberFormat(locale).format(firstMax);

        expect(limits.text).toContain(formatted);
      }
    }
  );

  it("builds valid JSON-LD, Markdown mirrors, and hub overview", () => {
    const instagram = platformPageData("instagram", "en");
    const doc = platformJsonLd("en", instagram, "https://peal.social");
    const md = platformPageMarkdown("instagram", "https://peal.social");
    const hub = platformHubOverview();

    expect(doc["@graph"].map((node) => node["@type"])).toStrictEqual([
      "TechArticle",
      "BreadcrumbList",
      "FAQPage",
    ]);
    expect(md).toContain("media required");
    expect(md).toContain("https://docs.peal.social/platforms/instagram");
    expect(hub.publishingPlatforms).toHaveLength(
      PlatformSchema.literals.length
    );
  });
});
