import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { blueskyAdapter } from "../../src/Platforms/Bluesky/BlueskyAdapter.ts";
import { metricsOf, NoFiles } from "../../src/Platforms/CountMetrics.ts";
import { linkedinMetrics } from "../../src/Platforms/LinkedIn/LinkedInMetrics.ts";
import { mastodonAdapter } from "../../src/Platforms/Mastodon/MastodonAdapter.ts";
import { MemoryMastodonApps } from "../../src/Platforms/Mastodon/MastodonApps.ts";
import { metaMetrics } from "../../src/Platforms/Meta/MetaMetrics.ts";
import { pinterestMetrics } from "../../src/Platforms/Pinterest/PinterestMetrics.ts";
import { PlatformHttp, type PlatformAnswer } from "../../src/Platforms/PlatformHttp.ts";
import { tiktokMetrics } from "../../src/Platforms/TikTok/TikTokMetrics.ts";
import { xMetrics } from "../../src/Platforms/X/XMetrics.ts";
import { youtubeMetrics } from "../../src/Platforms/YouTube/YouTubeMetrics.ts";
import { hosts } from "./metaFake.ts";
import { app } from "./metaSupport.ts";
import { socialAccountId } from "./support.ts";

// Synthetic HTTP unit tests verifying `listPosts` external-post discovery across
// all 10 platforms: Facebook, Instagram, Threads, LinkedIn Pages, TikTok,
// YouTube, X, Pinterest, Bluesky, and Mastodon.

const okJson = (body: unknown): PlatformAnswer => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const stubHttp = (handler: (url: URL, method: string) => PlatformAnswer) =>
  Layer.succeed(PlatformHttp, {
    send: (request) => Effect.succeed(handler(request.url, request.method)),
  });

const syntheticClient = {
  clientId: "synthetic",
  clientSecret: Redacted.make("synthetic"),
};

const readCall = (
  accessToken: string,
  account?: { readonly id: string; readonly server?: string | null },
  scopes: ReadonlyArray<string> = [],
) => ({
  socialAccountId,
  secret: {
    accessToken,
    refreshToken: null,
    ...(account === undefined
      ? {}
      : { account: { id: account.id, server: account.server ?? null } }),
  },
  scopes,
  limit: 25,
});

describe("platform external-post listing (listPosts)", () => {
  it.effect("Facebook, Instagram (skipping stories), and Threads list external posts", () =>
    Effect.gen(function* () {
      const http = stubHttp((url) => {
        if (url.pathname.includes("/published_posts")) {
          return okJson({
            data: [
              {
                id: "fb_ext_1",
                created_time: "2026-11-01T12:00:00+0000",
                permalink_url: "https://facebook.test/p/1",
                reactions: { summary: { total_count: 14 } },
                comments: { summary: { total_count: 3 } },
                shares: { count: 2 },
              },
            ],
          });
        }
        if (url.pathname.includes("/media")) {
          return okJson({
            data: [
              {
                id: "ig_story_skip",
                timestamp: "2026-11-01T12:00:00+0000",
                media_product_type: "STORY",
              },
              {
                id: "ig_ext_1",
                timestamp: "2026-11-02T12:00:00+0000",
                permalink: "https://instagram.test/p/1",
                media_product_type: "REELS",
                like_count: 42,
                comments_count: 7,
              },
            ],
          });
        }
        if (url.pathname.includes("/threads")) {
          return okJson({
            data: [
              {
                id: "th_ext_1",
                timestamp: "2026-11-03T12:00:00+0000",
                permalink: "https://threads.test/@u/post/1",
              },
            ],
          });
        }
        return okJson({ data: [] });
      });

      const readers = yield* metaMetrics({ meta: app, hosts }).pipe(Effect.provide(http));
      const fbPosts = yield* readers.facebook.listPosts!(
        readCall("synthetic-fb", { id: "page_1" }),
      );
      assert.strictEqual(fbPosts.length, 1);
      assert.strictEqual(fbPosts[0]?.platformPostId, "fb_ext_1");
      assert.strictEqual(fbPosts[0]?.metrics?.likes, 14);
      assert.strictEqual(fbPosts[0]?.metrics?.shares, 2);

      const igPosts = yield* readers.instagram.listPosts!(
        readCall("synthetic-ig", { id: "ig_1", server: "instagramLogin" }),
      );
      assert.strictEqual(igPosts.length, 1);
      assert.strictEqual(igPosts[0]?.platformPostId, "ig_ext_1");
      assert.strictEqual(igPosts[0]?.metrics?.likes, 42);

      const thPosts = yield* readers.threads.listPosts!(readCall("synthetic-th", { id: "th_1" }));
      assert.strictEqual(thPosts.length, 1);
      assert.strictEqual(thPosts[0]?.platformPostId, "th_ext_1");
      assert.isNull(thPosts[0]?.metrics);
    }),
  );

  it.effect("LinkedIn Pages lists posts and skips personal profiles", () =>
    Effect.gen(function* () {
      const http = stubHttp(() =>
        okJson({
          elements: [{ id: "urn:li:share:123", createdAt: Date.parse("2026-11-04T09:00:00Z") }],
        }),
      );
      const reader = yield* linkedinMetrics({
        api: new URL("https://linkedin.test"),
        authorization: new URL("https://linkedin.test/oauth"),
        token: new URL("https://linkedin.test/oauth/token"),
        version: "202601",
        profiles: null,
        pages: syntheticClient,
        inbox: false,
        dailyCommentCalls: { app: 100, perMember: 10 },
        processingPoll: Duration.millis(10),
        processingPolls: 2,
      }).pipe(Effect.provide(http));

      const pagePosts = yield* reader.listPosts!(
        readCall("synthetic-li", { id: "urn:li:organization:42" }, ["rw_organization_admin"]),
      );
      assert.strictEqual(pagePosts.length, 1);
      assert.strictEqual(pagePosts[0]?.platformPostId, "urn:li:share:123");

      const personalPosts = yield* reader.listPosts!(
        readCall("synthetic-li", { id: "urn:li:person:99" }, ["rw_organization_admin"]),
      ).pipe(Effect.flip);
      assert.strictEqual(personalPosts._tag, "Unreadable");
      if (personalPosts._tag === "Unreadable") {
        assert.strictEqual(personalPosts.reason, "unsupported");
      }
    }),
  );

  it.effect("TikTok lists videos with inline views and engagement counts", () =>
    Effect.gen(function* () {
      const http = stubHttp(() =>
        okJson({
          data: {
            videos: [
              {
                id: "7123456789012345678",
                create_time: Math.floor(Date.parse("2026-11-05T08:00:00Z") / 1000),
                share_url: "https://tiktok.test/@u/video/1",
                like_count: 100,
                comment_count: 12,
                share_count: 8,
                view_count: 3500,
              },
            ],
          },
          error: { code: "ok" },
        }),
      );
      const reader = yield* tiktokMetrics({
        api: new URL("https://tiktok.test"),
        authorization: new URL("https://tiktok.test/oauth"),
        clientKey: "synthetic",
        clientSecret: Redacted.make("synthetic"),
        pullFrom: Option.none(),
      }).pipe(Effect.provide(http));

      const posts = yield* reader.listPosts!(
        readCall("synthetic-tt", { id: "open-1" }, ["video.list"]),
      );
      assert.strictEqual(posts.length, 1);
      assert.strictEqual(posts[0]?.platformPostId, "7123456789012345678");
      assert.strictEqual(posts[0]?.metrics?.views, 3500);
      assert.strictEqual(posts[0]?.metrics?.likes, 100);
    }),
  );

  it.effect("YouTube lists uploads playlist videos with inline views", () =>
    Effect.gen(function* () {
      const http = stubHttp((url) => {
        if (url.pathname.includes("/channels")) {
          return okJson({
            items: [{ contentDetails: { relatedPlaylists: { uploads: "UU_123" } } }],
          });
        }
        if (url.pathname.includes("/playlistItems")) {
          return okJson({
            items: [
              {
                contentDetails: {
                  videoId: "yt_ext_1",
                  videoPublishedAt: "2026-11-06T10:00:00Z",
                },
              },
            ],
          });
        }
        return okJson({
          items: [
            {
              id: "yt_ext_1",
              snippet: { publishedAt: "2026-11-06T10:00:00Z" },
              statistics: { likeCount: "80", commentCount: "6", viewCount: "4200" },
            },
          ],
        });
      });
      const reader = yield* youtubeMetrics.pipe(Effect.provide(http));

      const posts = yield* reader.listPosts!(readCall("synthetic-yt", { id: "ch_1" }));
      assert.strictEqual(posts.length, 1);
      assert.strictEqual(posts[0]?.platformPostId, "yt_ext_1");
      assert.strictEqual(posts[0]?.metrics?.views, 4200);
      assert.strictEqual(posts[0]?.metrics?.likes, 80);
    }),
  );

  it.effect("X lists user tweets with inline impressions and included media video views", () =>
    Effect.gen(function* () {
      const http = stubHttp(() =>
        okJson({
          data: [
            {
              id: "x_ext_1",
              created_at: "2026-11-07T15:00:00Z",
              attachments: { media_keys: ["m_1"] },
              public_metrics: {
                like_count: 15,
                reply_count: 2,
                retweet_count: 4,
                quote_count: 1,
                impression_count: 900,
                bookmark_count: 3,
              },
            },
          ],
          includes: {
            media: [{ media_key: "m_1", type: "video", public_metrics: { view_count: 640 } }],
          },
        }),
      );
      const reader = yield* xMetrics({
        api: new URL("https://x.test"),
        authorization: new URL("https://x.test/oauth"),
        client: syntheticClient,
        processingPoll: Duration.millis(10),
        processingPolls: 2,
      }).pipe(Effect.provide(http));

      const posts = yield* reader.listPosts!(
        readCall("synthetic-x", { id: "u_1" }, ["tweet.read", "users.read"]),
      );
      assert.strictEqual(posts.length, 1);
      assert.strictEqual(posts[0]?.platformPostId, "x_ext_1");
      assert.strictEqual(posts[0]?.metrics?.impressions, 900);
      assert.strictEqual(posts[0]?.metrics?.views, 640);
      assert.strictEqual(posts[0]?.metrics?.saves, 3);
    }),
  );

  it.effect("Pinterest lists recent pins", () =>
    Effect.gen(function* () {
      const http = stubHttp(() =>
        okJson({
          items: [{ id: "1234567890", created_at: "2026-11-08T11:00:00Z" }],
        }),
      );
      const reader = yield* pinterestMetrics({
        client: syntheticClient,
        api: new URL("https://pinterest.test"),
        authorization: new URL("https://pinterest.test/oauth"),
        processingPoll: Duration.millis(10),
        processingPolls: 2,
      }).pipe(Effect.provide(http));

      const posts = yield* reader.listPosts!(readCall("synthetic-pin", { id: "p_1" }));
      assert.strictEqual(posts.length, 1);
      assert.strictEqual(posts[0]?.platformPostId, "1234567890");
      assert.strictEqual(posts[0]?.permalink, "https://www.pinterest.com/pin/1234567890/");
    }),
  );

  it.effect("Bluesky and Mastodon list authored posts (skipping reposts and direct messages)", () =>
    Effect.gen(function* () {
      const http = stubHttp((url) => {
        if (url.pathname.includes("getAuthorFeed")) {
          return okJson({
            feed: [
              {
                reason: { $type: "app.bsky.feed.defs#reasonRepost" },
                post: {
                  uri: "at://did:plc:other/app.bsky.feed.post/skip",
                  cid: "c0",
                  author: { did: "did:plc:other", handle: "other.test" },
                  record: { createdAt: "2026-11-09T10:00:00Z" },
                  indexedAt: "2026-11-09T10:00:00Z",
                },
              },
              {
                post: {
                  uri: "at://did:plc:me/app.bsky.feed.post/rkey1",
                  cid: "c1",
                  author: { did: "did:plc:me", handle: "me.test" },
                  record: { createdAt: "2026-11-09T12:00:00Z" },
                  indexedAt: "2026-11-09T12:00:00Z",
                  likeCount: 11,
                  replyCount: 2,
                  repostCount: 3,
                  quoteCount: 1,
                },
              },
            ],
          });
        }
        return okJson([
          {
            id: "masto_dm_skip",
            visibility: "direct",
            created_at: "2026-11-09T12:00:00Z",
          },
          {
            id: "masto_ext_1",
            url: "https://masto.test/@u/1",
            visibility: "public",
            created_at: "2026-11-09T13:00:00Z",
            favourites_count: 9,
            replies_count: 1,
            reblogs_count: 2,
            quotes_count: 0,
          },
        ]);
      });

      const bskyAdapter = yield* blueskyAdapter({
        entryway: new URL("https://bsky.test"),
        appView: new URL("https://appview.test"),
        videoService: new URL("https://video.test"),
      }).pipe(Effect.provide(Layer.merge(http, NoFiles)));
      const bskyReader = metricsOf(bskyAdapter)!;
      const bskyPosts = yield* bskyReader.listPosts!(
        readCall("synthetic-bsky", { id: "did:plc:me", server: "https://bsky.test" }),
      );
      assert.strictEqual(bskyPosts.length, 1);
      assert.strictEqual(bskyPosts[0]?.platformPostId, "at://did:plc:me/app.bsky.feed.post/rkey1");
      assert.strictEqual(bskyPosts[0]?.metrics?.likes, 11);
      assert.strictEqual(bskyPosts[0]?.metrics?.quotes, 1);

      const mastoAdapter = yield* mastodonAdapter({ website: "https://app.peal.test" }).pipe(
        Effect.provide(Layer.mergeAll(http, NoFiles, MemoryMastodonApps)),
      );
      const mastoReader = metricsOf(mastoAdapter)!;
      const mastoPosts = yield* mastoReader.listPosts!(
        readCall("synthetic-masto", { id: "42", server: "https://masto.test" }),
      );
      assert.strictEqual(mastoPosts.length, 1);
      assert.strictEqual(mastoPosts[0]?.platformPostId, "masto_ext_1");
      assert.strictEqual(mastoPosts[0]?.metrics?.likes, 9);
      assert.strictEqual(mastoPosts[0]?.metrics?.quotes, 0);
    }),
  );
});
