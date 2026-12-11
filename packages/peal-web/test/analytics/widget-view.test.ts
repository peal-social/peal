import { describe, expect, it } from "@effect/vitest";
import { rangeParts, rangeText } from "#analytics/widget-view.ts";

// The expected text comes from Intl itself, in the same locale and options,
// so these tests hold whatever the engine's ICU data writes.
const medium = (locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

describe("a widget's range line", () => {
  for (const locale of ["en", "fr"]) {
    it(`reads the range in the page's locale (${locale}), each end carrying its ISO date`, () => {
      const parts = rangeParts(locale, "2026-11-12", "2026-12-11");

      expect(parts.map((part) => part.text).join("")).toBe(
        medium(locale).formatRange(utc("2026-11-12"), utc("2026-12-11")),
      );
      expect(rangeText(locale, "2026-11-12", "2026-12-11")).toBe(
        parts.map((part) => part.text).join(""),
      );
      // Both ends are marked, start first, and nothing else is.
      expect(parts.flatMap((part) => (part.dateTime === undefined ? [] : [part.dateTime]))).toEqual(
        ["2026-11-12", "2026-12-11"],
      );
    });
  }

  for (const locale of ["en", "fr"]) {
    it(`reads a range across years with each end carrying its own year (${locale})`, () => {
      const parts = rangeParts(locale, "2025-12-20", "2026-01-18");
      const dated = parts.filter((part) => part.dateTime !== undefined);
      const year = (day: string) =>
        new Intl.DateTimeFormat(locale, { timeZone: "UTC", year: "numeric" }).format(utc(day));

      expect(dated.map((part) => part.dateTime)).toEqual(["2025-12-20", "2026-01-18"]);
      // Each end's own text holds its year, so a time element reads a whole date.
      for (const part of dated) {
        expect(part.text).toContain(year(part.dateTime ?? ""));
      }
      expect(parts.map((part) => part.text).join("")).toBe(
        medium(locale).formatRange(utc("2025-12-20"), utc("2026-01-18")),
      );
    });
  }

  it("reads a one-day range as one date", () => {
    expect(rangeParts("fr", "2026-12-11", "2026-12-11")).toEqual([
      { dateTime: "2026-12-11", text: medium("fr").format(utc("2026-12-11")) },
    ]);
  });
});
