import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostLikes } from "../src/Post/PostLikes.query.ts";
import { PostNotFound, PostTimeline } from "../src/Post/PostSnapshots.query.ts";
import { InvalidRange } from "../src/Range.ts";
import { BestTimes } from "../src/SocialAccount/BestTimes.query.ts";
import { SocialAccountNotFound } from "../src/SocialAccount/SocialAccountSnapshots.query.ts";
import { TimeZone } from "../src/TimeZone.ts";
import { Comparison } from "../src/Workspace/Comparison.query.ts";
import { Days } from "../src/Workspace/Days.query.ts";
import { Posts } from "../src/Workspace/Posts.query.ts";
import { a1, otherWs, readAt, reader, story, t1, t2 } from "./fixtures.ts";
import { day, twoPostsRead } from "./twoPosts.ts";

const paris = TimeZone.make("Europe/Paris");

describe("comparing a range with the one before", () => {
  it.effect("gives the range of as many days just before, kept whole on every platform", () =>
    story(
      ...twoPostsRead,
      reader(),
      readAt("2026-11-21T12:00:00Z"),
      Story.query(Comparison, { from: day("2026-11-20"), to: day("2026-11-21") }, (compared) => {
        assert.strictEqual(compared.current.totals.posts, 2);
        assert.deepStrictEqual(compared.previousRange, {
          from: day("2026-11-18"),
          to: day("2026-11-19"),
        });
        assert.strictEqual(compared.previous.totals.posts, 0);
        assert.isTrue(compared.previousKept);
      }),
    ),
  );

  it.effect(
    "a range before what a platform still keeps is not kept: no change is shown against it",
    () =>
      story(
        ...twoPostsRead,
        reader(),
        readAt("2026-11-20T12:00:00Z"),
        // Mastodon's metrics are kept two years: on 20 November 2026, back to 20 November 2024.
        Story.query(Comparison, { from: day("2024-12-01"), to: day("2024-12-31") }, (compared) => {
          assert.deepStrictEqual(compared.previousRange, {
            from: day("2024-10-31"),
            to: day("2024-11-30"),
          });
          assert.isFalse(compared.previousKept);
        }),
      ),
  );

  it.effect("a range that runs backwards is refused", () =>
    story(
      reader(),
      Story.query(Comparison, { from: day("2026-11-20"), to: day("2026-11-19") }),
      Story.rejected(InvalidRange.make({ maxDays: 366 })),
    ),
  );
});

describe("the posts a report lists", () => {
  it.effect("are paged oldest first, then by target, with their latest metrics", () =>
    story(
      ...twoPostsRead,
      reader(),
      Story.query(Posts, { from: day("2026-11-20"), to: day("2026-11-20"), take: 1 }, (page) => {
        assert.deepStrictEqual(
          page.posts.map((post) => [post.targetId, post.latest?.likes]),
          [[t1, 3]],
        );
        assert.isNotNull(page.cursor);
      }),
      Story.query(
        Posts,
        {
          from: day("2026-11-20"),
          to: day("2026-11-20"),
          take: 1,
          after: `${Date.parse("2026-11-20T10:15:00Z")}:${t1}`,
        },
        (page) => {
          assert.deepStrictEqual(
            page.posts.map((post) => post.targetId),
            [t2],
          );
          assert.isNull(page.cursor);
        },
      ),
    ),
  );

  it.effect(
    "a member of another workspace lists none, and one without analytics:read is refused",
    () =>
      story(
        ...twoPostsRead,
        reader(otherWs),
        Story.query(
          Posts,
          { from: day("2026-11-20"), to: day("2026-11-20") },
          { posts: [], cursor: null },
        ),
        Story.provide(CurrentActor, member(otherWs, ["post:read"])),
        Story.query(Posts, { from: day("2026-11-20"), to: day("2026-11-20") }),
        Story.rejected(MissingPermission.make({ permission: "analytics:read" })),
      ),
  );
});

describe("the days a report lists", () => {
  it.effect("gives each day of each social account still connected", () =>
    story(
      ...twoPostsRead,
      reader(),
      Story.query(
        Days,
        { from: day("2026-11-01"), to: day("2026-11-30") },
        {
          days: [
            {
              socialAccountId: a1,
              platform: "mastodon",
              followers: 120,
              following: 5,
              posts: null,
              day: day("2026-11-20"),
              views: null,
              reach: null,
            },
          ],
        },
      ),
    ),
  );
});

describe("the likes follow-up rules wait for", () => {
  it.effect("are the likes last counted, or null for a post analytics never counted", () =>
    story(
      ...twoPostsRead,
      Story.query(PostLikes, { socialAccountId: a1, platformPostId: `status-${t1}` }, { likes: 3 }),
      Story.query(
        PostLikes,
        { socialAccountId: a1, platformPostId: "status-unknown" },
        { likes: null },
      ),
    ),
  );
});

describe("best times", () => {
  it.effect("leave out posts younger than 48 hours, and rank nothing under 20 posts", () =>
    story(
      ...twoPostsRead,
      reader(),
      readAt("2026-11-21T12:00:00Z"),
      Story.query(
        BestTimes,
        { socialAccountId: a1, days: 30, timeZone: paris },
        { best: [], hours: [], enough: false, posts: 0 },
      ),
      // Two days on, both are weighed: 10:15 UTC is 11 in Paris, on a Friday.
      readAt("2026-11-22T11:00:00Z"),
      Story.query(
        BestTimes,
        { socialAccountId: a1, days: 30, timeZone: paris },
        {
          best: [],
          hours: [{ weekday: "friday", hour: 11, posts: 2, median: null }],
          enough: false,
          posts: 2,
        },
      ),
    ),
  );

  it.effect("a social account of another workspace is not found", () =>
    story(
      ...twoPostsRead,
      reader(otherWs),
      Story.query(BestTimes, { socialAccountId: a1, days: 30, timeZone: paris }),
      Story.rejected(SocialAccountNotFound.make({ socialAccountId: a1 })),
    ),
  );
});

describe("a post's timeline", () => {
  it.effect("resolves by targetId or postId and rejects unknown posts", () =>
    story(
      ...twoPostsRead,
      reader(),
      Story.query(PostTimeline, { id: t1 }, (history) => {
        assert.strictEqual(history.targetId, t1);
        assert.strictEqual(history.snapshots.length, 1);
      }),
      Story.query(PostTimeline, { id: "post-1", socialAccountId: a1 }, (history) => {
        assert.strictEqual(history.targetId, t1);
        assert.strictEqual(history.latest?.likes, 3);
      }),
      Story.query(PostTimeline, { id: "nonexistent-post" }),
      Story.rejected(PostNotFound.make({ targetId: "nonexistent-post" as typeof t1 })),
    ),
  );
});
