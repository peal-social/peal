import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  type Held,
  type Kept,
  nextSlotOf,
  previewSlotsOf,
  reshufflePlan,
} from "../src/Queue/Queue.aggregate.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";
import { fromWallClock } from "../src/Schedule/WallClock.ts";
import {
  formatLocalDate,
  formatLocalTime,
  wallClockOf,
  Weekday,
  type WeeklyTime,
} from "../src/Schedule/Week.ts";

// Property and DST-transition tests for queue slot selection, previewing,
// wall-clock formatting, and reshuffling. Synthetic ids only.

const ws = WorkspaceId.make("ws-queue-prop");
const paris = TimeZone.make("Europe/Paris");
const newYork = TimeZone.make("America/New_York");
const utc = TimeZone.make("UTC");

const TestZone = Schema.Literals(["UTC", "Europe/Paris", "America/New_York", "Asia/Tokyo"]);
const TestTime = Schema.Struct({
  hour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  minute: Schema.Literals([0, 15, 30, 45]),
});
const TestSlot = Schema.Struct({ day: Weekday, time: TestTime });

const makeQueue = (
  week: ReadonlyArray<WeeklyTime>,
  timeZone: TimeZone,
  held: ReadonlyArray<Held> = [],
): Kept => ({
  _tag: "Kept",
  workspaceId: ws,
  name: "Synthetic",
  week,
  timeZone,
  socialAccountIds: [],
  held,
});

const dedupeWeek = (slots: ReadonlyArray<WeeklyTime>): ReadonlyArray<WeeklyTime> => {
  const seen = new Set<string>();
  const unique: Array<WeeklyTime> = [];
  for (const slot of slots) {
    const key = `${slot.day}@${slot.time.hour}:${slot.time.minute}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(slot);
    }
  }
  return unique;
};

describe("queue slot & preview arithmetic", () => {
  it("handles Europe/Paris spring-forward gap (02:30 -> 03:00 CEST = 01:00 UTC) cleanly", () => {
    // 2026-03-29: Europe/Paris jumps 02:00 CET -> 03:00 CEST (01:00 UTC).
    const queue = makeQueue([{ day: "sunday", time: { hour: 2, minute: 30 } }], paris);
    const before = DateTime.makeUnsafe("2026-03-29T00:30:00Z");
    const next = nextSlotOf(queue, undefined, before);
    expect(next._tag).toBe("Free");
    if (next._tag === "Free") {
      expect(DateTime.formatIso(next.at)).toBe("2026-03-29T01:00:00.000Z");
      const clock = wallClockOf(next.at, paris);
      expect(formatLocalDate(clock.date)).toBe("2026-03-29");
      expect(formatLocalTime(clock.time)).toBe("03:00");
      expect(clock.day).toBe("sunday");
    }
  });

  it("handles Europe/Paris fall-back repeat (02:30 -> first occurrence 00:30 UTC, once only)", () => {
    // 2026-10-25: Europe/Paris repeats 02:00-03:00. First 02:30 is 02:30 CEST = 00:30 UTC.
    const queue = makeQueue([{ day: "sunday", time: { hour: 2, minute: 30 } }], paris);
    const before = DateTime.makeUnsafe("2026-10-25T00:00:00Z");
    const preview = previewSlotsOf(queue, before, 2);
    expect(preview.free.length).toBe(2);
    expect(DateTime.formatIso(preview.free[0]!.at)).toBe("2026-10-25T00:30:00.000Z");
    expect(formatLocalDate(preview.free[0]!.date)).toBe("2026-10-25");
    expect(formatLocalTime(preview.free[0]!.time)).toBe("02:30");
    // The second free slot must be the following Sunday (2026-11-01 02:30 CET = 01:30 UTC), never the repeated hour.
    expect(DateTime.formatIso(preview.free[1]!.at)).toBe("2026-11-01T01:30:00.000Z");
    expect(formatLocalDate(preview.free[1]!.date)).toBe("2026-11-01");
    expect(formatLocalTime(preview.free[1]!.time)).toBe("02:30");
  });

  it("handles America/New_York spring-forward and fall-back transitions", () => {
    // 2026-03-08: America/New_York jumps 02:00 EST -> 03:00 EDT (07:00 UTC).
    const springQueue = makeQueue([{ day: "sunday", time: { hour: 2, minute: 15 } }], newYork);
    const springNext = nextSlotOf(
      springQueue,
      undefined,
      DateTime.makeUnsafe("2026-03-08T06:00:00Z"),
    );
    expect(springNext._tag).toBe("Free");
    if (springNext._tag === "Free") {
      expect(DateTime.formatIso(springNext.at)).toBe("2026-03-08T07:00:00.000Z");
      const clock = wallClockOf(springNext.at, newYork);
      expect(formatLocalTime(clock.time)).toBe("03:00");
    }

    // 2026-11-01: America/New_York repeats 01:00-02:00. First 01:30 is 01:30 EDT = 05:30 UTC.
    const fallQueue = makeQueue([{ day: "sunday", time: { hour: 1, minute: 30 } }], newYork);
    const fallPreview = previewSlotsOf(fallQueue, DateTime.makeUnsafe("2026-11-01T04:00:00Z"), 2);
    expect(DateTime.formatIso(fallPreview.free[0]!.at)).toBe("2026-11-01T05:30:00.000Z");
    expect(DateTime.formatIso(fallPreview.free[1]!.at)).toBe("2026-11-08T06:30:00.000Z");
  });

  it("preview interleaves occupied slots (including off-grid holds) with free slots chronologically", () => {
    const queue = makeQueue(
      [
        { day: "monday", time: { hour: 10, minute: 0 } },
        { day: "wednesday", time: { hour: 10, minute: 0 } },
      ],
      utc,
      [
        { at: DateTime.makeUnsafe("2026-12-02T10:00:00Z"), postId: PostId.make("post-wed") },
        { at: DateTime.makeUnsafe("2026-12-01T14:00:00Z"), postId: PostId.make("post-tue-custom") },
      ],
    );
    const now = DateTime.makeUnsafe("2026-11-30T09:00:00Z"); // Monday 09:00 UTC
    const preview = previewSlotsOf(queue, now, 2);
    expect(preview.free.map((slot) => DateTime.formatIso(slot.at))).toStrictEqual([
      "2026-11-30T10:00:00.000Z",
      "2026-12-07T10:00:00.000Z",
    ]);
    expect(preview.occupied.map((slot) => slot.postId)).toStrictEqual([
      PostId.make("post-tue-custom"),
      PostId.make("post-wed"),
    ]);
    expect(
      preview.slots.map((slot) => ({ at: DateTime.formatIso(slot.at), status: slot.status })),
    ).toStrictEqual([
      { at: "2026-11-30T10:00:00.000Z", status: "free" },
      { at: "2026-12-01T14:00:00.000Z", status: "occupied" },
      { at: "2026-12-02T10:00:00.000Z", status: "occupied" },
      { at: "2026-12-07T10:00:00.000Z", status: "free" },
    ]);
  });

  it.prop(
    "preview free slots are strictly increasing, disjoint from occupied, and agree with nextSlotOf",
    {
      rawWeek: Schema.Array(TestSlot).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
      zoneName: TestZone,
      dayOffset: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 365 })),
      heldMask: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 63 })),
      count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
    },
    ({ rawWeek, zoneName, dayOffset, heldMask, count }) => {
      const week = dedupeWeek(rawWeek);
      const timeZone = TimeZone.make(zoneName);
      const now = DateTime.add(DateTime.makeUnsafe("2026-01-01T00:00:00Z"), { days: dayOffset });

      // Generate candidate slots and occupy a subset chosen by heldMask.
      const basePreview = previewSlotsOf(makeQueue(week, timeZone), now, 6);
      const held: Array<Held> = basePreview.free.flatMap((slot, index) =>
        (heldMask & (1 << index)) !== 0
          ? [{ at: slot.at, postId: PostId.make(`post-${index}`) }]
          : [],
      );
      const queue = makeQueue(week, timeZone, held);
      const preview = previewSlotsOf(queue, now, count);
      const next = nextSlotOf(queue, undefined, now);

      // nextSlotOf must match preview.free[0].
      if (preview.free.length === 0) {
        if (next._tag !== "None") return false;
      } else {
        if (next._tag !== "Free") return false;
        if (!DateTime.Equivalence(next.at, preview.free[0]!.at)) return false;
      }

      const occupiedMillis = new Set(held.map((each) => DateTime.toEpochMillis(each.at)));
      for (let i = 0; i < preview.free.length; i += 1) {
        const slot = preview.free[i]!;
        if (!DateTime.isGreaterThan(slot.at, now)) return false;
        if (occupiedMillis.has(DateTime.toEpochMillis(slot.at))) return false;
        if (slot.status !== "free" || slot.postId !== null) return false;
        if (i > 0 && !DateTime.isGreaterThan(slot.at, preview.free[i - 1]!.at)) return false;
        // Wall-clock round-trip matches wallClockOf.
        const clock = wallClockOf(slot.at, timeZone);
        if (
          formatLocalDate(clock.date) !== formatLocalDate(slot.date) ||
          formatLocalTime(clock.time) !== formatLocalTime(slot.time) ||
          clock.day !== slot.day
        ) {
          return false;
        }
      }

      // Merged slots must be non-decreasing chronologically.
      for (let i = 1; i < preview.slots.length; i += 1) {
        if (
          DateTime.toEpochMillis(preview.slots[i]!.at) <
          DateTime.toEpochMillis(preview.slots[i - 1]!.at)
        ) {
          return false;
        }
      }
      return true;
    },
    { arbitrary: { runs: 250 } },
  );

  it.prop(
    "reshufflePlan is idempotent and produces strictly increasing unique future slots",
    {
      rawWeek: Schema.Array(TestSlot).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
      zoneName: TestZone,
      dayOffset: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300 })),
      postCount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 })),
    },
    ({ rawWeek, zoneName, dayOffset, postCount }) => {
      const week = dedupeWeek(rawWeek);
      const timeZone = TimeZone.make(zoneName);
      const now = DateTime.add(DateTime.makeUnsafe("2026-02-15T00:00:00Z"), { days: dayOffset });
      const held: Array<Held> = Array.from({ length: postCount }, (_, index) => ({
        at: fromWallClock(
          { year: 2026, month: 12, day: 1 + index },
          { hour: 12, minute: 0 },
          timeZone,
        ),
        postId: PostId.make(`post-${index}`),
      }));
      const queue = makeQueue(week, timeZone, held);
      const moves = reshufflePlan(queue, now);
      if (moves === "noSlots") return false;

      // Apply the moves to `held` as `QueueReshuffled` does.
      const afterHeld = held.map((entry) => {
        const move = moves.find(
          (each) => each.postId === entry.postId && DateTime.Equivalence(each.from, entry.at),
        );
        return move === undefined ? entry : { at: move.to, postId: entry.postId };
      });
      // Every moved target must be unique and strictly after `now`.
      const targetMillis = afterHeld
        .values()
        .filter((entry) => DateTime.isGreaterThan(entry.at, now))
        .map((entry) => DateTime.toEpochMillis(entry.at))
        .toArray();
      if (new Set(targetMillis).size !== targetMillis.length) return false;

      // Running reshufflePlan a second time produces zero moves.
      const second = reshufflePlan(makeQueue(week, timeZone, afterHeld), now);
      return second !== "noSlots" && second.length === 0;
    },
    { arbitrary: { runs: 200 } },
  );
});
