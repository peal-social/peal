import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import { announcementOf } from "#components/notices/unread-announcement.ts";

describe(announcementOf, () => {
  it("changes nothing while the count is unread or the same", () => {
    expect(announcementOf(Option.none(), Option.none())).toStrictEqual({
      arrived: 0,
      changed: false,
    });
    expect(announcementOf(Option.some(2), Option.some(2))).toStrictEqual({
      arrived: 0,
      changed: false,
    });
  });

  it("announces nothing on the first reading", () => {
    expect(announcementOf(Option.none(), Option.some(4))).toStrictEqual({
      arrived: 0,
      changed: true,
    });
  });

  it("counts what arrived since the count shown, and nothing when it fell", () => {
    expect(announcementOf(Option.some(1), Option.some(3))).toStrictEqual({
      arrived: 2,
      changed: true,
    });
    expect(announcementOf(Option.some(3), Option.some(0))).toStrictEqual({
      arrived: 0,
      changed: true,
    });
  });
});
