import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { bestTimesOf, minimumPosts } from "../src/SocialAccount/BestTimes.ts";
import { TimeZone } from "../src/TimeZone.ts";
import { metrics } from "./fixtures.ts";

const paris = TimeZone.make("Europe/Paris");
const at = (iso: string, likes: number) => ({
  publishedAt: DateTime.makeUnsafe(iso),
  metrics: metrics(likes),
});

describe("best times", () => {
  it("folds posts into the zone's weekday and hour, and ranks hours by median", () => {
    // Mondays at 09:00 in Paris (08:00 UTC in winter), and Tuesdays at 18:00.
    const mondays = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"].map((d, i) =>
      at(`${d}T08:10:00Z`, 10 + i),
    );
    const tuesdays = ["2026-11-03", "2026-11-10", "2026-11-17"].map((d) =>
      at(`${d}T17:30:00Z`, 50),
    );
    const others = Array.from({ length: minimumPosts }, (_, i) =>
      at(`2026-11-0${(i % 7) + 1}T03:00:00Z`, 0),
    );
    const times = bestTimesOf([...mondays, ...tuesdays, ...others], paris);
    expect(times.enough).toBe(true);
    // The median adds comments (1) and shares (2) to the likes.
    expect(times.best[0]).toEqual({ weekday: "tuesday", hour: 18, posts: 3, median: 53 });
    expect(times.best[1]).toEqual({ weekday: "monday", hour: 9, posts: 4, median: 14.5 });
  });

  it("an hour under three posts has no median, and nothing is ranked under twenty posts", () => {
    const times = bestTimesOf(
      [at("2026-11-02T08:10:00Z", 1), at("2026-11-09T08:10:00Z", 2)],
      paris,
    );
    expect(times).toEqual({
      best: [],
      hours: [{ weekday: "monday", hour: 9, posts: 2, median: null }],
      enough: false,
      posts: 2,
    });
  });

  it("a summer post is read on summer time", () => {
    const times = bestTimesOf([at("2026-07-06T08:10:00Z", 1)], paris);
    expect(times.hours).toEqual([{ weekday: "monday", hour: 10, posts: 1, median: null }]);
  });
});
