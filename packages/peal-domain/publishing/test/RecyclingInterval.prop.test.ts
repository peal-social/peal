import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import {
  dueAt,
  isWithinEnding,
  maxOccurrences,
  nextDueAfter,
  type Interval,
} from "../src/Recycling/Interval.ts";
import { variantFor } from "../src/Recycling/Variant.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";
import { fromWallClock } from "../src/Schedule/WallClock.ts";
import { localDateOf, wallClockOf } from "../src/Schedule/Week.ts";

// Property tests for evergreen recycling recurrence arithmetic across DST
// transitions, month-end clamping, and variant cycling.

describe("recycling recurrence arithmetic properties", () => {
  it.prop(
    "dueAt is strictly increasing and keeps the anchor wall-clock time across DST boundaries",
    {
      zone: Schema.Literals(["UTC", "Europe/Paris", "America/New_York"]),
      unit: Schema.Literals(["days", "weeks", "months"]),
      count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
      anchorDay: Schema.Literals([
        "2026-01-31",
        "2026-03-28",
        "2026-03-07",
        "2026-10-24",
        "2026-10-31",
      ]),
      hour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
      minute: Schema.Literals([0, 15, 30, 45]),
    },
    ({ zone, unit, count, anchorDay, hour, minute }) => {
      const [y, m, d] = anchorDay.split("-");
      const timeZone = TimeZone.make(zone);
      const anchor = fromWallClock(
        { year: Number(y), month: Number(m), day: Number(d) },
        { hour, minute },
        timeZone,
      );
      const interval: Interval = { count, unit };

      let previous = anchor;
      for (let step = 1; step <= 6; step += 1) {
        const current = dueAt(interval, anchor, timeZone, step);
        expect(DateTime.isGreaterThan(current, previous)).toBe(true);
        previous = current;
      }

      // Monthly anchors on the 31st return to the 31st on 31-day months (never drift to 28th).
      if (unit === "months" && count === 1 && anchorDay === "2026-01-31") {
        const feb = localDateOf(dueAt(interval, anchor, timeZone, 1), timeZone);
        const mar = localDateOf(dueAt(interval, anchor, timeZone, 2), timeZone);
        expect(feb).toEqual({ year: 2026, month: 2, day: 28 });
        expect(mar).toEqual({ year: 2026, month: 3, day: 31 });
      }

      // Non-DST-gap wall-clock hours stay exact on normal days.
      if (hour >= 4 && hour <= 22) {
        const next = dueAt(interval, anchor, timeZone, 1);
        const clock = wallClockOf(next, timeZone);
        expect(clock.time).toEqual({ hour, minute });
      }
    },
  );

  it.prop(
    "nextDueAfter always returns the earliest step >= 1 strictly after the cutoff",
    {
      zone: Schema.Literals(["UTC", "Europe/Paris", "America/New_York"]),
      unit: Schema.Literals(["days", "weeks", "months"]),
      count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 })),
      advanceDays: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 180 })),
    },
    ({ zone, unit, count, advanceDays }) => {
      const timeZone = TimeZone.make(zone);
      const anchor = fromWallClock(
        { year: 2026, month: 1, day: 31 },
        { hour: 10, minute: 0 },
        timeZone,
      );
      const after = DateTime.add(anchor, { days: advanceDays });
      const interval: Interval = { count, unit };
      const next = nextDueAfter(interval, anchor, timeZone, after);

      expect(DateTime.isGreaterThan(next, after)).toBe(true);
      const first = dueAt(interval, anchor, timeZone, 1);
      expect(DateTime.isGreaterThanOrEqualTo(next, first)).toBe(true);

      // Find the matching step and confirm the step before it was <= after (or step === 1).
      let matchedStep = 0;
      for (let step = 1; step <= 200; step += 1) {
        const candidate = dueAt(interval, anchor, timeZone, step);
        if (DateTime.toEpochMillis(candidate) === DateTime.toEpochMillis(next)) {
          matchedStep = step;
          break;
        }
      }
      expect(matchedStep).toBeGreaterThanOrEqual(1);
      if (matchedStep > 1) {
        const prev = dueAt(interval, anchor, timeZone, matchedStep - 1);
        expect(DateTime.isLessThanOrEqualTo(prev, after)).toBe(true);
      }
    },
  );

  it.prop(
    "isWithinEnding enforces both count and maxOccurrences and variantFor cycles with period variants.length + 1",
    {
      variantCount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
      occurrence: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 })),
      limit: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 100 })),
    },
    ({ variantCount, occurrence, limit }) => {
      const variants = Array.from({ length: variantCount }, (_, i) => ({
        text: `Variant ${i + 1}`,
        overrides: [],
      }));
      const picked = variantFor(variants, occurrence);
      const expectedIndex = (occurrence - 1) % (variantCount + 1);
      if (expectedIndex === 0) {
        expect(picked).toBeUndefined();
      } else {
        expect(picked).toEqual(variants[expectedIndex - 1]);
      }

      const now = DateTime.makeUnsafe("2026-12-01T10:00:00Z");
      const within = isWithinEnding(
        { count: limit, until: null },
        TimeZone.make("UTC"),
        occurrence,
        now,
      );
      expect(within).toBe(occurrence <= Math.min(limit, maxOccurrences));
    },
  );
});
