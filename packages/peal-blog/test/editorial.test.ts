import { accountsMonthly, formatUsd } from "peal-ui/lib/site/facts";
import { describe, expect, it } from "vitest";

import {
  editorialAnatomyIssues,
  editorialGuideToMarkdown,
  wordCount,
} from "../src/editorial.ts";
import { editorialGuides, findEditorialGuide } from "../src/guides.ts";

describe("editorial guide anatomy and facts", () => {
  it("enforces the AEO/SEO anatomy checklist on every EN and FR guide", () => {
    const allGuides = [...editorialGuides("en"), ...editorialGuides("fr")];

    expect(allGuides.length).toBeGreaterThanOrEqual(4);

    for (const guide of allGuides) {
      expect(editorialAnatomyIssues(guide)).toEqual([]);
    }
  });

  it("keeps direct answers in the 35–65 word direct-answer window", () => {
    const enGuides = editorialGuides("en");

    for (const guide of enGuides) {
      const words = wordCount(guide.directAnswer);

      expect(words).toBeGreaterThanOrEqual(35);
      expect(words).toBeLessThanOrEqual(65);
    }
  });

  it("derives worked monthly bills in the buyer guide directly from rateCard", () => {
    const guide = findEditorialGuide(
      "social-media-api-architecture-and-pricing-guide-2026",
      "en"
    );

    expect(guide).toBeDefined();

    if (guide === undefined) {
      throw new Error("Expected buyer guide to be defined");
    }

    const markdown = editorialGuideToMarkdown(
      guide,
      "https://peal.social/blog/guides/social-media-api-architecture-and-pricing-guide-2026"
    );

    expect(markdown).toContain(formatUsd(accountsMonthly(10)));
    expect(markdown).toContain(formatUsd(accountsMonthly(50)));
    expect(markdown).toContain(formatUsd(accountsMonthly(1000)));
  });
});
