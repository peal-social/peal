import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import {
  accountTermOf,
  identityTermOf,
  journalDayTermOf,
  oldestConnectionAt,
  requestTermOf,
} from "../src/Retention.ts";

const iso = (instant: DateTime.Utc) => DateTime.formatIso(instant);
const closedAt = DateTime.makeUnsafe("2026-11-30T10:00:00Z");

describe("the periods", () => {
  it("run from the closing, the answer, and each connection", () => {
    expect(iso(accountTermOf(closedAt))).toBe("2027-11-30T10:00:00.000Z");
    expect(iso(identityTermOf(closedAt))).toBe("2031-11-30T10:00:00.000Z");
    expect(iso(requestTermOf(closedAt))).toBe("2031-11-30T10:00:00.000Z");
    expect(iso(oldestConnectionAt(closedAt))).toBe("2025-11-30T10:00:00.000Z");
  });

  it("end a journal's day a year after the day ends", () => {
    expect(iso(journalDayTermOf(CalendarDay.make("2026-01-01")))).toBe("2027-01-02T00:00:00.000Z");
    expect(iso(journalDayTermOf(CalendarDay.make("2028-02-29")))).toBe("2029-03-01T00:00:00.000Z");
  });
});
