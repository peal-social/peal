import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { expiryOf, keptSince } from "../src/Retention.ts";
import {
  socialAccountMinuteOf,
  firstPostRefresh,
  isOverdue,
  nextPostRefresh,
  postMinuteOf,
  slotAtOrAfter,
} from "../src/Schedule.ts";

const time = (iso: string) => DateTime.makeUnsafe(iso);
const iso = (instant: DateTime.Utc | null) =>
  instant === null ? null : DateTime.formatIso(instant);

describe("the refresh schedule", () => {
  it("a social account's posts and the social account itself never share a minute", () => {
    for (let i = 0; i < 500; i++) {
      const id = `social-account-${i}`;
      expect(postMinuteOf(id)).toBeGreaterThanOrEqual(0);
      expect(postMinuteOf(id)).toBeLessThan(30);
      expect(socialAccountMinuteOf(id) - postMinuteOf(id)).toBe(30);
    }
  });

  it("spreads social accounts over the half hour", () => {
    const minutes = new Set(
      Array.from({ length: 300 }, (_, i) => postMinuteOf(`social-account-${i}`)),
    );
    expect(minutes.size).toBe(30);
  });

  it("a slot is the instant itself when it falls on the minute, else the next one", () => {
    expect(iso(slotAtOrAfter(time("2026-11-20T10:07:00Z"), 7))).toBe("2026-11-20T10:07:00.000Z");
    expect(iso(slotAtOrAfter(time("2026-11-20T10:07:01Z"), 7))).toBe("2026-11-20T11:07:00.000Z");
    expect(iso(slotAtOrAfter(time("2026-11-20T23:59:00Z"), 0))).toBe("2026-11-21T00:00:00.000Z");
  });

  it("a post is read about 48 times hourly, then daily to its 30th day, then no more", () => {
    const socialAccountId = "acc-21";
    const publishedAt = time("2026-11-20T10:15:00Z");
    let due: DateTime.Utc | null = firstPostRefresh(publishedAt, socialAccountId);
    let turns = 0;
    let hourly = 0;
    while (due !== null) {
      const next = nextPostRefresh(publishedAt, due, socialAccountId);
      if (next !== null && DateTime.toEpochMillis(next) - DateTime.toEpochMillis(due) === 3_600_000)
        hourly++;
      turns++;
      due = next;
    }
    expect(hourly).toBe(48);
    expect(turns).toBe(48 + 29);
  });

  it("a post put off past a day after its window is no longer tried", () => {
    const publishedAt = time("2026-11-20T10:15:00Z");
    expect(isOverdue(publishedAt, time("2026-12-21T10:14:00Z"))).toBe(false);
    expect(isOverdue(publishedAt, time("2026-12-21T10:15:00Z"))).toBe(true);
  });
});

describe("retention", () => {
  it("is two years, less where a platform's terms cap it", () => {
    const at = time("2026-01-01T00:00:00Z");
    expect(iso(expiryOf("mastodon", at))).toBe("2028-01-01T00:00:00.000Z");
    expect(iso(expiryOf("linkedin", at))).toBe("2027-01-01T00:00:00.000Z");
    expect(iso(expiryOf("pinterest", at))).toBe("2026-04-01T00:00:00.000Z");
  });

  it("a range further back than a platform keeps is not all kept", () => {
    const now = time("2026-06-01T00:00:00Z");
    expect(keptSince("pinterest", time("2026-03-10T00:00:00Z"), now)).toBe(true);
    expect(keptSince("pinterest", time("2026-02-01T00:00:00Z"), now)).toBe(false);
  });
});
