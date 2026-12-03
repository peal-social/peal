import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { InvalidRange } from "../src/Range.ts";
import { CountedPlatforms } from "../src/Workspace/CountedPlatforms.query.ts";
import { Engagement, gainsOf } from "../src/Workspace/Engagement.query.ts";
import { metrics, otherWs, reader, story, time } from "./fixtures.ts";
import { day, twoPostsRead } from "./twoPosts.ts";

// Synthetic ids and counts only.

describe("what the posts gained each day", () => {
  it.effect("every day of the range, what the posts published in it gained by the day's end", () =>
    story(
      ...twoPostsRead,
      reader(),
      Story.query(
        Engagement,
        { from: day("2026-11-19"), to: day("2026-11-21") },
        {
          days: [
            { day: day("2026-11-19"), likes: 0, comments: 0, shares: 0, quotes: 0 },
            { day: day("2026-11-20"), likes: 8, comments: 2, shares: 4, quotes: 0 },
            { day: day("2026-11-21"), likes: 0, comments: 0, shares: 0, quotes: 0 },
          ],
        },
      ),
      reader(otherWs),
      Story.query(
        Engagement,
        { from: day("2026-11-20"), to: day("2026-11-20") },
        {
          days: [{ day: day("2026-11-20"), likes: 0, comments: 0, shares: 0, quotes: 0 }],
        },
      ),
    ),
  );

  it.effect("a range backwards and a member without analytics:read are refused", () =>
    story(
      reader(),
      Story.query(Engagement, { from: day("2026-11-20"), to: day("2026-11-19") }),
      Story.rejected(InvalidRange.make({ maxDays: 366 })),
      Story.provide(CurrentActor, member("ws-1", [])),
      Story.query(Engagement, { from: day("2026-11-19"), to: day("2026-11-20") }),
      Story.rejected(MissingPermission.make({ permission: "analytics:read" })),
    ),
  );

  it("a day gains what its last snapshot counts beyond the day before's, a count taken back included", () => {
    const series = [
      { at: time("2026-11-20T09:00:00Z"), metrics: metrics(2) },
      { at: time("2026-11-20T18:00:00Z"), metrics: metrics(5, { quotes: 1 }) },
      { at: time("2026-11-22T09:00:00Z"), metrics: metrics(4, { quotes: 1, comments: 3 }) },
    ];
    assert.deepStrictEqual(gainsOf({ from: day("2026-11-20"), to: day("2026-11-22") }, [series]), [
      { day: day("2026-11-20"), likes: 5, comments: 1, shares: 2, quotes: 1 },
      { day: day("2026-11-21"), likes: 0, comments: 0, shares: 0, quotes: 0 },
      { day: day("2026-11-22"), likes: -1, comments: 2, shares: 0, quotes: 0 },
    ]);
  });
});

describe("the platforms this server counts", () => {
  it.effect("those Peal counts that the server reads, in Peal's order", () =>
    story(reader(), Story.query(CountedPlatforms, {}, ["mastodon", "bluesky"])),
  );

  it.effect("a member without analytics:read is refused", () =>
    story(
      Story.provide(CurrentActor, member("ws-1", [])),
      Story.query(CountedPlatforms, {}),
      Story.rejected(MissingPermission.make({ permission: "analytics:read" })),
    ),
  );
});
