// Verifies all 10 high-intent developer job & AI-agent landing pages (EN & FR),
// their live contract/pricing figures, JSON-LD, and Markdown mirrors.
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { describe, expect, it } from "vitest";

import { locales } from "../src/i18n/locales.ts";
import {
  contractStats,
  landingJsonLd,
  landingPageData,
  landingPageMarkdown,
  landingSlugOf,
  landingSlugs,
} from "../src/landing-pages.ts";

describe("developer and AI-agent landing pages", () => {
  it("reads live OpenAPI and channel counts from peal-contract", () => {
    const stats = contractStats();

    expect(stats.openApiPaths).toBeGreaterThan(50);
    expect(stats.openApiOperations).toBeGreaterThan(100);
    expect(stats.channelCount).toBeGreaterThanOrEqual(15);
    expect(stats.adNetworkCount).toBeGreaterThanOrEqual(5);
  });

  it.each(locales)(
    "renders non-thin localized content, specs, code, and FAQs for every slug in %s",
    (locale) => {
      const titles = new Set<string>();

      for (const slug of landingSlugs) {
        const data = landingPageData(slug, locale);

        titles.add(data.title);
        expect(data.answer.length).toBeGreaterThan(80);
        expect(data.specs.length).toBeGreaterThanOrEqual(4);
        expect(data.faqs.length).toBeGreaterThanOrEqual(3);
        expect(data.code.body.length).toBeGreaterThan(40);
      }

      expect(titles.size).toBe(landingSlugs.length);
    }
  );

  it("produces valid SoftwareApplication, BreadcrumbList, and FAQPage JSON-LD and Markdown mirrors", () => {
    const doc = landingJsonLd(
      "en",
      landingPageData("agents", "en"),
      "https://peal.social"
    );

    const types = doc["@graph"].map((node) => node["@type"]);
    const md = landingPageMarkdown("social-media-api", "https://peal.social");

    expect(types).toStrictEqual([
      "SoftwareApplication",
      "BreadcrumbList",
      "FAQPage",
    ]);
    expect(md).toContain("https://peal.social/openapi.json");
    expect(md).toContain(String(freeAccountsOf(rateCard)));
    expect(landingSlugOf("agents")).toBe("agents");
    expect(landingSlugOf("unknown-page")).toBeUndefined();
  });
});
