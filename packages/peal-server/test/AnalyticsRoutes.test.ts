import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { PostIndex } from "peal-domain-publishing/Post/PostIndex";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// End-to-end tests for the JSON Analytics API (`/api/v1/analytics/*`):
// posts, posts/:postId/timeline, dashboard, daily-metrics, best-time,
// and follower-stats. Every endpoint reads Peal's snapshot store directly.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.jobs, ports([]))),
  );
};

const getJson = (path: string, headers: Record<string, string>) =>
  HttpClientRequest.get(path).pipe(
    HttpClientRequest.setHeaders(headers),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({
        status: response.status,
        body: JSON.parse(text) as any,
      })),
    ),
  );

const time = (iso: string) => DateTime.makeUnsafe(iso);
const day = (iso: string) => CalendarDay.make(iso);

const ws = "ws-analytics-json";
const wsId = WorkspaceId.make(ws);
const accIg = SocialAccountId.make("acc-analytics-ig");
const accYt = SocialAccountId.make("acc-analytics-yt");
const accBsky = SocialAccountId.make("acc-analytics-bsky");
const post1 = PostId.make("post-analytics-1");
const post2 = PostId.make("post-analytics-2");
const post3 = PostId.make("post-analytics-3");
const target1 = PostTargetId.make("target-analytics-1");
const target2 = PostTargetId.make("target-analytics-2");
const target3 = PostTargetId.make("target-analytics-3");
const tagLaunch = TagId.make("tag-launch");

const seedWorkspace = Effect.gen(function* () {
  const snapshots = yield* Snapshots;
  const postIndex = yield* PostIndex;

  yield* snapshots.putSocialAccount({
    socialAccountId: accIg,
    workspaceId: wsId,
    platform: "instagram",
  });
  yield* snapshots.putSocialAccount({
    socialAccountId: accYt,
    workspaceId: wsId,
    platform: "youtube",
  });
  yield* snapshots.putSocialAccount({
    socialAccountId: accBsky,
    workspaceId: wsId,
    platform: "bluesky",
  });

  // Follower history over multiple days/weeks/months.
  yield* snapshots.saveSocialAccount(accIg, time("2026-10-20T12:00:00Z"), {
    counters: { followers: 1000, following: 50, posts: 10 },
    days: [{ day: day("2026-10-20"), views: 500, reach: 400 }],
  });
  yield* snapshots.saveSocialAccount(accIg, time("2026-11-02T12:00:00Z"), {
    counters: { followers: 1100, following: 51, posts: 12 },
    days: [{ day: day("2026-11-02"), views: 600, reach: 450 }],
  });
  yield* snapshots.saveSocialAccount(accIg, time("2026-11-10T12:00:00Z"), {
    counters: { followers: 1250, following: 52, posts: 14 },
    days: [{ day: day("2026-11-10"), views: 700, reach: 500 }],
  });
  yield* snapshots.saveSocialAccount(accYt, time("2026-11-02T12:00:00Z"), {
    counters: { followers: 200, following: null, posts: 5 },
    days: [],
  });
  yield* snapshots.saveSocialAccount(accYt, time("2026-11-10T12:00:00Z"), {
    counters: { followers: 260, following: null, posts: 6 },
    days: [],
  });

  // Three posts across platforms with distinct views, impressions, null exposure, and tags.
  yield* snapshots.putPost({
    targetId: target1,
    postId: post1,
    workspaceId: wsId,
    socialAccountId: accIg,
    platform: "instagram",
    platformPostId: "ig-1",
    permalink: "https://instagram.test/p/ig-1",
    publishedAt: time("2026-11-02T10:00:00Z"),
  });
  yield* snapshots.savePost(target1, time("2026-11-02T11:00:00Z"), {
    likes: 10,
    comments: 2,
    shares: 1,
    quotes: null,
    impressions: 200,
    clicks: null,
    reach: 150,
    saves: 2,
    views: 200,
  });
  yield* snapshots.savePost(target1, time("2026-11-03T11:00:00Z"), {
    likes: 20,
    comments: 5,
    shares: 3,
    quotes: null,
    impressions: 500,
    clicks: null,
    reach: 400,
    saves: 2,
    views: 500,
  });

  yield* snapshots.putPost({
    targetId: target2,
    postId: post2,
    workspaceId: wsId,
    socialAccountId: accYt,
    platform: "youtube",
    platformPostId: "yt-1",
    permalink: "https://youtube.test/watch?v=yt-1",
    publishedAt: time("2026-11-05T14:00:00Z"),
  });
  yield* snapshots.savePost(target2, time("2026-11-06T14:00:00Z"), {
    likes: 50,
    comments: 10,
    shares: 0,
    quotes: null,
    impressions: 2000,
    clicks: null,
    reach: null,
    saves: null,
    views: 2000,
  });

  // Bluesky post has no impressions/reach/views -> engagementRate must be null (never 0).
  yield* snapshots.putPost({
    targetId: target3,
    postId: post3,
    workspaceId: wsId,
    socialAccountId: accBsky,
    platform: "bluesky",
    platformPostId: "at://did:plc:synthetic/app.bsky.feed.post/3",
    permalink: "https://bsky.test/post/3",
    publishedAt: time("2026-11-10T09:00:00Z"),
  });
  yield* snapshots.savePost(target3, time("2026-11-10T10:00:00Z"), {
    likes: 15,
    comments: 4,
    shares: 6,
    quotes: 2,
    impressions: null,
    clicks: null,
    reach: null,
    saves: null,
    views: null,
  });

  // Tag post1 in publishing's PostIndex so ?tags=tag-launch resolves it.
  yield* postIndex.insert(
    {
      postId: post1,
      workspaceId: wsId,
      status: "finished",
      result: "published",
      scheduledAt: time("2026-11-02T10:00:00Z"),
      createdAt: time("2026-11-01T10:00:00Z"),
      socialAccountIds: [accIg],
      tagIds: [tagLaunch],
      queueId: null,
      firstLine: null,
    },
    [{ targetId: target1, socialAccountId: accIg }],
  );
});

describe("the JSON Analytics API", () => {
  it.live(
    "serves posts, timeline, dashboard, daily-metrics, best-time, and follower-stats",
    () =>
      Effect.gen(function* () {
        const owner = yield* openWorkspace(ws);
        const reader = yield* keyOf(owner, ws, ["analytics:read"]);
        const noAccess = yield* keyOf(owner, ws, ["post:read"]);
        yield* seedWorkspace;

        // 1. GET /api/v1/analytics/posts: sort by engagementRate desc (nulls last), paginate, filter.
        const byRate = yield* getJson(
          "/api/v1/analytics/posts?from=2026-11-01&to=2026-11-15&sort=engagementRate&order=desc&limit=2",
          reader,
        );
        assert.strictEqual(byRate.status, 200, JSON.stringify(byRate.body));
        // target1: (20+5+3+2)/500*100 = 6%, target2: (50+10)/2000*100 = 3%, target3: null (sorts last).
        assert.deepStrictEqual(
          byRate.body.items.map((item: any) => [
            item.targetId,
            item.metrics.views,
            item.metrics.engagementRate,
          ]),
          [
            [target1, 500, 6],
            [target2, 2000, 3],
          ],
        );
        assert.isString(byRate.body.nextCursor);

        const pageTwo = yield* getJson(
          `/api/v1/analytics/posts?from=2026-11-01&to=2026-11-15&sort=engagementRate&order=desc&limit=2&cursor=${encodeURIComponent(byRate.body.nextCursor)}`,
          reader,
        );
        assert.strictEqual(pageTwo.status, 200, JSON.stringify(pageTwo.body));
        assert.deepStrictEqual(
          pageTwo.body.items.map((item: any) => [
            item.targetId,
            item.metrics.views,
            item.metrics.engagementRate,
          ]),
          [[target3, null, null]],
        );
        assert.isNull(pageTwo.body.nextCursor);

        // Cursor bound to sort/order: reusing an engagementRate cursor with sort=views fails with InvalidCursor.
        const badCursor = yield* getJson(
          `/api/v1/analytics/posts?from=2026-11-01&to=2026-11-15&sort=views&order=desc&cursor=${encodeURIComponent(byRate.body.nextCursor)}`,
          reader,
        );
        assert.strictEqual(badCursor.status, 400);
        assert.strictEqual(badCursor.body.code, "invalid_cursor");

        // Filter by views descending, tags, platform, and source=external.
        const byViews = yield* getJson(
          "/api/v1/analytics/posts?from=2026-11-01&to=2026-11-15&sort=views&order=desc",
          reader,
        );
        assert.strictEqual(byViews.status, 200);
        assert.deepStrictEqual(
          byViews.body.items.map((item: any) => item.targetId),
          [target2, target1, target3],
        );

        const tagged = yield* getJson(
          `/api/v1/analytics/posts?from=2026-11-01&to=2026-11-15&tags=${tagLaunch}`,
          reader,
        );
        assert.strictEqual(tagged.status, 200);
        assert.deepStrictEqual(
          tagged.body.items.map((item: any) => item.targetId),
          [target1],
        );

        const externalOnly = yield* getJson(
          "/api/v1/analytics/posts?from=2026-11-01&to=2026-11-15&source=external",
          reader,
        );
        assert.strictEqual(externalOnly.status, 200);
        assert.deepStrictEqual(externalOnly.body.items, []);

        // 2. GET /api/v1/analytics/posts/:postId/timeline (works by targetId AND postId).
        const byTarget = yield* getJson(`/api/v1/analytics/posts/${target1}/timeline`, reader);
        assert.strictEqual(byTarget.status, 200, JSON.stringify(byTarget.body));
        assert.strictEqual(byTarget.body.targetId, target1);
        assert.strictEqual(byTarget.body.latest.views, 500);
        assert.strictEqual(byTarget.body.latest.engagementRate, 6);
        assert.strictEqual(byTarget.body.snapshots.length, 2);
        assert.deepStrictEqual(
          byTarget.body.snapshots.map((snap: any) => [snap.metrics.likes, snap.metrics.views]),
          [
            [10, 200],
            [20, 500],
          ],
        );

        const byPostId = yield* getJson(
          `/api/v1/analytics/posts/${post1}/timeline?socialAccountId=${accIg}`,
          reader,
        );
        assert.strictEqual(byPostId.status, 200);
        assert.strictEqual(byPostId.body.targetId, target1);

        const missingPost = yield* getJson("/api/v1/analytics/posts/unknown-id/timeline", reader);
        assert.strictEqual(missingPost.status, 404);
        assert.strictEqual(missingPost.body.code, "post_not_found");

        // 3. GET /api/v1/analytics/dashboard
        const dashboard = yield* getJson(
          "/api/v1/analytics/dashboard?from=2026-11-01&to=2026-11-15&topPostsLimit=2&recentPostsLimit=2",
          reader,
        );
        assert.strictEqual(dashboard.status, 200, JSON.stringify(dashboard.body));
        assert.strictEqual(dashboard.body.totals.posts, 3);
        assert.strictEqual(dashboard.body.totals.likes, 85);
        assert.strictEqual(dashboard.body.totals.views, 2500);
        assert.strictEqual(dashboard.body.totals.impressions, 2500);
        assert.strictEqual(dashboard.body.daily.length, 15);
        assert.deepStrictEqual(
          dashboard.body.topPosts.map((p: any) => p.targetId),
          [target2, target1],
        );
        assert.deepStrictEqual(
          dashboard.body.recentPosts.map((p: any) => p.targetId),
          [target3, target2],
        );

        // 4. GET /api/v1/analytics/daily-metrics
        const daily = yield* getJson(
          `/api/v1/analytics/daily-metrics?from=2026-11-02&to=2026-11-05&platform=instagram`,
          reader,
        );
        assert.strictEqual(daily.status, 200, JSON.stringify(daily.body));
        assert.strictEqual(daily.body.days.length, 4);
        assert.deepInclude(daily.body.days[0], {
          date: "2026-11-02",
          posts: 1,
          likes: 20,
          views: 500,
          engagementRate: 6,
          followers: 1100,
          accountViews: 600,
          accountReach: 450,
        });
        assert.deepInclude(daily.body.days[1], {
          date: "2026-11-03",
          posts: 0,
          views: null,
          engagementRate: null,
          followers: null,
        });

        // 5. GET /api/v1/analytics/best-time
        const bestTime = yield* getJson(
          `/api/v1/analytics/best-time?socialAccountId=${accIg}&days=90&timeZone=Europe/Paris`,
          reader,
        );
        assert.strictEqual(bestTime.status, 200, JSON.stringify(bestTime.body));
        assert.deepInclude(bestTime.body, {
          socialAccountId: accIg,
          days: 90,
          timeZone: "Europe/Paris",
          enough: false,
          minimumPosts: 20,
          minimumPostsPerHour: 3,
        });

        const badTz = yield* getJson(
          `/api/v1/analytics/best-time?socialAccountId=${accIg}&timeZone=Not/A_Zone`,
          reader,
        );
        assert.strictEqual(badTz.status, 400);
        assert.strictEqual(badTz.body.code, "invalid_request");

        const missingAccountBestTime = yield* getJson(
          "/api/v1/analytics/best-time?socialAccountId=acc-unknown",
          reader,
        );
        assert.strictEqual(missingAccountBestTime.status, 404);
        assert.strictEqual(missingAccountBestTime.body.code, "social_account_not_found");

        // 6. GET /api/v1/analytics/follower-stats (daily, weekly, monthly)
        const followersDaily = yield* getJson(
          `/api/v1/analytics/follower-stats?from=2026-10-01&to=2026-11-15&socialAccountId=${accIg}&granularity=daily`,
          reader,
        );
        assert.strictEqual(followersDaily.status, 200, JSON.stringify(followersDaily.body));
        assert.deepInclude(followersDaily.body, {
          granularity: "daily",
          currentFollowers: 1250,
          growth: 250,
          growthPercent: 25,
        });
        assert.strictEqual(followersDaily.body.points.length, 3);
        assert.deepStrictEqual(
          followersDaily.body.points.map((pt: any) => [pt.date, pt.followers, pt.change]),
          [
            ["2026-10-20", 1000, null],
            ["2026-11-02", 1100, 100],
            ["2026-11-10", 1250, 150],
          ],
        );

        const followersMonthly = yield* getJson(
          "/api/v1/analytics/follower-stats?from=2026-10-01&to=2026-11-15&granularity=monthly",
          reader,
        );
        assert.strictEqual(followersMonthly.status, 200, JSON.stringify(followersMonthly.body));
        assert.strictEqual(followersMonthly.body.granularity, "monthly");
        assert.strictEqual(followersMonthly.body.currentFollowers, 1510);
        // IG grew 1000 -> 1250 (+250), YT grew 200 -> 260 (+60) -> total growth +310 on baseline 1200 (25.8333%).
        assert.strictEqual(followersMonthly.body.growth, 310);
        assert.strictEqual(followersMonthly.body.growthPercent, 25.8333);
        assert.deepStrictEqual(
          followersMonthly.body.points.map((pt: any) => pt.date),
          ["2026-10-01", "2026-11-01"],
        );

        // Permission check.
        const forbidden = yield* getJson(
          "/api/v1/analytics/dashboard?from=2026-11-01&to=2026-11-15",
          noAccess,
        );
        assert.strictEqual(forbidden.status, 403);
        assert.strictEqual(forbidden.body.permission, "analytics:read");
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
