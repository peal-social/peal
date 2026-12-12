import { describe, expect, it } from "vitest";
import {
  formatCompactNumber,
  formatShortDate,
  getDateTimeFormat,
  getNumberFormat,
  getRelativeTimeFormat,
} from "../src/lib/intl-cache.ts";

describe("intl-cache", () => {
  it("reuses identical Intl formatter instances regardless of key order", () => {
    const a = getDateTimeFormat("en-US", { month: "short", day: "numeric" });
    const b = getDateTimeFormat("en-US", { day: "numeric", month: "short" });
    expect(a).toBe(b);

    const n1 = getNumberFormat("en-US", { notation: "compact" });
    const n2 = getNumberFormat("en-US", { notation: "compact" });
    expect(n1).toBe(n2);

    const r1 = getRelativeTimeFormat("en-US", { numeric: "auto" });
    const r2 = getRelativeTimeFormat("en-US", { numeric: "auto" });
    expect(r1).toBe(r2);
  });

  it("formats dates and compact numbers cleanly", () => {
    const formattedDate = formatShortDate(Date.UTC(2026, 11, 10, 12, 0, 0), "en-US");
    expect(formattedDate.length).toBeGreaterThan(0);

    const formattedNumber = formatCompactNumber(1500, "en-US");
    expect(formattedNumber.length).toBeGreaterThan(0);
  });
});
