import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";

import {
  defaultQueueOf,
  previewOf,
  queueDetailsOf,
  queueDraftOf,
  slotsInWeek,
  timetableChanged,
  withoutSlot,
  withSlot,
} from "#queues/slots.ts";
import type { Queue } from "#queues/slots.ts";

const queue = (fields: Partial<Queue>): Queue => ({
  channelIds: [],
  held: [],
  id: "q1",
  isDefault: false,
  name: "Weekdays",
  slots: [],
  timeZone: "Europe/Paris",
  ...fields,
});

const at = (iso: string) => DateTime.makeUnsafe(iso);

describe(slotsInWeek, () => {
  it("orders a week's slots by day from Monday, then by time", () => {
    expect(
      slotsInWeek([
        { day: "sunday", time: "08:00" },
        { day: "monday", time: "17:30" },
        { day: "monday", time: "09:00" },
      ])
    ).toStrictEqual([
      { day: "monday", time: "09:00" },
      { day: "monday", time: "17:30" },
      { day: "sunday", time: "08:00" },
    ]);
  });
});

describe(withSlot, () => {
  it("adds a slot once, and takes one out", () => {
    const added = withSlot([{ day: "monday", time: "09:00" }], {
      day: "monday",
      time: "09:00",
    });

    expect(added).toHaveLength(1);
    expect(withoutSlot(added, { day: "monday", time: "09:00" })).toStrictEqual(
      []
    );
  });
});

describe(queueDetailsOf, () => {
  it("writes a queue as the model takes it, once it may be saved", () => {
    expect(
      queueDetailsOf({
        channelIds: ["c1"],
        isDefault: true,
        name: " Weekdays ",
        slots: [{ day: "monday", time: "09:30" }],
        timeZone: "Europe/Paris",
      })
    ).toStrictEqual(
      Option.some({
        isDefault: true,
        name: "Weekdays",
        socialAccountIds: ["c1"],
        timeZone: "Europe/Paris",
        week: [{ day: "monday", time: { hour: 9, minute: 30 } }],
      })
    );
  });

  it("refuses a queue without a name, or in a zone that is none", () => {
    const draft = {
      channelIds: [],
      isDefault: false,
      name: "Weekdays",
      slots: [],
      timeZone: "UTC",
    };

    expect(queueDetailsOf({ ...draft, name: "  " })).toStrictEqual(
      Option.none()
    );
    expect(
      queueDetailsOf({ ...draft, timeZone: "Mars/Olympus" })
    ).toStrictEqual(Option.none());
  });

  it("starts the form from a queue, without its channels disconnected since", () => {
    expect(
      queueDraftOf(queue({ channelIds: ["c1", "gone"] }), [{ id: "c1" }])
    ).toStrictEqual({
      channelIds: ["c1"],
      isDefault: false,
      name: "Weekdays",
      slots: [],
      timeZone: "Europe/Paris",
    });
  });
});

describe(defaultQueueOf, () => {
  it("takes the default queue, or the first", () => {
    const first = queue({ id: "a" });
    const preferred = queue({ id: "b", isDefault: true });

    expect(defaultQueueOf([first, preferred])).toStrictEqual(
      Option.some(preferred)
    );
    expect(defaultQueueOf([first])).toStrictEqual(Option.some(first));
    expect(defaultQueueOf([])).toStrictEqual(Option.none());
  });
});

describe(timetableChanged, () => {
  const before = queue({
    slots: [
      { day: "monday", time: "09:00" },
      { day: "tuesday", time: "09:00" },
    ],
  });

  it("is false for a save that keeps the slots and the zone, whatever their order", () => {
    expect(
      timetableChanged(before, {
        slots: [
          { day: "tuesday", time: "09:00" },
          { day: "monday", time: "09:00" },
        ],
        timeZone: before.timeZone,
      })
    ).toBeFalsy();
  });

  it("is true for another slot or another zone", () => {
    expect(
      timetableChanged(before, {
        slots: [{ day: "monday", time: "09:00" }],
        timeZone: before.timeZone,
      })
    ).toBeTruthy();
    expect(
      timetableChanged(before, { slots: before.slots, timeZone: "Asia/Tokyo" })
    ).toBeTruthy();
  });
});

describe(previewOf, () => {
  // Monday 16 November 2026, 07:00 in Paris.
  const now = at("2026-11-16T06:00:00Z");

  const weekdays = queue({
    held: [{ at: at("2026-11-16T08:00:00Z"), postId: "p1" }],
    slots: [
      { day: "monday", time: "09:00" },
      { day: "tuesday", time: "17:30" },
    ],
  });

  it("lists the coming times on the queue's clock, held or free, and the first free one", () => {
    expect(previewOf(weekdays, now, 2)).toStrictEqual({
      nextFree: at("2026-11-17T16:30:00Z"),
      noRoom: null,
      slots: [
        { at: at("2026-11-16T08:00:00Z"), postId: "p1" },
        { at: at("2026-11-17T16:30:00Z"), postId: null },
      ],
    });
  });

  it("says a queue without times has no room", () => {
    expect(previewOf(queue({}), now, 3)).toStrictEqual({
      nextFree: null,
      noRoom: "noSlots",
      slots: [],
    });
  });
});
