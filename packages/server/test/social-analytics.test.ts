import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import { makeBlueskyAdapter } from "../src/adapters/social/BlueskyAdapter.ts";
import { makeFacebookAdapter } from "../src/adapters/social/FacebookAdapter.ts";
import { makeInstagramAdapter } from "../src/adapters/social/InstagramAdapter.ts";
import { makeLinkedInAdapter } from "../src/adapters/social/LinkedInAdapter.ts";
import { makeThreadsAdapter } from "../src/adapters/social/ThreadsAdapter.ts";
import { makeTikTokAdapter } from "../src/adapters/social/TikTokAdapter.ts";
import { makeXAdapter } from "../src/adapters/social/XAdapter.ts";
import { makeYouTubeAdapter } from "../src/adapters/social/YouTubeAdapter.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { evaluateMetaUsageHeader, selectPollingTier } from "../src/workers/MetricsSyncWorker.ts";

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

  test("Facebook Pages uses `post_media_view` (never purged post_impressions) and keeps impressions/saves null", async () => {
    const urls: string[] = [];
    const client = makeStubClient((url) => {
      urls.push(url);
      if (url.includes("/published_posts")) {
        return {
          body: {
            data: [
              {
                comments: { summary: { total_count: 8 } },
                created_time: "2026-12-18T11:00:00.000Z",
                id: "fb_page_1_post_9",
                permalink_url: "https://www.facebook.com/fb_page_1_post_9",
                reactions: { summary: { total_count: 95 } },
                shares: { count: 12 },
              },
            ],
          },
        };
      }
      return {
        body: {
          data: [
            { name: "post_media_view", values: [{ value: 3200 }] },
            { name: "post_total_media_view_unique", values: [{ value: 2400 }] },
          ],
        },
      };
    });

    const rows = await Effect.runPromise(
      makeFacebookAdapter(client).fetchNativePosts(makeCredentials("fb_page_1"), 10),
    );

    expect(urls.some((url) => url.includes("post_media_view"))).toBe(true);
    expect(urls.some((url) => url.includes("post_impressions"))).toBe(false);
    expect(rows[0]?.views).toBe(3200);
    expect(rows[0]?.reach).toBe(2400);
    expect(rows[0]?.impressions).toBeNull();
    expect(rows[0]?.saves).toBeNull();
  });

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
    expect(rows[0]?.shares).toBe(7);
    expect(rows[0]?.impressions).toBeNull();
    expect(rows[0]?.reach).toBeNull();
    expect(rows[0]?.saves).toBeNull();
  });

  test("LinkedIn org fetches organizationalEntityShareStatistics with Linkedin-Version 202611 and keeps views/saves null", async () => {
    let seenVersionHeader = "";
    const client = makeStubClient((url, _method, headers) => {
      if (url.includes("organizationalEntityShareStatistics")) {
        seenVersionHeader = headers["linkedin-version"] ?? "";
        return {
          body: {
            elements: [
              {
                totalShareStatistics: {
                  clickCount: 41,
                  commentCount: 9,
                  impressionCount: 2800,
                  likeCount: 110,
                  shareCount: 18,
                  uniqueImpressionsCount: 1950,
                },
                ugcPost: "urn:li:share:999",
              },
            ],
          },
        };
      }
      return {
        body: {
          elements: [{ id: "urn:li:share:999", publishedAt: 1_766_050_000_000 }],
        },
      };
    });

    const rows = await Effect.runPromise(
      makeLinkedInAdapter(client).fetchNativePosts(makeCredentials("urn:li:organization:42"), 10),
    );

    expect(seenVersionHeader).toBe("202611");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.impressions).toBe(2800);
    expect(rows[0]?.reach).toBe(1950);
    expect(rows[0]?.clicks).toBe(41);
    expect(rows[0]?.views).toBeNull();
    expect(rows[0]?.saves).toBeNull();
  });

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
