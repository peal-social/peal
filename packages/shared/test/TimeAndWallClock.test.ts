import { describe, expect, it } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CalendarDay, calendarDayOf, instantOf } from "../src/CalendarDay.ts";
import { pageCursor } from "../src/PageCursor.ts";
import { TimeZone } from "../src/TimeZone.ts";
import { fromWallClock, LocalDate, LocalTime } from "../src/WallClock.ts";

describe("TimeZone", () => {
  it("accepts canonical IANA names and rejects offsets or misspellings", () => {
    expect(Schema.decodeOption(TimeZone)("America/New_York")).toEqual(
      Option.some(TimeZone.make("America/New_York")),
    );
    expect(Schema.decodeOption(TimeZone)("America/Los_Angeles")).toEqual(
      Option.some(TimeZone.make("America/Los_Angeles")),
    );
    expect(Schema.decodeOption(TimeZone)("+02:00")).toEqual(Option.none());
    expect(Schema.decodeOption(TimeZone)("america/new_york")).toEqual(Option.none());
    expect(Schema.decodeOption(TimeZone)("Mars/Olympus_Mons")).toEqual(Option.none());
  });
});

describe("WallClock", () => {
  it("resolves US spring-forward DST gaps to the exact transition instant", () => {
    // 2026-03-08 02:00 -> 03:00 EDT in America/New_York; 02:30 does not exist.
    const resolved = fromWallClock(
      LocalDate.make({ day: 8, month: 3, year: 2026 }),
      LocalTime.make({ hour: 2, minute: 30 }),
      TimeZone.make("America/New_York"),
    );

    expect(DateTime.formatIso(resolved)).toBe("2026-03-08T07:00:00.000Z");
  });

  it("resolves US fall-back DST overlaps to the earlier offset", () => {
    // 2026-11-01 01:30 occurs twice in America/New_York: 05:30Z (EDT) then 06:30Z (EST).
    const resolved = fromWallClock(
      LocalDate.make({ day: 1, month: 11, year: 2026 }),
      LocalTime.make({ hour: 1, minute: 30 }),
      TimeZone.make("America/New_York"),
    );

    expect(DateTime.formatIso(resolved)).toBe("2026-11-01T05:30:00.000Z");
  });

  it("rejects impossible calendar dates like February 30", () => {
    expect(Schema.decodeOption(LocalDate)({ day: 30, month: 2, year: 2026 })).toEqual(
      Option.none(),
    );
  });
});

describe("CalendarDay & pageCursor", () => {
  it("round-trips UTC calendar days", () => {
    const day = CalendarDay.make("2026-12-15");
    const midnight = instantOf(day);

    expect(DateTime.formatIso(midnight)).toBe("2026-12-15T00:00:00.000Z");
    expect(calendarDayOf(midnight)).toBe(day);
  });

  it("rejects impossible calendar dates in CalendarDay while accepting valid leap days", () => {
    expect(Schema.decodeOption(CalendarDay)("2026-02-31")).toEqual(Option.none());
    expect(Schema.decodeOption(CalendarDay)("2026-02-29")).toEqual(Option.none());
    expect(Schema.decodeOption(CalendarDay)("2026-04-31")).toEqual(Option.none());
    expect(Schema.decodeOption(CalendarDay)("2026-13-01")).toEqual(Option.none());
    expect(Schema.decodeOption(CalendarDay)("2026-00-10")).toEqual(Option.none());
    expect(Schema.decodeOption(CalendarDay)("2024-02-29")).toEqual(
      Option.some(CalendarDay.make("2024-02-29")),
    );
  });

  it("encodes and decodes opaque keyset cursors and rejects corrupt tokens", () => {
    const cursor = pageCursor(Schema.Struct({ id: Schema.String, rank: Schema.Int }));
    const encoded = cursor.encode({ id: "post_123", rank: 42 });

    expect(Schema.decodeOption(cursor.codec)(encoded)).toEqual(
      Option.some({ id: "post_123", rank: 42 }),
    );
    expect(Schema.decodeOption(cursor.codec)("not-valid-base64!!!")).toEqual(Option.none());
  });
});
