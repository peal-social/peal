// The pricing page states the rate card, in each language: every amount,
// allowance and size comes from peal-contract/rate-card, and none is typed
// in the page or its strings.
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  accountsCharge,
  accountsMonthly,
  defaultApiRequestsPerMinute,
  pricingExamples,
  rateCard,
  unconfirmedMeters,
} from "peal-contract/rate-card";
import { describe, expect, it } from "vitest";

import { locales } from "../src/i18n/locales.ts";
import type { Locale } from "../src/i18n/locales.ts";
import { messages } from "../src/i18n/messages.ts";
import { comingMeters, pricedMeters, pricingPage } from "../src/pricing.ts";

const dollars = (locale: Locale, cents: number) =>
  new Intl.NumberFormat(locale, {
    currency: "USD",
    maximumFractionDigits: 4,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    style: "currency",
  }).format(cents / 100);

const withVat = (cents: number) =>
  (cents * (100 + rateCard.displayVatRate)) / 100;

const pageOf = (locale: Locale) =>
  pricingPage(locale, messages(locale).pricing);

describe("the pricing page", () => {
  it.each(locales)("prices each example from the rate card in %s", (locale) => {
    const page = pageOf(locale);
    const { fullMonths } = pricingExamples;

    expect(page.examples.map(({ accounts }) => accounts)).toStrictEqual(
      fullMonths.map((count) => new Intl.NumberFormat(locale).format(count))
    );

    for (const [index, count] of fullMonths.entries()) {
      const cents = accountsMonthly(count);
      const example = page.examples[index];

      if (cents === 0) {
        expect(example?.price).toBeNull();
        expect(example?.text).toBe(messages(locale).pricing.ladder.free);
      } else {
        expect(example?.price?.excluded).toBe(dollars(locale, cents));
        expect(example?.price?.included).toBe(dollars(locale, withVat(cents)));
      }
    }
  });

  it.each(locales)(
    "works out the part month as the invoice bills it in %s",
    (locale) => {
      const { allMonth, forDays } = pricingExamples.partMonth;

      const accountDays =
        allMonth * rateCard.daysPerMonth +
        forDays.reduce((sum, days) => sum + days, 0);

      const cents = accountsCharge(accountDays);
      const { partMonth } = pageOf(locale);

      expect(partMonth.accountDays).toBe(
        new Intl.NumberFormat(locale).format(accountDays)
      );
      expect(partMonth.price.excluded).toBe(dollars(locale, cents));
      expect(partMonth.text).toContain(partMonth.price.text);
      expect(partMonth.text).toContain(partMonth.units);
    }
  );

  it("pins the part month to the ladder's figures", () => {
    // 10 accounts all month and two for 7 days: 314 account-days, 10.467
    // accounts through the ladder: 2 free, 8 at $4, 0.467 at $2.
    const { partMonth } = pageOf("en");

    expect(partMonth.accountDays).toBe("314");
    expect(partMonth.units).toBe("10.467");
    expect(partMonth.price.excluded).toBe("$32.93");
    expect(accountsCharge(314)).toBe(3293);
  });

  it("shows each price excluding VAT and with France's VAT, labelled, in both languages", () => {
    const en = pageOf("en");
    const fr = pageOf("fr");

    expect(en.ladder[1]?.price?.text).toBe(
      "$4 excl. VAT · $4.80 with France's 20% VAT"
    );
    expect(fr.ladder[1]?.price?.text).toBe(
      `${dollars("fr", 400)} HT · ${dollars("fr", 480)} avec la TVA française de 20 %`
    );
    expect(en.partMonth.price.text).toBe(
      "$32.93 excl. VAT · $39.516 with France's 20% VAT"
    );
    // The page says it once, after the rate card.
    expect(en.vat).toContain("French VAT of 20%");
    expect(fr.vat).toContain("TVA française de 20 %");
  });

  it.each(locales)("gives a row to each band of the ladder in %s", (locale) => {
    const { bands } = rateCard.prices.usd.accounts;
    const page = pageOf(locale);

    expect(page.ladder).toHaveLength(bands.length);

    for (const [index, band] of bands.entries()) {
      const row = page.ladder[index];

      expect(row?.price?.excluded ?? null).toBe(
        band.monthly === 0 ? null : dollars(locale, band.monthly)
      );
    }

    expect(page.ladder.at(-1)?.accounts).toContain(
      new Intl.NumberFormat(locale).format((bands.at(-2)?.upTo ?? 0) + 1)
    );
  });

  it.each(locales)(
    "states each priced meter's allowance and price in %s",
    (locale) => {
      const page = pageOf(locale);

      for (const meter of pricedMeters) {
        const row = page.meters.find((each) => each.meter === meter);
        const { cents, per } = rateCard.prices.usd.meters[meter];

        expect(row?.allowance).toContain(
          new Intl.NumberFormat(locale).format(
            rateCard.meters[meter].allowanceWithout
          )
        );
        expect(row?.price?.excluded).toBe(dollars(locale, cents));
        expect(row?.per).toBe(per);
      }
    }
  );

  it.each(locales)(
    "shows no figure for what is not decided yet in %s",
    (locale) => {
      const page = pageOf(locale);

      for (const meter of comingMeters) {
        const row = page.meters.find((each) => each.meter === meter);

        expect(row?.price).toBeNull();
        expect(row?.allowance).toBe(messages(locale).pricing.coming);
      }
    }
  );

  it("shows as coming what the rate card has not confirmed", () => {
    expect(comingMeters).toStrictEqual(unconfirmedMeters);
  });

  it.each(locales)(
    "states X's rates from the rate card, with nothing added, the day they were read and the default ceiling, in %s",
    (locale) => {
      const page = pageOf(locale);
      const row = page.meters.find((each) => each.meter === "xApi");

      expect(row?.price).toBeNull();
      expect(row?.priceText).toBe(messages(locale).pricing.meters.prices.xApi);

      // A rate is in thousandths of a dollar: a tenth of a cent.
      expect(page.x.rates.map(({ item }) => item)).toStrictEqual([
        "postCreate",
        "postCreateWithUrl",
        "postRead",
        "userRead",
      ]);

      for (const rate of page.x.rates) {
        const cents = rateCard.x.rates[rate.item] / 10;

        expect(rate.price.excluded).toBe(dollars(locale, cents));
        expect(rate.price.included).toBe(dollars(locale, withVat(cents)));
      }

      expect(page.x.readOn).toContain(
        new Intl.DateTimeFormat(locale, {
          dateStyle: "long",
          timeZone: "UTC",
        }).format(new Date(`${rateCard.x.ratesReadOn}T00:00:00Z`))
      );
      expect(page.x.ceiling).toContain(
        dollars(locale, rateCard.x.defaultCeiling)
      );
    }
  );

  it.each(locales)(
    "states the API's rate limit by standing in %s",
    (locale) => {
      const count = (value: number) =>
        new Intl.NumberFormat(locale).format(value);

      const { api } = pageOf(locale);

      expect(api).toContain(
        count(rateCard.apiRequestsPerMinute.withoutPaymentMethod)
      );
      expect(api).toContain(count(defaultApiRequestsPerMinute));
      expect(api).toContain(count(rateCard.apiRequestsPerMinute.onRequest));
    }
  );

  it("prices managed ads per ad, as its words say", () => {
    expect(rateCard.prices.usd.meters.managedAds.per).toBe(1);
  });

  it("types no figure in the page", () => {
    const page = readFileSync(
      path.join(import.meta.dirname, "../src/pages/[...locale]/pricing.astro"),
      "utf-8"
    );

    // Imports, class names and heading tags hold digits that are not
    // figures.
    const text = page
      .replaceAll(/^import .*$/gmu, "")
      .replaceAll(/class="[^"]*"/gu, "")
      .replaceAll(/<\/?h[1-6]/gu, "");

    expect(text).not.toMatch(/[\d€]/u);
  });

  it.each(locales)("types no figure in the strings in %s", (locale) => {
    // The legal notes keep their statutory periods (14 days, 30 days).
    const { legal: _legal, ...strings } = messages(locale).pricing;

    expect(JSON.stringify(strings)).not.toMatch(/[\d$€]/u);
  });
});
