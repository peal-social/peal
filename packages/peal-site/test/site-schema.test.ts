// Checks the home page's Organization/WebSite/SoftwareApplication/FAQPage
// structured data and ensures descriptive anchor text (no generic "Learn more").
import { describe, expect, it } from "vitest";

import { faqGroups } from "../src/faq.ts";
import { locales } from "../src/i18n/locales.ts";
import { messages } from "../src/i18n/messages.ts";
import { homeJsonLd, homeJsonLdText } from "../src/site-schema.ts";

describe("home structured data and SEO hygiene", () => {
  it.each(locales)(
    "emits Organization, WebSite, SoftwareApplication, and FAQPage in %s",
    (locale) => {
      const faq = faqGroups(locale);

      const doc = homeJsonLd(
        locale,
        "https://peal.social",
        messages(locale).home.description,
        faq
      );

      const types = doc["@graph"].map((node) => node["@type"]);

      expect(types).toStrictEqual([
        "Organization",
        "WebSite",
        "SoftwareApplication",
        "FAQPage",
      ]);

      const text = homeJsonLdText(
        locale,
        "https://peal.social",
        messages(locale).home.description,
        faq
      );

      expect(text).not.toContain("<");
    }
  );

  it.each(locales)(
    "uses descriptive anchor text for the PealCreative section action in %s",
    (locale) => {
      const action = messages(locale).home.studio.action.toLowerCase();

      expect(action).not.toBe("learn more");
      expect(action).not.toBe("en savoir plus");
      expect(action).toContain("pealcreative");
    }
  );
});
