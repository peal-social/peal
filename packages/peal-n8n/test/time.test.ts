import { describe, expect, it } from "vitest";

import { dayOf, isTimeZone, readMoment } from "../nodes/shared/time";

describe(isTimeZone, () => {
  it("knows IANA time zones", () => {
    expect(isTimeZone("Europe/Paris")).toBeTruthy();
    expect(isTimeZone("UTC")).toBeTruthy();
  });

  it("refuses empty and unknown names", () => {
    expect(isTimeZone("")).toBeFalsy();
    expect(isTimeZone("Europe/Atlantis")).toBeFalsy();
  });
});

describe(readMoment, () => {
  it("reads a time that carries its offset as that instant", () => {
    expect(readMoment("2026-12-01T09:30:00+01:00")).toStrictEqual({
      at: "2026-12-01T08:30:00.000Z",
      type: "instant",
    });
    expect(readMoment("2026-12-01T09:30:00.250Z")).toStrictEqual({
      at: "2026-12-01T09:30:00.250Z",
      type: "instant",
    });
  });

  it("reads a time without an offset as a time on the clock, to the minute", () => {
    expect(readMoment("2026-12-01T09:30")).toStrictEqual({
      date: "2026-12-01",
      time: "09:30",
      type: "wallClock",
    });
    expect(readMoment(" 2026-07-01 18:05:59.999 ")).toStrictEqual({
      date: "2026-07-01",
      time: "18:05",
      type: "wallClock",
    });
  });

  it("reads a date alone as its midnight", () => {
    expect(readMoment("2026-12-01")).toStrictEqual({
      date: "2026-12-01",
      time: "00:00",
      type: "wallClock",
    });
  });

  it("refuses what isn't a date and time", () => {
    expect(readMoment("tomorrow")).toBeUndefined();
    expect(readMoment("2026-13-01T09:30")).toBeUndefined();
    expect(readMoment("2026-12-01T24:30")).toBeUndefined();
    expect(readMoment("2026-13-45T99:99Z")).toBeUndefined();
    // A date written day first ends like an offset, and is no date here.
    expect(readMoment("12-01-2026")).toBeUndefined();
  });
});

describe(dayOf, () => {
  it("reads the day a date and time is written on", () => {
    expect(dayOf("2026-12-01")).toBe("2026-12-01");
    expect(dayOf("2026-12-01T09:30:00-05:00")).toBe("2026-12-01");
    expect(dayOf("2026-12-01 09:30")).toBe("2026-12-01");
  });

  it("takes an instant's day in UTC, as Peal counts days", () => {
    expect(dayOf("2026-12-01T23:30:00-05:00")).toBe("2026-12-02");
    expect(dayOf("2026-12-01T00:30:00+02:00")).toBe("2026-11-30");
  });

  it("refuses what isn't a date", () => {
    expect(dayOf("12-01-2026")).toBeUndefined();
    expect(dayOf("")).toBeUndefined();
    expect(dayOf("2026-02-31")).toBeUndefined();
    expect(dayOf("last month")).toBeUndefined();
  });
});
