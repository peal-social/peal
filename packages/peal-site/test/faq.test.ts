// The home page's FAQ answers from the contract and the rate card, and its
// JSON-LD says what the page shows, in each language.
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { describe, expect, it } from "vitest";

import { faqGroups } from "../src/faq.ts";
import { locales } from "../src/i18n/locales.ts";

describe("the FAQ", () => {
  it.each(locales)("fills every placeholder in %s", (locale) => {
    for (const group of faqGroups(locale)) {
      for (const { answer, question } of group.questions) {
        expect(`${question} ${answer}`).not.toMatch(/\{[a-z]+\}/u);
      }
    }
  });

  it.each(locales)("gives the rate card's free accounts in %s", (locale) => {
    const answers = faqGroups(locale)
      .flatMap((group) => group.questions.map((item) => item.answer))
      .join(" ");

    expect(answers).toContain(`${freeAccountsOf(rateCard)} `);
  });
});
