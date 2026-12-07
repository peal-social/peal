import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { LimitReached } from "peal-domain-ads/Boost/LimitReached.rejection";
import { CeilingExceeded, InvalidBoost } from "peal-domain-ads/Boost/RequestBoost.command";
import { Month } from "peal-domain-ads/Ceiling/Month";
import { CurrencyMismatch } from "peal-domain-ads/CurrencyMismatch.rejection";
import { Currency } from "peal-domain-ads/Money";
import { explainAdsError } from "#ads/errors.ts";

const euro = Currency.make("EUR");

describe(explainAdsError, () => {
  it("keeps what a refusal says: amounts and rules", () => {
    expect(
      explainAdsError(
        CeilingExceeded.make({
          ceiling: { amount: 50000, currency: euro },
          committed: 48000,
          month: Month.make("2026-11"),
          requested: 5000,
        }),
      ),
    ).toStrictEqual({
      ceiling: 50_000,
      committed: 48_000,
      currency: "EUR",
      key: "ceilingExceeded",
      requested: 5000,
    });
    expect(explainAdsError(InvalidBoost.make({ violations: ["runTooLong"] }))).toStrictEqual({
      key: "boostInvalid",
      violations: ["runTooLong"],
    });
    expect(
      explainAdsError(CurrencyMismatch.make({ expected: euro, given: Currency.make("USD") })),
    ).toStrictEqual({ accountCurrency: "EUR", key: "currencyMismatch" });
  });

  it("keeps why the month's boosts are paused and until when, a reason it does not know read as other", () => {
    const resetsAt = DateTime.makeUnsafe("2026-12-01T00:00:00Z");

    expect(
      explainAdsError(LimitReached.make({ reason: "spendCapReached", resetsAt })),
    ).toStrictEqual({
      key: "limitReached",
      reason: "spendCapReached",
      resetsAt: new Date("2026-12-01T00:00:00Z"),
    });
    expect(explainAdsError(LimitReached.make({ reason: "somethingNew", resetsAt }))).toStrictEqual({
      key: "limitReached",
      reason: "other",
      resetsAt: new Date("2026-12-01T00:00:00Z"),
    });
  });
});
