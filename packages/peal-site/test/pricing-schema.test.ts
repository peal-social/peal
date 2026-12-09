// Keeps the pricing page's summary, buyer FAQ, and SoftwareApplication / Offer
// / FAQPage JSON-LD synchronized with peal-contract/rate-card in every locale.
import {
  accountsMonthly,
  freeAccountsOf,
  rateCard,
} from "peal-contract/rate-card";
import { describe, expect, it } from "vitest";

import { locales } from "../src/i18n/locales.ts";
import { messages } from "../src/i18n/messages.ts";
import {
  pricingFaq,
  pricingJsonLd,
  pricingJsonLdText,
  pricingMetaDescription,
  pricingSummary,
} from "../src/pricing-schema.ts";
import { pricingPage } from "../src/pricing.ts";

describe("pricing summary, FAQ, and structured data", () => {
  it.each(locales)(
    "derives summary and meta description from rateCard in %s",
    (locale) => {
      const page = pricingPage(locale, messages(locale).pricing);
      const summary = pricingSummary(locale, page);
      const description = pricingMetaDescription(locale);

      expect(summary).toContain(String(freeAccountsOf(rateCard)));
      expect(summary).toContain("AGPL-3.0");
      expect(summary).toContain(locale === "fr" ? "/mois (" : "/mo (");

      if (locale === "fr") {
        expect(summary).not.toContain("/mo (");
      }

      expect(description).toContain(String(freeAccountsOf(rateCard)));
      expect(description.length).toBeGreaterThan(60);
      expect(description.length).toBeLessThan(200);
    }
  );

  it.each(locales)(
    "answers buyer pricing questions with exact rateCard numbers in %s",
    (locale) => {
      const page = pricingPage(locale, messages(locale).pricing);
      const items = pricingFaq(locale, page);

      expect(items).toHaveLength(6);

      const joined = items.map((item) => item.answer).join("\n");

      const tenMonthly = new Intl.NumberFormat(locale, {
        currency: "USD",
        maximumFractionDigits: 2,
        minimumFractionDigits: accountsMonthly(10) % 100 === 0 ? 0 : 2,
        style: "currency",
      }).format(accountsMonthly(10) / 100);

      expect(joined).toContain(tenMonthly);
      expect(joined).toContain(page.partMonth.price.excluded);
      expect(joined).toContain("AGPL-3.0");
    }
  );

  it.each(locales)(
    "emits valid SoftwareApplication, Offer, and FAQPage JSON-LD in %s",
    (locale) => {
      const page = pricingPage(locale, messages(locale).pricing);
      const faq = pricingFaq(locale, page);
      const doc = pricingJsonLd(locale, page, faq, "https://peal.social");

      const serialized = pricingJsonLdText(
        locale,
        page,
        faq,
        "https://peal.social"
      );

      expect(doc["@graph"]).toHaveLength(2);
      expect(doc["@graph"][0]?.["@type"]).toBe("SoftwareApplication");
      expect(doc["@graph"][0]?.offers).toHaveLength(
        rateCard.prices.usd.accounts.bands.length + 1
      );
      expect(doc["@graph"][1]?.["@type"]).toBe("FAQPage");
      expect(serialized).not.toContain("<");
    }
  );
});
