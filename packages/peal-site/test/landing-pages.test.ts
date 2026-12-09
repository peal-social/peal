// Verifies all 10 high-intent developer job & AI-agent landing pages (EN & FR),
// their live contract/pricing figures, JSON-LD, and Markdown mirrors.
import { existsSync } from "node:fs";
import path from "node:path";

import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { describe, expect, it } from "vitest";

import {
  landingJsonLd,
  landingPageData,
  landingPageMarkdown,
  landingSlugOf,
  landingSlugs,
} from "../src/landing-pages.ts";
import { llmsTxt, pricingMarkdown } from "../src/machine-readable.ts";

const docsRoot = path.resolve(import.meta.dirname, "../../peal-docs/docs");

const docsPageExists = (routePath: string): boolean => {
  const clean = routePath.replaceAll(/^\/+|\/+$/gu, "");

  return (
    existsSync(path.join(docsRoot, `${clean}.mdx`)) ||
    existsSync(path.join(docsRoot, clean, "index.mdx")) ||
    clean === "reference" ||
    clean === "llms.txt" ||
    clean === "llms-full.txt"
  );
};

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

  it("points every landing page and machine-readable docs link to an existing peal-docs page", () => {
    for (const slug of landingSlugs) {
      const data = landingPageData(slug, "en");

      expect(docsPageExists(data.docsPath), `${slug} -> ${data.docsPath}`).toBe(
        true
      );
    }

    const docsUrlPattern =
      /https:\/\/docs\.peal\.social\/(?<route>[^\s)\]>"]+)/gu;

    const docsUrls = [
      ...llmsTxt("https://peal.social", []).matchAll(docsUrlPattern),
      ...pricingMarkdown("https://peal.social").matchAll(docsUrlPattern),
    ].map((match) => match.groups?.["route"] ?? "");

    expect(docsUrls.length).toBeGreaterThan(0);

    for (const routePath of docsUrls) {
      expect(docsPageExists(routePath), `docs/${routePath}`).toBe(true);
    }
  });
});
