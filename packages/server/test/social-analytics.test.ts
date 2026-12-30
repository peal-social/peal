import * as LinkedInRetry from "@distilled.cloud/linkedin/Retry";
import * as MetaRetry from "@distilled.cloud/meta-business/Retry";
import * as ThreadsRetry from "@distilled.cloud/meta-threads/Retry";
import { assert, describe, expect, it, test } from "@effect/vitest";
import {
  PostMetricKey,
  RecordOrganicPostMetrics,
  RecordTargetOutcome,
  WorkspaceAnalytics,
} from "@peal/domain";
import { OrganicPostMetricSnapshot } from "@peal/shared/Analytics";
import { PostId, PostTargetId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { makeBlueskyAdapter } from "../src/adapters/social/BlueskyAdapter.ts";
import { makeFacebookAdapter } from "../src/adapters/social/FacebookAdapter.ts";
import { makeInstagramAdapter } from "../src/adapters/social/InstagramAdapter.ts";
import { makeLinkedInAdapter } from "../src/adapters/social/LinkedInAdapter.ts";
import type { NativePostMetricRow } from "../src/adapters/social/SocialAdapter.ts";
import { makeThreadsAdapter } from "../src/adapters/social/ThreadsAdapter.ts";
import { makeTikTokAdapter } from "../src/adapters/social/TikTokAdapter.ts";
import { makeXAdapter } from "../src/adapters/social/XAdapter.ts";
import { makeYouTubeAdapter } from "../src/adapters/social/YouTubeAdapter.ts";
import { PlatformStore, PlatformStoreError } from "../src/db/PlatformStore.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  evaluateMetaUsageHeader,
  selectPollingTier,
  syncWorkspaceMetricsOnce,
} from "../src/workers/MetricsSyncWorker.ts";
import {
  BASE_MS,
  makeMetricsSyncHarness,
  makeOrganicPost,
  makePealSpy,
} from "./support/metrics-sync-harness.ts";
import { postsOf } from "./support/publish-post.ts";

const makeStubClient = (
  handler: (
    url: string,
    method: string,
    headers: Record<string, string>,
  ) => {
    readonly body: unknown;
    readonly status?: number;
  },
): HttpClient.HttpClient =>
  HttpClient.make((request) => {
    const hdrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers)) {
      hdrs[key.toLowerCase()] = String(value);
    }
    const result = handler(request.url, request.method, hdrs);
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(result.body), {
          headers: { "content-type": "application/json" },
          status: result.status ?? 200,
        }),
      ),
    );
  });

const makeCredentials = (externalAccountId: string, handle = "peal_test") => ({
  accessToken: Redacted.make("test-token"),
  externalAccountId,
  handle,
});

const DAY_MS = 24 * 60 * 60 * 1000;

const requestLimitReached = {
  body: {
    error: { code: 4, message: "Application request limit reached", type: "OAuthException" },
  },
  status: 400,
};

/** Answers `organizationalEntityShareStatistics` as LinkedIn does, for a page with these posts. */
const makeLinkedInPage = (input: {
  readonly posts: readonly {
    readonly commentary?: string;
    readonly id: string;
    readonly publishedAt?: number;
  }[];
  readonly refusesStatsOf?: string;
  readonly statsOf: Readonly<Record<string, Readonly<Record<string, number>>>>;
}) => {
  const statsUrls: string[] = [];
  const versions = new Set<string | undefined>();
  const client = makeStubClient((url, _method, headers) => {
    if (!url.includes("/organizationalEntityShareStatistics")) {
      return {
        body: {
          elements: input.posts.map((post) => ({ publishedAt: 1_766_050_000_000, ...post })),
        },
      };
    }

    statsUrls.push(url);
    versions.add(headers["linkedin-version"]);
    const params = new URL(url).searchParams;
    const shares = params.get("shares");
    const ugcPosts = params.get("ugcPosts");
    const asked = shares ?? ugcPosts;
    if (asked === null) {
      return {
        body: {
          elements: [
            {
              organizationalEntity: "urn:li:organization:42",
              totalShareStatistics: { likeCount: 1 },
            },
          ],
        },
      };
    }

    const urns = asked.replace(/^List\(|\)$/gu, "").split(",");
    if ((shares !== null && ugcPosts !== null) || urns.length > 20) {
      return { body: { message: "Invalid query parameters", status: 400 }, status: 400 };
    }
    if (input.refusesStatsOf !== undefined && urns.includes(input.refusesStatsOf)) {
      return { body: { message: "Too many requests", status: 429 }, status: 429 };
    }

    return {
      body: {
        elements: urns
          .filter((urn) => input.statsOf[urn] !== undefined)
          .map((urn) => ({
            [shares === null ? "ugcPost" : "share"]: urn,
            totalShareStatistics: input.statsOf[urn],
          })),
      },
    };
  });

  return { client, statsUrls, versions };
};

const linkedInPage = makeCredentials("urn:li:organization:42");

describe("PR #6 — Social analytics adapters & strict nullability", () => {
  test("Instagram uses Graph v27.0 unified `views` (never deprecated impressions/plays) and returns null for unavailable metrics", async () => {
    const urls: string[] = [];
    const client = makeStubClient((url) => {
      urls.push(url);
      if (url.includes("/media?")) {
        return {
          body: {
            data: [
              {
                comments_count: 14,
                id: "ig_media_1",
                like_count: 210,
                permalink: "https://www.instagram.com/p/ig_media_1/",
                timestamp: "2026-12-18T10:00:00.000Z",
              },
            ],
          },
        };
      }
      return {
        body: {
          data: [
            { name: "views", values: [{ value: 1850 }] },
            { name: "reach", values: [{ value: 1420 }] },
            { name: "saved", values: [{ value: 37 }] },
            { name: "shares", values: [{ value: 19 }] },
          ],
        },
      };
    });

    const rows = await Effect.runPromise(
      makeInstagramAdapter(client).fetchNativePosts(makeCredentials("178414001"), 10),
    );

    expect(
      urls.some((url) => decodeURIComponent(url).includes("metric=views,reach,saved,shares")),
    ).toBe(true);
    expect(urls.some((url) => url.includes("impressions") || url.includes("plays"))).toBe(false);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.views).toBe(1850);
    expect(rows[0]?.reach).toBe(1420);
    expect(rows[0]?.saves).toBe(37);
    expect(rows[0]?.shares).toBe(19);
    expect(rows[0]?.impressions).toBeNull();
    expect(rows[0]?.clicks).toBeNull();
  });

  it.effect(
    "Facebook Pages reads reactions, comments, clicks and text next to the media views",
    () =>
      Effect.gen(function* () {
        const urls: URL[] = [];
        const client = makeStubClient((url) => {
          urls.push(new URL(url));
          if (!url.includes("/published_posts")) {
            return {
              body: {
                data: [
                  { name: "post_media_view", values: [{ value: 3200 }] },
                  { name: "post_total_media_view_unique", values: [{ value: 2400 }] },
                  { name: "post_clicks", values: [{ value: 41 }] },
                ],
              },
            };
          }

          // Facebook sends a summary only for an edge that was asked for one.
          const fields = new URL(url).searchParams.get("fields")?.split(",") ?? [];
          const summaryOf = (edge: string, count: number) =>
            fields.includes(`${edge}.summary(total_count).limit(0)`)
              ? { [edge]: { data: [], summary: { total_count: count } } }
              : {};

          return {
            body: {
              data: [
                {
                  ...summaryOf("comments", 8),
                  ...summaryOf("reactions", 95),
                  created_time: "2026-12-18T11:00:00+0000",
                  id: "fb_page_1_post_9",
                  message: "Northstar opens at nine",
                  permalink_url: "https://www.facebook.com/fb_page_1_post_9",
                  shares: { count: 12 },
                },
                { id: "fb_page_1_post_8" },
                {
                  comments: { data: [] },
                  id: "fb_page_1_post_7",
                  reactions: { data: [], summary: { total_count: 11 } },
                },
              ],
            },
          };
        });

        const rows = yield* makeFacebookAdapter(client).fetchNativePosts(
          makeCredentials("fb_page_1"),
          10,
        );

        assert.strictEqual(
          urls.find((url) => url.pathname.endsWith("/insights"))?.searchParams.get("metric"),
          "post_media_view,post_total_media_view_unique,post_clicks",
        );
        assert.deepStrictEqual(rows[0], {
          caption: "Northstar opens at nine",
          clicks: 41,
          comments: 8,
          externalPostId: "fb_page_1_post_9",
          failedMetricFields: [],
          impressions: null,
          likes: 95,
          permalink: "https://www.facebook.com/fb_page_1_post_9",
          platform: "facebook",
          publishedAtIso: "2026-12-18T11:00:00+0000",
          reach: 2400,
          saves: null,
          shares: 12,
          source: "native",
          views: 3200,
        });
        // A summary Facebook leaves out is unknown, not zero, and must not drop the other edge.
        assert.isNull(rows[1]?.likes);
        assert.isNull(rows[1]?.comments);
        assert.isNull(rows[1]?.caption);
        assert.strictEqual(rows[2]?.likes, 11);
        assert.isNull(rows[2]?.comments);
      }),
  );

  it.effect("tells Meta's request limit, a dead token and a post without insights apart", () =>
    Effect.gen(function* () {
      const readWith = (code: number) => {
        const client = makeStubClient((url) =>
          url.includes("/insights")
            ? { body: { error: { code, message: "Synthetic refusal" } }, status: 400 }
            : { body: { data: [{ comments_count: 3, id: "ig_1", like_count: 7 }] } },
        );

        return makeInstagramAdapter(client).fetchNativePosts(makeCredentials("178414001"), 10);
      };

      const [limited] = yield* readWith(4);
      assert.deepStrictEqual(limited?.failedMetricFields, ["views", "reach", "saves", "shares"]);
      assert.strictEqual(limited?.likes, 7);
      assert.isNull(limited?.views);

      const [withoutInsights] = yield* readWith(100);
      assert.deepStrictEqual(withoutInsights?.failedMetricFields, []);
      assert.isNull(withoutInsights?.views);

      const refused = yield* Effect.flip(readWith(190));
      assert.strictEqual(refused.platform, "instagram");
      assert.strictEqual(refused.kind, "auth_expired");
    }),
  );

  it.effect("fails when the list of posts can't be read, rather than answering with no posts", () =>
    Effect.gen(function* () {
      const client = makeStubClient(() => requestLimitReached);
      const credentials = makeCredentials("account_1");
      const tiktok = Effect.gen(function* () {
        const publicHttp = yield* PublicHttp;
        const httpClient = yield* HttpClient.HttpClient;

        return yield* makeTikTokAdapter(publicHttp, httpClient).fetchNativePosts(credentials);
      }).pipe(
        Effect.provide(
          PublicHttpFake(() => ({
            body: JSON.stringify({
              error: { code: "rate_limit_exceeded", log_id: "log_1", message: "Slow down" },
            }),
            status: 429,
          })),
        ),
      );
      const failures = yield* Effect.all(
        [
          Effect.flip(makeInstagramAdapter(client).fetchNativePosts(credentials)),
          Effect.flip(makeFacebookAdapter(client).fetchNativePosts(credentials)),
          Effect.flip(makeThreadsAdapter(client).fetchNativePosts(credentials)),
          Effect.flip(makeLinkedInAdapter(client).fetchNativePosts(linkedInPage)),
          Effect.flip(tiktok),
        ],
        { concurrency: 1 },
      );

      assert.deepStrictEqual(
        failures.map(({ platform }) => platform),
        ["instagram", "facebook", "threads", "linkedin", "tiktok"],
      );
    }),
  );

  test("TikTok video list returns views/likes/comments/shares and keeps impressions/reach/saves/clicks null", async () => {
    const rows = await Effect.runPromise(
      Effect.gen(function* () {
        const publicHttp = yield* PublicHttp;
        const client = yield* HttpClient.HttpClient;
        return yield* makeTikTokAdapter(publicHttp, client).fetchNativePosts(
          makeCredentials("tt_open_id"),
          10,
        );
      }).pipe(
        Effect.provide(
          PublicHttpFake(() => ({
            body: JSON.stringify({
              data: {
                videos: [
                  {
                    comment_count: 23,
                    create_time: 1_766_050_000,
                    id: "tt_vid_1",
                    like_count: 840,
                    share_count: 61,
                    share_url: "https://www.tiktok.com/@peal/video/tt_vid_1",
                    view_count: 14_500,
                  },
                ],
              },
            }),
            status: 200,
          })),
        ),
      ),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.views).toBe(14_500);
    expect(rows[0]?.impressions).toBeNull();
    expect(rows[0]?.reach).toBeNull();
    expect(rows[0]?.saves).toBeNull();
    expect(rows[0]?.clicks).toBeNull();
  });

  test("Threads queries v1.0 insights and returns null for impressions/reach/saves/clicks", async () => {
    const client = makeStubClient((url) => {
      if (url.includes("/insights?")) {
        return {
          body: {
            data: [
              { name: "views", values: [{ value: 910 }] },
              { name: "likes", values: [{ value: 44 }] },
              { name: "replies", values: [{ value: 6 }] },
              { name: "reposts", values: [{ value: 5 }] },
              { name: "quotes", values: [{ value: 2 }] },
            ],
          },
        };
      }
      return {
        body: {
          data: [
            {
              id: "th_post_1",
              permalink: "https://www.threads.net/@peal/post/th_post_1",
              timestamp: "2026-12-18T12:00:00.000Z",
            },
          ],
        },
      };
    });

    const rows = await Effect.runPromise(
      makeThreadsAdapter(client).fetchNativePosts(makeCredentials("th_user_1"), 10),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.views).toBe(910);
    expect(rows[0]?.likes).toBe(44);
    expect(rows[0]?.comments).toBe(6);
    // Quotes have a field of their own, so they are not counted among the shares.
    expect(rows[0]?.shares).toBe(5);
    expect(rows[0]?.quotes).toBe(2);
    expect(rows[0]?.impressions).toBeNull();
    expect(rows[0]?.reach).toBeNull();
    expect(rows[0]?.saves).toBeNull();
  });

  it.effect("LinkedIn asks for the statistics of shares and of ugcPosts in separate requests", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_766_050_000_000 + 180 * DAY_MS);
      const page = makeLinkedInPage({
        posts: [
          {
            commentary:
              "Hi @[Northstar \\(EU\\)](urn:li:organization:7) {hashtag|\\#|launch} \\| today",
            id: "urn:li:share:999",
          },
          { id: "urn:li:ugcPost:888" },
          { id: "urn:li:share:777" },
          { id: "urn:li:activity:666" },
          { id: "urn:li:share:555", publishedAt: 1_766_050_000_000 - 200 * DAY_MS },
        ],
        statsOf: {
          "urn:li:share:999": {
            clickCount: 41,
            commentCount: 9,
            impressionCount: 2800,
            likeCount: -2,
            shareCount: 18,
            uniqueImpressionsCount: 1950,
          },
          "urn:li:ugcPost:888": { likeCount: 5 },
        },
      });

      const rows = yield* makeLinkedInAdapter(page.client).fetchNativePosts(linkedInPage, 10);

      assert.deepStrictEqual([...page.versions], ["202611"]);
      assert.deepStrictEqual(
        page.statsUrls.map((url) => url.slice(url.indexOf("&") + 1)).toSorted(),
        [
          "organizationalEntity=urn%3Ali%3Aorganization%3A42&shares=List(urn%3Ali%3Ashare%3A999,urn%3Ali%3Ashare%3A777,urn%3Ali%3Ashare%3A555)",
          "organizationalEntity=urn%3Ali%3Aorganization%3A42&ugcPosts=List(urn%3Ali%3AugcPost%3A888)",
        ],
      );
      const [share, ugcPost, omitted, unsupported, outOfWindow] = rows;
      assert.deepStrictEqual(share, {
        caption: "Hi @Northstar (EU) #launch | today",
        clicks: 41,
        comments: 9,
        externalPostId: "urn:li:share:999",
        failedMetricFields: [],
        impressions: 2800,
        likes: 0,
        permalink: "https://www.linkedin.com/feed/update/urn:li:share:999",
        platform: "linkedin",
        publishedAtIso: "2025-12-18T09:26:40.000Z",
        reach: 1950,
        saves: null,
        shares: 18,
        source: "native",
        views: null,
      });
      assert.strictEqual(ugcPost?.likes, 5);
      assert.isNull(ugcPost?.clicks);
      assert.isNull(ugcPost?.caption);
      // LinkedIn leaves out a post whose counts are all zero.
      assert.strictEqual(omitted?.impressions, 0);
      assert.isNull(unsupported?.impressions);
      // It covers 12 months, so nothing is known of a post older than that.
      assert.isNull(outOfWindow?.impressions);
      assert.deepStrictEqual(outOfWindow?.failedMetricFields, []);
    }),
  );

  it.effect("LinkedIn reads 25 posts as 20 and 5, and loses only the batch that failed", () =>
    Effect.gen(function* () {
      const urns = Array.from({ length: 25 }, (_, index) => `urn:li:share:${String(index + 1)}`);
      const page = makeLinkedInPage({
        posts: urns.map((id) => ({ id })),
        refusesStatsOf: "urn:li:share:25",
        statsOf: Object.fromEntries(urns.map((urn) => [urn, { impressionCount: 10 }])),
      });

      const rows = yield* makeLinkedInAdapter(page.client)
        .fetchNativePosts(linkedInPage, 25)
        .pipe(LinkedInRetry.none);

      assert.deepStrictEqual(
        page.statsUrls
          .map((url) => url.split("Ashare%3A").length - 1)
          .toSorted((left, right) => right - left),
        [20, 5],
      );
      const failed = rows.filter((row) => (row.failedMetricFields ?? []).length > 0);
      assert.deepStrictEqual(
        failed.map((row) => row.externalPostId),
        urns.slice(20),
      );
      assert.deepStrictEqual(failed[0]?.failedMetricFields, [
        "clicks",
        "comments",
        "impressions",
        "likes",
        "reach",
        "shares",
      ]);
      assert.isNull(failed[0]?.impressions);
      assert.strictEqual(rows[19]?.impressions, 10);
    }),
  );

  test("X makes ZERO HTTP calls when xAnalyticsOptIn is false/omitted, and fetches public_metrics when opted in", async () => {
    let calls = 0;
    const client = makeStubClient(() => {
      calls += 1;
      return {
        body: {
          data: [
            {
              created_at: "2026-12-18T14:00:00.000Z",
              id: "1900001",
              public_metrics: {
                bookmark_count: 15,
                impression_count: 4200,
                like_count: 88,
                quote_count: 3,
                reply_count: 7,
                retweet_count: 11,
              },
            },
          ],
        },
      };
    });

    const adapter = makeXAdapter(client);
    const optedOut = await Effect.runPromise(
      adapter.fetchNativePosts(makeCredentials("x_u_1"), 10),
    );
    expect(optedOut).toEqual([]);
    expect(calls).toBe(0);

    const optedIn = await Effect.runPromise(
      adapter.fetchNativePosts(makeCredentials("x_u_1", "@peal"), 10, { xAnalyticsOptIn: true }),
    );
    expect(calls).toBe(1);
    expect(optedIn[0]?.impressions).toBe(4200);
    expect(optedIn[0]?.saves).toBe(15);
    expect(optedIn[0]?.shares).toBe(14);
    expect(optedIn[0]?.views).toBeNull();
    expect(optedIn[0]?.reach).toBeNull();
    expect(optedIn[0]?.clicks).toBeNull();
  });

  test("YouTube maps viewCount to views (never impressions) and Bluesky leaves views/impressions/reach/clicks/saves null", async () => {
    const ytClient = makeStubClient((url) => {
      if (url.includes("/channels")) {
        return {
          body: { items: [{ contentDetails: { relatedPlaylists: { uploads: "UU123" } } }] },
        };
      }
      if (url.includes("/playlistItems")) {
        return { body: { items: [{ contentDetails: { videoId: "yt_vid_9" } }] } };
      }
      return {
        body: {
          items: [
            {
              id: "yt_vid_9",
              snippet: { publishedAt: "2026-12-18T15:00:00.000Z" },
              statistics: { commentCount: "12", likeCount: "340", viewCount: "9876" },
            },
          ],
        },
      };
    });

    const ytRows = await Effect.runPromise(
      makeYouTubeAdapter(ytClient).fetchNativePosts(makeCredentials("UC123"), 5),
    );
    expect(ytRows[0]?.views).toBe(9876);
    expect(ytRows[0]?.impressions).toBeNull();
    expect(ytRows[0]?.reach).toBeNull();
    expect(ytRows[0]?.saves).toBeNull();
    expect(ytRows[0]?.shares).toBeNull();

    const bskyClient = makeStubClient(() => ({
      body: {
        feed: [
          {
            post: {
              indexedAt: "2026-12-18T16:00:00.000Z",
              likeCount: 25,
              replyCount: 4,
              repostCount: 6,
              uri: "at://did:plc:abc/app.bsky.feed.post/3k1",
            },
          },
        ],
      },
    }));

    const bskyRows = await Effect.runPromise(
      makeBlueskyAdapter({
        apiClient: bskyClient,
        mediaClient: bskyClient,
        uploadClient: bskyClient,
      }).fetchNativePosts(makeCredentials("did:plc:abc", "peal.bsky.social"), 5),
    );
    expect(bskyRows[0]?.views).toBeNull();
    expect(bskyRows[0]?.impressions).toBeNull();
    expect(bskyRows[0]?.reach).toBeNull();
    expect(bskyRows[0]?.clicks).toBeNull();
    expect(bskyRows[0]?.saves).toBeNull();
    expect(bskyRows[0]?.likes).toBe(25);
    expect(bskyRows[0]?.comments).toBe(4);
    expect(bskyRows[0]?.shares).toBe(6);
  });

  test("Adaptive polling tier & Meta X-App-Usage backpressure helpers work deterministically", () => {
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;
    expect(selectPollingTier(2 * hour)).toBe("hot");
    expect(selectPollingTier(day, true)).toBe("hot");
    expect(selectPollingTier(day + 1, true)).toBe("frozen");
    expect(selectPollingTier(day + 1, false)).toBe("warm");
    expect(selectPollingTier(3 * day)).toBe("warm");
    expect(selectPollingTier(15 * day)).toBe("cool");
    expect(selectPollingTier(45 * day)).toBe("frozen");

    expect(evaluateMetaUsageHeader(null)).toEqual({ action: "normal", maxPct: 0 });
    expect(evaluateMetaUsageHeader('{"call_count":55,"total_time":40}')).toEqual({
      action: "normal",
      maxPct: 55,
    });
    expect(evaluateMetaUsageHeader('{"call_count":74,"total_cputime":20}')).toEqual({
      action: "slow_down",
      maxPct: 74,
    });
    expect(evaluateMetaUsageHeader('{"call_count":42,"total_time":88}')).toEqual({
      action: "pause",
      maxPct: 88,
    });
  });
});

/** Asserts the fields in `expected`, whatever else `actual` has. */
const assertHas = <Row>(actual: Row | undefined, expected: Partial<Row>) => {
  assert.deepStrictEqual({ ...actual, ...expected }, { ...actual });
};

const sweepOf = (harness: Effect.Success<ReturnType<typeof makeMetricsSyncHarness>>) => {
  const run = syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
    Effect.provide(harness.sharedLayer),
    Effect.tap(() => harness.drain),
  );
  const listed = (metricKey: string) =>
    Effect.gen(function* () {
      yield* harness.drain;
      const view = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
        headers: harness.ownerHeaders,
      });

      return view?.organicPosts[metricKey];
    });
  const snapshots = Effect.gen(function* () {
    const { items } = yield* harness.platformStore.listAnalyticsSnapshots({
      limit: 50,
      scope: "organic_post",
      workspaceId: harness.workspaceId,
    });

    return yield* Effect.forEach(
      items,
      (item) =>
        Schema.decodeEffect(Schema.fromJsonString(OrganicPostMetricSnapshot))(item.payloadJson),
      { concurrency: 1 },
    );
  });

  return { listed, run, snapshots };
};

const unreadInsights = {
  failedMetricFields: ["views", "reach", "saves", "shares"],
  reach: null,
  saves: null,
  shares: null,
  views: null,
} as const satisfies Partial<NativePostMetricRow>;

describe("a metrics sweep", () => {
  it.effect(
    "keeps the stored numbers when insights answer 429, and stores the ones it did read",
    () =>
      Effect.gen(function* () {
        let likes = 210;
        let areInsightsLimited = false;
        const client = makeStubClient((url) => {
          if (!url.includes("/insights")) {
            return {
              body: {
                data: [
                  {
                    comments_count: 14,
                    id: "ig_1",
                    like_count: likes,
                    permalink: "https://www.instagram.com/p/ig_1/",
                    timestamp: "2026-12-24T10:00:00.000Z",
                  },
                ],
              },
            };
          }

          return areInsightsLimited
            ? { body: {}, status: 429 }
            : {
                body: {
                  data: [
                    { name: "views", values: [{ value: 1850 }] },
                    { name: "reach", values: [{ value: 1420 }] },
                    { name: "saved", values: [{ value: 37 }] },
                    { name: "shares", values: [{ value: 19 }] },
                  ],
                },
              };
        });
        const harness = yield* makeMetricsSyncHarness(({ credentials }) =>
          makeInstagramAdapter(client).fetchNativePosts(credentials, 25).pipe(MetaRetry.none),
        );
        yield* harness.connectSocial("sa_ig", "instagram");
        const sweep = sweepOf(harness);
        yield* sweep.run;

        yield* TestClock.adjust("1 day");
        areInsightsLimited = true;
        likes = 230;
        yield* sweep.run;

        const kept = { comments: 14, likes: 230, reach: 1420, saves: 37, shares: 19, views: 1850 };
        const listed = yield* sweep.listed("sa_ig:ig_1");
        assertHas(listed, kept);
        const snapshots = yield* sweep.snapshots;
        assert.deepStrictEqual(
          snapshots.map((snapshot) => snapshot.snapshotDate),
          ["2026-12-25", "2026-12-26"],
        );
        assertHas(snapshots[1], kept);
      }).pipe(Effect.scoped),
  );

  it.effect("writes nothing about a post when none of its numbers could be read", () =>
    Effect.gen(function* () {
      let areInsightsLimited = true;
      const client = makeStubClient((url) => {
        if (!url.includes("/insights")) {
          return { body: { data: [{ id: "th_1", timestamp: "2026-12-24T10:00:00.000Z" }] } };
        }

        return areInsightsLimited
          ? { body: {}, status: 500 }
          : { body: { data: [{ name: "views", values: [{ value: 910 }] }] } };
      });
      const harness = yield* makeMetricsSyncHarness(({ credentials }) =>
        makeThreadsAdapter(client).fetchNativePosts(credentials, 25).pipe(ThreadsRetry.none),
      );
      yield* harness.connectSocial("sa_th", "threads");
      const sweep = sweepOf(harness);

      const first = yield* sweep.run;
      assert.strictEqual(first.organicPostsSynced, 0);
      const listedAfterFailure = yield* sweep.listed("sa_th:th_1");
      assert.isUndefined(listedAfterFailure);

      areInsightsLimited = false;
      yield* sweep.run;
      const read = yield* sweep.snapshots;

      yield* TestClock.adjust("1 day");
      areInsightsLimited = true;
      yield* sweep.run;
      const listed = yield* sweep.listed("sa_th:th_1");
      assert.strictEqual(listed?.views, 910);
      const afterSecondFailure = yield* sweep.snapshots;
      assert.lengthOf(read, 1);
      assert.deepStrictEqual(afterSecondFailure, read);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "falls back on the listed numbers, and leaves a post alone when neither can be read",
    () =>
      Effect.gen(function* () {
        let post = makeOrganicPost("ig_1", { likes: 18, views: 210 });
        const harness = yield* makeMetricsSyncHarness(() =>
          Effect.succeed([post, makeOrganicPost("ig_2")]),
        );
        yield* harness.connectSocial("sa_ig", "instagram");
        const sweep = sweepOf(harness);
        yield* sweep.run;
        yield* harness.drain;

        const brokenSnapshots = Layer.succeed(PlatformStore, {
          ...harness.platformStore,
          getLatestOrganicPostSnapshotsByKeys: () =>
            Effect.fail(new PlatformStoreError({ reason: "Synthetic outage" })),
        });
        const run = (spy: ReturnType<typeof makePealSpy>) =>
          syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide([harness.sharedLayer, brokenSnapshots, spy.layer]),
          );

        post = { ...post, ...unreadInsights, likes: 19 };
        const spy = makePealSpy(harness.peal);
        yield* run(spy);
        assert.deepStrictEqual(
          spy.recordedCommands.map(({ externalPostId, likes, views }) => [
            externalPostId,
            likes,
            views,
          ]),
          [["ig_1", 19, 210]],
        );

        const blindSpy = makePealSpy(harness.peal, {
          workspaceOrganicAnalyticsGet: () => Effect.die(new Error("Synthetic defect")),
        });
        yield* run(blindSpy);
        assert.deepStrictEqual(
          blindSpy.recordedCommands.map(({ externalPostId }) => externalPostId),
          ["ig_2"],
        );
      }).pipe(Effect.scoped),
  );

  it.effect("reads rows stored with 0 for unknown numbers, and replaces those with null", () =>
    Effect.gen(function* () {
      const legacyRow = {
        comments: 4,
        impressions: 0,
        likes: 18,
        platform: "instagram",
        postId: null,
        saves: 0,
        shares: 0,
        source: "native",
        views: 0,
      } as const;
      const { state, version } = WorkspaceAnalytics.definition;
      // Another version would leave every stored list behind.
      assert.strictEqual(version, 1);
      if (state === undefined) {
        return yield* Effect.die("WorkspaceAnalytics has no state");
      }
      const decoded = yield* Schema.decodeEffect(Schema.toCodecJson(state))({
        organicPosts: { "sa_ig:ig_1": legacyRow },
        paidCampaigns: {},
      });
      assert.deepStrictEqual(decoded.organicPosts["sa_ig:ig_1"], legacyRow);

      const harness = yield* makeMetricsSyncHarness(() =>
        Effect.succeed([
          makeOrganicPost("ig_1", {
            impressions: null,
            quotes: 0,
            saves: null,
            shares: 0,
            views: null,
          }),
        ]),
      );
      const socialAccountId = yield* harness.connectSocial("sa_ig", "instagram");
      const headers = yield* harness.auth.internalSystemHeaders("social-analytics-test");
      yield* harness.peal.RecordOrganicPostMetrics(
        new RecordOrganicPostMetrics({
          clicks: 0,
          comments: 4,
          externalPostId: "ig_1",
          impressions: 0,
          likes: 18,
          metricKey: PostMetricKey.make("sa_ig:ig_1"),
          platform: "instagram",
          postId: null,
          publishedAt: DateTime.makeUnsafe("2026-12-24T12:00:00.000Z"),
          saves: 0,
          shares: 0,
          socialAccountId,
          source: "native",
          syncedAt: DateTime.makeUnsafe(BASE_MS),
          views: 0,
          workspaceId: harness.workspaceId,
        }),
        { headers },
      );
      const sweep = sweepOf(harness);
      yield* sweep.run;

      const healed = yield* sweep.listed("sa_ig:ig_1");
      assertHas(healed, {
        clicks: null,
        comments: 4,
        externalPostId: "ig_1",
        impressions: null,
        likes: 18,
        permalink: "https://example.test/posts/ig_1",
        quotes: 0,
        reach: 95,
        saves: null,
        shares: 0,
        views: null,
      });
    }).pipe(Effect.scoped),
  );

  it.effect("credits a post Peal published to its Peal post, and no other", () =>
    Effect.gen(function* () {
      const harness = yield* makeMetricsSyncHarness(() =>
        Effect.succeed(
          ["urn:li:share:1", "urn:li:share:2"].map((id) =>
            makeOrganicPost(id, {
              caption: `Text on LinkedIn of ${id}`,
              permalink: `https://www.linkedin.com/feed/update/${id}`,
              platform: "linkedin",
              quotes: 3,
            }),
          ),
        ),
      );
      yield* harness.connectSocial("sa_0", "linkedin");
      const headers = yield* harness.auth.internalSystemHeaders("social-analytics-test");
      const posts = postsOf(harness.peal, headers, harness.workspaceId);
      yield* posts.create("post_launch");
      yield* posts.schedule("post_launch", "2026-12-25T11:00:00.000Z");
      yield* posts.publish("post_launch", [null]);
      yield* harness.peal.RecordTargetOutcome(
        new RecordTargetOutcome({
          failureReason: null,
          liveVerification: "verifiedPublic",
          permalink: "https://www.linkedin.com/feed/update/urn:li:share:1",
          platformPostId: "urn:li:share:1",
          postId: PostId.make("post_launch"),
          status: "published",
          targetId: PostTargetId.make("tgt_0"),
          workspaceId: harness.workspaceId,
        }),
        { headers },
      );
      yield* harness.drain;
      const sweep = sweepOf(harness);
      yield* sweep.run;

      const ours = {
        caption: "Synthetic copy of post_launch",
        permalink: "https://www.linkedin.com/feed/update/urn:li:share:1",
        postId: PostId.make("post_launch"),
        quotes: 3,
      };
      const theirs = {
        caption: "Text on LinkedIn of urn:li:share:2",
        permalink: "https://www.linkedin.com/feed/update/urn:li:share:2",
        postId: null,
        quotes: 3,
      };
      const listedOurs = yield* sweep.listed("sa_0:urn:li:share:1");
      const listedTheirs = yield* sweep.listed("sa_0:urn:li:share:2");
      assertHas(listedOurs, { ...ours, source: "peal" });
      assertHas(listedTheirs, { ...theirs, source: "native" });
      const snapshots = yield* sweep.snapshots;
      assertHas(snapshots[0], ours);
      assertHas(snapshots[1], theirs);
      assert.strictEqual(
        DateTime.formatIso(snapshots[0]?.publishedAt ?? DateTime.makeUnsafe(0)),
        "2026-12-24T12:00:00.000Z",
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stores text and an address PostgreSQL and the list accept, and one date for a post",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeMetricsSyncHarness(() =>
          Effect.gen(function* () {
            const now = yield* DateTime.now;
            // What an adapter answers for a post the network gives no date for.
            const publishedAtIso = DateTime.formatIso(now);

            return [
              makeOrganicPost("ig_1", {
                caption: ` \0${"a".repeat(159)}😀`,
                permalink: `https://example.test/${"a".repeat(2048)}`,
                publishedAtIso,
              }),
              makeOrganicPost("ig_2", {
                caption: " ",
                permalink: "javascript:alert(1)",
                publishedAtIso,
              }),
            ];
          }),
        );
        yield* harness.connectSocial("sa_ig", "instagram");
        const sweep = sweepOf(harness);
        yield* sweep.run;
        yield* TestClock.adjust("1 hour");
        yield* sweep.run;

        const cut = yield* sweep.listed("sa_ig:ig_1");
        assert.strictEqual(cut?.caption, "a".repeat(159));
        assert.isNull(cut?.permalink);
        assert.strictEqual(
          cut?.publishedAt === undefined ? null : DateTime.toEpochMillis(cut.publishedAt),
          BASE_MS,
        );
        const blank = yield* sweep.listed("sa_ig:ig_2");
        assert.isNull(blank?.caption);
        assert.isNull(blank?.permalink);
      }).pipe(Effect.scoped),
  );
});
