import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { dueAt, isWithinEnding, nextDueAfter } from "../src/Recycling/Interval.ts";
import { saying, variantFor } from "../src/Recycling/Variant.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";

const paris = TimeZone.make("Europe/Paris");
const iso = (at: DateTime.Utc) => DateTime.formatIso(at);
const at = DateTime.makeUnsafe;

describe("due times count from the source's time in its zone", () => {
  it("monthly from 31 January: the last day of a shorter month, then the 31st again", () => {
    const anchor = at("2027-01-31T09:00:00Z"); // 10:00 in Paris
    const monthly = { count: 1, unit: "months" } as const;
    expect(iso(dueAt(monthly, anchor, paris, 1))).toBe("2027-02-28T09:00:00.000Z");
    expect(iso(dueAt(monthly, anchor, paris, 2))).toBe("2027-03-31T08:00:00.000Z");
    expect(iso(dueAt(monthly, anchor, paris, 3))).toBe("2027-04-30T08:00:00.000Z");
  });

  it("across daylight saving a weekly post keeps its wall-clock time", () => {
    const anchor = at("2027-03-22T09:00:00Z"); // Monday 10:00 CET
    const weekly = { count: 1, unit: "weeks" } as const;
    // Monday 29 March, 10:00 CEST.
    expect(iso(dueAt(weekly, anchor, paris, 1))).toBe("2027-03-29T08:00:00.000Z");
  });

  it("a time missed is skipped: the next is the first due time after now", () => {
    const anchor = at("2026-11-02T09:00:00Z");
    const weekly = { count: 1, unit: "weeks" } as const;
    expect(iso(nextDueAfter(weekly, anchor, paris, at("2026-11-25T12:00:00Z")))).toBe(
      "2026-11-30T09:00:00.000Z",
    );
    expect(iso(nextDueAfter(weekly, anchor, paris, anchor))).toBe("2026-11-09T09:00:00.000Z");
  });

  it("an ending holds by count, by last day in the zone, and at 100", () => {
    const monday = at("2026-11-30T09:00:00Z");
    expect(isWithinEnding({ count: 3, until: null }, paris, 3, monday)).toBe(true);
    expect(isWithinEnding({ count: 3, until: null }, paris, 4, monday)).toBe(false);
    expect(
      isWithinEnding({ count: null, until: { year: 2026, month: 11, day: 30 } }, paris, 9, monday),
    ).toBe(true);
    expect(
      isWithinEnding({ count: null, until: { year: 2026, month: 11, day: 29 } }, paris, 9, monday),
    ).toBe(false);
    expect(isWithinEnding({ count: null, until: null }, paris, 101, monday)).toBe(false);
  });
});

describe("variants take turns with the source's text", () => {
  const variants = [
    { text: "First variant", overrides: [] },
    { text: "Second variant", overrides: [] },
  ];

  it("the source's text, then each variant, then the source's again", () => {
    expect(variantFor(variants, 1)).toBeUndefined();
    expect(variantFor(variants, 2)?.text).toBe("First variant");
    expect(variantFor(variants, 3)?.text).toBe("Second variant");
    expect(variantFor(variants, 4)).toBeUndefined();
  });

  it("a variant replaces the first part's text and keeps a social account's own files under its text", () => {
    const mastodon = SocialAccountId.make("social-account-mastodon");
    const content = {
      parts: [
        {
          text: "Source",
          media: [],
          delaySeconds: 0,
          overrides: [{ socialAccountId: mastodon, text: "Own", media: [] }],
        },
        { text: "Reply", media: [], delaySeconds: 60 },
      ],
    };
    const said = saying(content as never, { text: "Variant", overrides: [] });
    expect(said.parts[0]?.text).toBe("Variant");
    expect(said.parts[0]?.overrides).toEqual([
      { socialAccountId: mastodon, text: "Variant", media: [] },
    ]);
    expect(said.parts[1]?.text).toBe("Reply");
  });
});
