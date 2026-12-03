import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { monthClaimed, stillClaims } from "../src/Allowance/Allowance.external.ts";
import { Month, type When } from "../src/Schedule/Schedule.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";

// Which month a post claims of billing before its decision: billing takes
// no claim on a month gone, so a time already past claims none, and the
// decision refuses it as past.

const now = DateTime.makeUnsafe("2026-12-01T00:00:20Z");
const paris = TimeZone.make("Europe/Paris");
const at = (iso: string): When => ({
  _tag: "Instant",
  at: DateTime.makeUnsafe(iso),
  timeZone: paris,
});

describe("the month a post claims", () => {
  it("is the month of its time, a later one included", () => {
    expect(monthClaimed(at("2027-02-03T10:00:00Z"), now, undefined)).toBe("2027-02");
    expect(monthClaimed({ _tag: "Now", timeZone: paris }, now, undefined)).toBe("2026-12");
  });

  it("is now's for a time up to a minute ago, which the decision moves to now, even across a month's end", () => {
    expect(monthClaimed(at("2026-11-30T23:59:50Z"), now, undefined)).toBe("2026-12");
  });

  it("is none for a time past, in this month or an earlier one", () => {
    expect(monthClaimed(at("2026-11-30T23:50:00Z"), now, undefined)).toBeUndefined();
    expect(monthClaimed(at("2026-10-22T09:00:00Z"), now, undefined)).toBeUndefined();
  });

  it("is the queue's next free time's, and none when the queue has no room", () => {
    expect(
      monthClaimed({ _tag: "NextSlot" }, now, DateTime.makeUnsafe("2027-01-04T08:00:00Z")),
    ).toBe("2027-01");
    expect(monthClaimed({ _tag: "NextSlot" }, now, undefined)).toBeUndefined();
  });

  it("is still claimed by a post waiting for approval until its month is over", () => {
    expect(stillClaims(Month.make("2026-12"), now)).toBe(true);
    expect(stillClaims(Month.make("2027-01"), now)).toBe(true);
    expect(stillClaims(Month.make("2026-11"), now)).toBe(false);
  });
});
