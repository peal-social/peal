import { assert, describe, it } from "@effect/vitest";
import { Option } from "effect";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { scheduledAtOf, scheduledWhenOf, submittedWhenOf } from "#posts/scheduled-at.ts";

describe("scheduledAtOf", () => {
  it("reads what a datetime-local input writes as the model's numbers", () => {
    assert.deepStrictEqual(
      scheduledAtOf("2031-06-02T10:30"),
      Option.some({
        date: { day: 2, month: 6, year: 2031 },
        time: { hour: 10, minute: 30 },
      }),
    );
  });

  it("drops the seconds a browser may add and the spaces around the value", () => {
    assert.deepStrictEqual(
      scheduledAtOf(" 2031-06-02T10:30:45.120 "),
      Option.some({
        date: { day: 2, month: 6, year: 2031 },
        time: { hour: 10, minute: 30 },
      }),
    );
  });

  it("takes the edges of the day and of the calendar", () => {
    assert.isTrue(Option.isSome(scheduledAtOf("2031-12-31T23:59")));
    assert.isTrue(Option.isSome(scheduledAtOf("2031-01-01T00:00")));
    assert.isTrue(Option.isSome(scheduledAtOf("2032-02-29T12:00")));
  });

  it("refuses dates the calendar lacks", () => {
    assert.isTrue(Option.isNone(scheduledAtOf("2031-02-30T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-02-29T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-04-31T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-13-01T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-00-10T10:30")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-06-00T10:30")));
  });

  it("refuses times of day that are not ones", () => {
    assert.isTrue(Option.isNone(scheduledAtOf("2031-06-02T24:00")));
    assert.isTrue(Option.isNone(scheduledAtOf("2031-06-02T10:60")));
  });

  it("refuses anything that is not a date and a time", () => {
    for (const raw of [
      "",
      "2031-06-02",
      "10:30",
      "2031-6-2T10:30",
      "tomorrow at 10",
      "2031-06-02 10:30",
    ]) {
      assert.isTrue(Option.isNone(scheduledAtOf(raw)), raw);
    }
  });

  it("leaves a time the clocks skip to the model, which places it", () => {
    // 02:30 on 29 March 2026 does not exist in Paris; the server moves it.
    assert.isTrue(Option.isSome(scheduledAtOf("2026-03-29T02:30")));
  });
});

describe("scheduledWhenOf", () => {
  it("gives the wall clock on the named zone", () => {
    assert.deepStrictEqual(
      scheduledWhenOf("2031-06-02T10:30", "Europe/Paris"),
      Option.some({
        _tag: "WallClock",
        date: { day: 2, month: 6, year: 2031 },
        time: { hour: 10, minute: 30 },
        timeZone: TimeZone.make("Europe/Paris"),
      }),
    );
  });

  it("is none for a time it cannot read or a zone that is not one", () => {
    assert.isTrue(Option.isNone(scheduledWhenOf("2031-02-30T10:30", "Europe/Paris")));
    assert.isTrue(Option.isNone(scheduledWhenOf("2031-06-02T10:30", "Not/AZone")));
  });
});

describe("submittedWhenOf", () => {
  it("sends a schedule at its wall clock", () => {
    assert.deepStrictEqual(
      Option.map(
        submittedWhenOf("schedule", "2031-06-02T10:30", "Europe/Paris"),
        (when) => when._tag,
      ),
      Option.some("WallClock"),
    );
  });

  it("never turns a schedule it cannot read into publishing now", () => {
    for (const raw of ["", "2031-02-30T10:30", "2031-06-02T25:00", "soon"]) {
      assert.isTrue(Option.isNone(submittedWhenOf("schedule", raw, "Europe/Paris")), raw);
    }
  });

  it("publishes now on the person's zone, whatever the field holds", () => {
    assert.deepStrictEqual(
      submittedWhenOf("publishNow", "2031-02-30T10:30", "Europe/Paris"),
      Option.some({ _tag: "Now", timeZone: TimeZone.make("Europe/Paris") }),
    );
  });
});
