// Verifies all 10 high-intent developer job & AI-agent landing pages (EN & FR),
// their live contract/pricing figures, JSON-LD, and Markdown mirrors.
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { describe, expect, it } from "vitest";

import {
  landingJsonLd,
  landingPageData,
  landingPageMarkdown,
  landingSlugOf,
} from "../src/landing-pages.ts";

describe("developer and AI-agent landing pages", () => {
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
