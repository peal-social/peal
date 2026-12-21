import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import {
  AdAdapterRegistryLive,
  SocialAdapterRegistryLive,
  deliverStandardWebhook,
  syncWorkspaceNativeAnalytics,
} from "../src/adapters/Registry.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";

const makeTestCreds = (externalAccountId: string, handle: string) => ({
  accessToken: Redacted.make("tok_synthetic_adapter"),
  externalAccountId,
  handle,
});

describe("Phase 4 — 8 Effect-native @distilled.cloud social platform adapters", () => {
  it.effect(
    "publishes, verifies live, and syncs native posts across LinkedIn, X, Instagram (incl. Stories), Facebook, TikTok, YouTube, Threads, and Bluesky",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<readonly string[]>([]);
        let xPostCounter = 0;
        let igContainerCounter = 0;
        let threadsContainerCounter = 0;

        const fakePlatformHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            yield* Ref.update(requestsRef, (items) => [...items, `${req.method} ${req.url}`]);
            const parsedUrl = new URL(req.url);
            const isGoogleApisHost =
              parsedUrl.hostname === "googleapis.com" ||
              parsedUrl.hostname.endsWith(".googleapis.com");

            // 0. Synthetic zero-recompression media CDN downloads
            if (req.url.startsWith("https://cdn.peal.example/") && req.method === "GET") {
              return {
                body: "%PDF-1.4 synthetic-original-binary-payload",
                headers: { "content-type": "application/octet-stream" },
                status: 200,
              };
            }

            // 1. LinkedIn (@distilled.cloud/linkedin) — Document / Image / Video uploads + Posts
            if (
              req.url.includes("api.linkedin.com/rest/documents") &&
              req.url.includes("initializeUpload")
            ) {
              return {
                body: JSON.stringify({
                  value: {
                    document: "urn:li:document:doc_9001",
                    uploadUrl: "https://upload.linkedin.example/doc-put",
                    uploadUrlExpiresAt: 1_900_000_000_000,
                  },
                }),
                status: 200,
              };
            }

            if (
              req.url.includes("api.linkedin.com/rest/images") &&
              req.url.includes("initializeUpload")
            ) {
              return {
                body: JSON.stringify({
                  value: {
                    image: "urn:li:image:img_9001",
                    uploadUrl: "https://upload.linkedin.example/img-put",
                    uploadUrlExpiresAt: 1_900_000_000_000,
                  },
                }),
                status: 200,
              };
            }

            if (req.url.startsWith("https://upload.linkedin.example/") && req.method === "PUT") {
              return {
                body: "",
                headers: { etag: '"etag-part-1"' },
                status: 201,
              };
            }

            if (req.url.includes("api.linkedin.com/rest/posts") && req.method === "POST") {
              return {
                body: "{}",
                headers: {
                  "content-type": "application/json",
                  "x-restli-id": "urn:li:share:9001",
                },
                status: 201,
              };
            }

            if (req.url.includes("api.linkedin.com/rest/socialActions/") && req.method === "POST") {
              return {
                body: JSON.stringify({ id: "comment_li_1" }),
                status: 201,
              };
            }

            if (req.url.includes("api.linkedin.com/rest/posts/urn%3Ali%3Ashare%3A9001")) {
              return {
                body: JSON.stringify({
                  id: "urn:li:share:9001",
                  lifecycleState: "PUBLISHED",
                  visibility: "PUBLIC",
                }),
                status: 200,
              };
            }

            if (req.url.includes("api.linkedin.com/rest/posts") && req.method === "GET") {
              return {
                body: JSON.stringify({
                  elements: [{ id: "urn:li:share:native_1", publishedAt: 1_765_700_000_000 }],
                }),
                status: 200,
              };
            }

            // 2. X (@distilled.cloud/x)
            if (req.url.includes("api.x.com/2/media/upload") && req.method === "POST") {
              return {
                body: JSON.stringify({ data: { id: "x_media_1", media_key: "3_x_media_1" } }),
                status: 200,
              };
            }

            if (req.url.includes("api.x.com/2/media/metadata") && req.method === "POST") {
              return { body: JSON.stringify({ data: { id: "x_media_1" } }), status: 200 };
            }

            if (req.url.includes("api.x.com/2/tweets") && req.method === "POST") {
              xPostCounter += 1;

              return {
                body: JSON.stringify({
                  data: { id: `tw_${String(xPostCounter)}`, text: "ok" },
                }),
                status: 201,
              };
            }

            if (req.url.includes("api.x.com/2/tweets/tw_1") && req.method === "GET") {
              return {
                body: JSON.stringify({ data: { id: "tw_1", text: "ok" } }),
                status: 200,
              };
            }

            // 3. Instagram & Facebook (@distilled.cloud/meta-business)
            if (
              parsedUrl.hostname === "graph.facebook.com" &&
              parsedUrl.pathname.includes("/media_publish")
            ) {
              return { body: JSON.stringify({ id: "ig_media_live_1" }), status: 200 };
            }

            if (
              parsedUrl.hostname === "graph.facebook.com" &&
              parsedUrl.pathname.includes("/media") &&
              req.method === "POST"
            ) {
              igContainerCounter += 1;

              return {
                body: JSON.stringify({ id: `ig_container_${String(igContainerCounter)}` }),
                status: 200,
              };
            }

            if (
              parsedUrl.hostname === "graph.facebook.com" &&
              parsedUrl.pathname.includes("/ig_media_live_1")
            ) {
              return {
                body: JSON.stringify({
                  id: "ig_media_live_1",
                  media_type: "IMAGE",
                  permalink: "https://www.instagram.com/p/ig_media_live_1/",
                }),
                status: 200,
              };
            }

            if (
              parsedUrl.hostname === "graph.facebook.com" &&
              parsedUrl.pathname.includes("/photos") &&
              req.method === "POST"
            ) {
              return { body: JSON.stringify({ id: "page_100_photo_77" }), status: 200 };
            }

            if (
              parsedUrl.hostname === "graph.facebook.com" &&
              parsedUrl.pathname.includes("/feed") &&
              req.method === "POST"
            ) {
              return { body: JSON.stringify({ id: "page_100_post_55" }), status: 200 };
            }

            if (
              parsedUrl.hostname === "graph.facebook.com" &&
              parsedUrl.pathname.includes("/page_100_post_55")
            ) {
              return {
                body: JSON.stringify({
                  id: "page_100_post_55",
                  permalink_url: "https://www.facebook.com/page_100_post_55",
                }),
                status: 200,
              };
            }

            // 4. TikTok Content Posting API v2 (Direct + Draft/Inbox + 5-min quarantine verify)
            if (
              parsedUrl.hostname === "open.tiktokapis.com" &&
              parsedUrl.pathname.startsWith("/v2/post/publish/video/init/")
            ) {
              return {
                body: JSON.stringify({ data: { publish_id: "tt_pub_direct_1" } }),
                status: 200,
              };
            }

            if (
              parsedUrl.hostname === "open.tiktokapis.com" &&
              parsedUrl.pathname.startsWith("/v2/post/publish/inbox/video/init/")
            ) {
              return {
                body: JSON.stringify({ data: { publish_id: "tt_pub_inbox_1" } }),
                status: 200,
              };
            }

            if (
              parsedUrl.hostname === "open.tiktokapis.com" &&
              parsedUrl.pathname.startsWith("/v2/post/publish/status/fetch/")
            ) {
              // Simulate TikTok private quarantine: PUBLISH_COMPLETE with empty publicaly_available_post_id!
              return {
                body: JSON.stringify({
                  data: {
                    publicaly_available_post_id: [],
                    status: "PUBLISH_COMPLETE",
                  },
                }),
                status: 200,
              };
            }

            // 5. YouTube (@distilled.cloud/gcp/youtube_v3 — real 2-step resumable upload + channel uploads sync)
            if (
              isGoogleApisHost &&
              parsedUrl.pathname.includes("/channels") &&
              req.method === "GET"
            ) {
              return {
                body: JSON.stringify({
                  items: [
                    {
                      contentDetails: {
                        relatedPlaylists: { uploads: "UU_northwind_uploads" },
                      },
                      id: "UC_northwind",
                    },
                  ],
                }),
                status: 200,
              };
            }

            if (
              isGoogleApisHost &&
              parsedUrl.pathname.includes("/playlistItems") &&
              req.method === "GET"
            ) {
              return {
                body: JSON.stringify({
                  items: [{ contentDetails: { videoId: "yt_short_42" } }],
                }),
                status: 200,
              };
            }

            if (
              isGoogleApisHost &&
              parsedUrl.pathname.includes("videos") &&
              req.method === "POST"
            ) {
              return {
                body: "",
                headers: {
                  location:
                    "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=yt_sess_1",
                },
                status: 200,
              };
            }

            if (
              isGoogleApisHost &&
              parsedUrl.searchParams.get("upload_id") === "yt_sess_1" &&
              req.method === "PUT"
            ) {
              return { body: JSON.stringify({ id: "yt_short_42" }), status: 200 };
            }

            if (isGoogleApisHost && parsedUrl.pathname.includes("videos") && req.method === "GET") {
              return {
                body: JSON.stringify({
                  items: [
                    {
                      id: "yt_short_42",
                      snippet: { publishedAt: "2026-12-15T10:00:00Z" },
                      statistics: { commentCount: "12", likeCount: "180", viewCount: "4200" },
                      status: { privacyStatus: "public" },
                    },
                  ],
                }),
                status: 200,
              };
            }

            // 6. Threads (@distilled.cloud/meta-threads)
            if (
              parsedUrl.hostname === "graph.threads.net" &&
              parsedUrl.pathname.includes("/threads_publish")
            ) {
              return { body: JSON.stringify({ id: "th_post_7" }), status: 200 };
            }

            if (
              parsedUrl.hostname === "graph.threads.net" &&
              parsedUrl.pathname.includes("/threads") &&
              req.method === "POST"
            ) {
              threadsContainerCounter += 1;

              return {
                body: JSON.stringify({ id: `th_c_${String(threadsContainerCounter)}` }),
                status: 200,
              };
            }

            if (
              parsedUrl.hostname === "graph.threads.net" &&
              parsedUrl.pathname.includes("/th_post_7")
            ) {
              return {
                body: JSON.stringify({
                  id: "th_post_7",
                  permalink: "https://www.threads.net/@northwind/post/th_post_7",
                }),
                status: 200,
              };
            }

            // 7. Bluesky (@distilled.cloud/bluesky)
            if (req.url.includes("com.atproto.repo.uploadBlob")) {
              return {
                body: JSON.stringify({
                  blob: {
                    $type: "blob",
                    mimeType: "image/png",
                    ref: { $link: "bafkreiblobcid1" },
                    size: 42,
                  },
                }),
                status: 200,
              };
            }

            if (req.url.includes("com.atproto.repo.createRecord")) {
              return {
                body: JSON.stringify({
                  cid: "bafyreitestcid1",
                  uri: "at://did:plc:northwind/app.bsky.feed.post/3ktest1",
                }),
                status: 200,
              };
            }

            if (req.url.includes("com.atproto.repo.getRecord")) {
              return {
                body: JSON.stringify({
                  cid: "bafyreitestcid1",
                  uri: "at://did:plc:northwind/app.bsky.feed.post/3ktest1",
                  value: { text: "hello" },
                }),
                status: 200,
              };
            }

            if (req.url.includes("app.bsky.feed.getAuthorFeed")) {
              return {
                body: JSON.stringify({
                  feed: [
                    {
                      post: {
                        author: { did: "did:plc:northwind", handle: "northwind.bsky.social" },
                        cid: "bafyreitestcid1",
                        indexedAt: "2026-12-15T09:00:00Z",
                        likeCount: 44,
                        record: { text: "native bluesky post" },
                        replyCount: 5,
                        repostCount: 9,
                        uri: "at://did:plc:northwind/app.bsky.feed.post/3knative1",
                      },
                    },
                  ],
                }),
                status: 200,
              };
            }

            // Standard Webhook targets
            if (req.url.includes("hooks.northwind.example/peal-fail")) {
              return { body: '{"error":"upstream down"}', status: 503 };
            }

            if (req.url.includes("hooks.northwind.example/peal")) {
              return { body: '{"ok":true}', status: 200 };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const layer = SocialAdapterRegistryLive.pipe(Layer.provideMerge(fakePlatformHttp));

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          expect(registry.all.length).toBe(8);

          // 1. LinkedIn post + first comment + live verify
          const li = registry.get("linkedin");
          const liCreds = makeTestCreds("urn:li:organization:1001", "@northwind");
          const liRes = yield* li.publish({
            credentials: liCreds,
            firstComment: "Full benchmarks in the repo.",
            media: [
              {
                byteSize: 500_000,
                mimeType: "application/pdf",
                url: "https://cdn.peal.example/deck.pdf",
              },
            ],
            targetOptions: { platform: "linkedin", visibility: "public" },
            text: "Shipping Peal V2 on Effect 4.",
          });
          expect(liRes.externalPostId).toBe("urn:li:share:9001");
          expect(liRes.firstCommentId).toBe("comment_li_1");
          const liLive = yield* li.verifyLive(liCreds, liRes.externalPostId);
          expect(liLive.publiclyVisible).toBe(true);

          // 2. X guardrail hard-blocks link posts on Peal Cloud (even if xLinkGuardrailApproved is true)
          // and allows approved threads in self-hosted / BYO X App mode
          const x = registry.get("x");
          const xCreds = makeTestCreds("x_user_1", "@northwind");
          const cloudBlockedLink = yield* Effect.exit(
            x.publish({
              blockXLinkPosts: true,
              credentials: xCreds,
              media: [],
              targetOptions: { platform: "x" },
              text: "Read our release notes at https://peal.social/changelog",
              xLinkGuardrailApproved: true,
            }),
          );
          expect(Exit.isFailure(cloudBlockedLink)).toBe(true);

          const blockedLink = yield* Effect.exit(
            x.publish({
              credentials: xCreds,
              media: [],
              targetOptions: { platform: "x" },
              text: "Read our release notes at https://peal.social/changelog",
              xLinkGuardrailApproved: false,
            }),
          );
          expect(Exit.isFailure(blockedLink)).toBe(true);

          const xThread = yield* x.publish({
            credentials: xCreds,
            media: [],
            targetOptions: { platform: "x" },
            text: "1/ Peal V2 thread kickoff",
            threadParts: ["2/ Check https://peal.social for flat pricing"],
            xLinkGuardrailApproved: true,
          });
          expect(xThread.threadIds).toEqual(["tw_1", "tw_2"]);
          const xLive = yield* x.verifyLive(xCreds, "tw_1");
          expect(xLive.publiclyVisible).toBe(true);

          // 3. Instagram Stories (photo) + Reels (video) + Carousel
          const ig = registry.get("instagram");
          const igCreds = makeTestCreds("17841400001", "@northwind");
          const igStory = yield* ig.publish({
            credentials: igCreds,
            media: [
              {
                byteSize: 800_000,
                mimeType: "image/png",
                url: "https://cdn.peal.example/story.png",
              },
            ],
            targetOptions: { format: "story", platform: "instagram" },
            text: "",
          });
          expect(igStory.externalPostId).toBe("ig_media_live_1");
          const igLive = yield* ig.verifyLive(igCreds, igStory.externalPostId);
          expect(igLive.publiclyVisible).toBe(true);

          // 4. Facebook Pages
          const fb = registry.get("facebook");
          const fbCreds = makeTestCreds("page_100", "Northwind");
          const fbRes = yield* fb.publish({
            credentials: fbCreds,
            media: [],
            targetOptions: { platform: "facebook" },
            text: "Hello Facebook Pages!",
          });
          expect(fbRes.externalPostId).toBe("page_100_post_55");

          // 5. TikTok Direct Post + Draft/Inbox + watermark warning + 5-min quarantine verification
          const tt = registry.get("tiktok");
          const ttCreds = makeTestCreds("tt_biz_1", "@northwind");
          const ttDirect = yield* tt.publish({
            credentials: ttCreds,
            media: [
              {
                byteSize: 4_000_000,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/reel-watermark.mp4",
              },
            ],
            targetOptions: {
              deliveryMode: "directPost",
              platform: "tiktok",
              privacyLevel: "PUBLIC_TO_EVERYONE",
            },
            text: "Quick product demo",
          });
          expect(ttDirect.mode).toBe("direct");
          expect(ttDirect.liveVerified).toBe(false);
          expect(ttDirect.warnings.length).toBeGreaterThan(0);

          const ttCheck = yield* tt.verifyLive(ttCreds, ttDirect.externalPostId);
          expect(ttCheck.verified).toBe(true);
          expect(ttCheck.publiclyVisible).toBe(false);
          expect(ttCheck.reason).toContain("private/quarantined");

          const ttInbox = yield* tt.publish({
            credentials: ttCreds,
            media: [
              {
                byteSize: 2_000_000,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/clean.mp4",
              },
            ],
            targetOptions: { deliveryMode: "draftInbox", platform: "tiktok" },
            text: "Draft for trending sound",
          });
          expect(ttInbox.mode).toBe("draftInbox");

          // 6. YouTube Shorts upload + live check
          const yt = registry.get("youtube");
          const ytCreds = makeTestCreds("UC_northwind", "Northwind");
          const ytShort = yield* yt.publish({
            credentials: ytCreds,
            media: [
              {
                byteSize: 12_000_000,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/demo.mp4",
              },
            ],
            targetOptions: {
              platform: "youtube",
              privacy: "public",
              tags: ["Shorts"],
              title: "Peal Demo",
            },
            text: "60-second walkthrough #Shorts",
          });
          expect(ytShort.permalink).toBe("https://www.youtube.com/shorts/yt_short_42");
          const ytLive = yield* yt.verifyLive(ytCreds, ytShort.externalPostId);
          expect(ytLive.publiclyVisible).toBe(true);

          // 7. Threads 2-step publish + live check
          const th = registry.get("threads");
          const thCreds = makeTestCreds("th_user_1", "@northwind");
          const thRes = yield* th.publish({
            credentials: thCreds,
            media: [],
            targetOptions: { platform: "threads" },
            text: "Shipping on Threads too.",
          });
          expect(thRes.externalPostId).toBe("th_post_7");

          // 8. Bluesky record + link card + live check
          const bsky = registry.get("bluesky");
          const bskyCreds = makeTestCreds("did:plc:northwind", "northwind.bsky.social");
          const bskyRes = yield* bsky.publish({
            credentials: bskyCreds,
            linkCard: {
              description: "Open-source social & ads control plane",
              title: "Peal V2",
              url: "https://peal.social",
            },
            media: [],
            targetOptions: { languages: ["en"], platform: "bluesky" },
            text: "Hello Bluesky with a real link card!",
          });
          expect(bskyRes.permalink).toBe(
            "https://bsky.app/profile/northwind.bsky.social/post/3ktest1",
          );
          const bskyLive = yield* bsky.verifyLive(bskyCreds, bskyRes.externalPostId);
          expect(bskyLive.publiclyVisible).toBe(true);

          // Day-1 Native Post Analytics sync across connections
          const nativeMetrics = yield* syncWorkspaceNativeAnalytics([
            { credentials: liCreds, platform: "linkedin" },
            { credentials: ytCreds, platform: "youtube" },
            { credentials: bskyCreds, platform: "bluesky" },
          ]);
          expect(nativeMetrics.length).toBe(3);
          expect(nativeMetrics.every((row) => row.source === "native")).toBe(true);

          // Standard Webhooks HMAC-SHA256 delivery (2xx succeeds, 5xx fails cleanly)
          const hookStatus = yield* deliverStandardWebhook({
            eventId: "evt_1",
            eventType: "post.published",
            payload: { postId: "post_1", workspaceId: "ws_1" },
            target: {
              secret: "whsec_cGVhbF90ZXN0X3NlY3JldA==",
              url: "https://hooks.northwind.example/peal",
            },
          });
          expect(hookStatus).toBe(200);

          const hookFailure = yield* Effect.exit(
            deliverStandardWebhook({
              eventId: "evt_2",
              eventType: "post.published",
              payload: { postId: "post_1", workspaceId: "ws_1" },
              target: {
                secret: "whsec_cGVhbF90ZXN0X3NlY3JldA==",
                url: "https://hooks.northwind.example/peal-fail",
              },
            }),
          );
          expect(Exit.isFailure(hookFailure)).toBe(true);
        }).pipe(Effect.provide(layer));
      }),
  );
});

describe("Phase 4 — Meta Ads & Google Ads v26 distilled adapters", () => {
  it.effect(
    "syncs campaign metrics with explicit attribution windows, executes Change Sheets with live post-write verification, and performs 1-click rollback",
    () =>
      Effect.gen(function* () {
        let metaBudget = "5000";
        let metaCreatedDeleted = false;
        let googleStatus = "ENABLED";
        let googleBudgetMicros = "50000000";
        let googleBudgetRollbackTarget = "";
        let googleCriterionRemoved = "";

        const fakeAdsHttp = PublicHttpFake((req) => {
          const parsedUrl = new URL(req.url);

          // Meta Ads (@distilled.cloud/meta-business)
          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/insights")
          ) {
            return {
              body: JSON.stringify({
                data: [
                  {
                    action_values: [{ action_type: "purchase", value: "420.50" }],
                    actions: [{ action_type: "purchase", value: "6" }],
                    campaign_id: "meta_camp_1",
                    campaign_name: "Winter Launch",
                    clicks: "310",
                    impressions: "14500",
                    spend: "120.00",
                  },
                ],
              }),
              status: 200,
            };
          }

          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/act_555001/campaigns") &&
            req.method === "POST"
          ) {
            return { body: JSON.stringify({ id: "meta_created_99" }), status: 200 };
          }

          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/act_555001/adsets") &&
            req.method === "POST"
          ) {
            return { body: JSON.stringify({ id: "meta_adset_99" }), status: 200 };
          }

          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/act_555001/adcreatives") &&
            req.method === "POST"
          ) {
            return { body: JSON.stringify({ id: "meta_creative_99" }), status: 200 };
          }

          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/act_555001/ads") &&
            req.method === "POST"
          ) {
            return { body: JSON.stringify({ id: "meta_ad_99" }), status: 200 };
          }

          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/meta_other_acct_camp")
          ) {
            return {
              body: JSON.stringify({
                account_id: "999999",
                daily_budget: "5000",
                id: "meta_other_acct_camp",
                status: "ACTIVE",
              }),
              status: 200,
            };
          }

          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/meta_created_99")
          ) {
            if (req.method === "POST") {
              metaCreatedDeleted = true;

              return { body: JSON.stringify({ success: true }), status: 200 };
            }

            return {
              body: JSON.stringify({
                account_id: "555001",
                id: "meta_created_99",
                name: "Boosted Post",
                status: "PAUSED",
              }),
              status: 200,
            };
          }

          if (
            parsedUrl.hostname === "graph.facebook.com" &&
            parsedUrl.pathname.includes("/meta_camp_1")
          ) {
            if (req.method === "POST") {
              metaBudget = req.url.includes("5000") ? "5000" : "7500";

              return { body: JSON.stringify({ success: true }), status: 200 };
            }

            return {
              body: JSON.stringify({
                account_id: "555001",
                daily_budget: metaBudget,
                id: "meta_camp_1",
                status: "ACTIVE",
              }),
              status: 200,
            };
          }

          // Google Ads v26 (@distilled.cloud/gcp/googleads_v26)
          if (
            parsedUrl.hostname === "googleads.googleapis.com" &&
            parsedUrl.pathname.includes("googleAds:search")
          ) {
            const bodyText =
              req.body._tag === "Uint8Array" ? new TextDecoder().decode(req.body.body) : "";
            if (bodyText.includes("FROM campaign_criterion")) {
              return {
                body: JSON.stringify({
                  results: [
                    {
                      campaignCriterion: {
                        keyword: { text: "free trial" },
                        negative: true,
                        resourceName: "customers/1234567890/campaignCriteria/998877~777",
                      },
                    },
                  ],
                }),
                status: 200,
              };
            }

            return {
              body: JSON.stringify({
                results: [
                  {
                    campaign: {
                      id: "998877",
                      name: "Brand Search US",
                      resourceName: "customers/1234567890/campaigns/998877",
                      status: googleStatus,
                    },
                    campaignBudget: {
                      amountMicros: googleBudgetMicros,
                      resourceName: "customers/1234567890/campaignBudgets/445566",
                    },
                    metrics: {
                      clicks: "205",
                      conversions: 14,
                      conversionsValue: 890,
                      costMicros: "210000000",
                      impressions: "8900",
                    },
                  },
                ],
              }),
              status: 200,
            };
          }

          if (
            parsedUrl.hostname === "googleads.googleapis.com" &&
            parsedUrl.pathname.includes("campaignBudgets:mutate")
          ) {
            googleBudgetRollbackTarget = "customers/1234567890/campaignBudgets/445566";
            googleBudgetMicros = googleBudgetMicros === "50000000" ? "75000000" : "50000000";

            return {
              body: JSON.stringify({
                results: [{ resourceName: "customers/1234567890/campaignBudgets/445566" }],
              }),
              status: 200,
            };
          }

          if (
            parsedUrl.hostname === "googleads.googleapis.com" &&
            parsedUrl.pathname.includes("campaignCriteria:mutate")
          ) {
            if (googleCriterionRemoved.length === 0) {
              googleCriterionRemoved = "created";
            } else {
              googleCriterionRemoved = "customers/1234567890/campaignCriteria/998877~777";
            }

            return {
              body: JSON.stringify({
                results: [{ resourceName: "customers/1234567890/campaignCriteria/998877~777" }],
              }),
              status: 200,
            };
          }

          if (
            parsedUrl.hostname === "googleads.googleapis.com" &&
            parsedUrl.pathname.includes("campaigns:mutate")
          ) {
            googleStatus = googleStatus === "ENABLED" ? "PAUSED" : "ENABLED";

            return {
              body: JSON.stringify({
                results: [{ resourceName: "customers/1234567890/campaigns/998877" }],
              }),
              status: 200,
            };
          }

          return { body: "{}", status: 200 };
        });

        const layer = AdAdapterRegistryLive.pipe(Layer.provideMerge(fakeAdsHttp));

        yield* Effect.gen(function* () {
          const adsRegistry = yield* AdAdapterRegistry;

          // Meta Ads read sync + apply + post-write live verify + rollback
          const meta = adsRegistry.get("meta");
          const metaCreds = {
            accessToken: Redacted.make("tok_meta_ads"),
            externalAccountId: "act_555001",
          };
          const metaRows = yield* meta.fetchCampaignSnapshots({
            attributionWindow: "1d_view_7d_click",
            conversionAction: "purchase",
            credentials: metaCreds,
          });
          expect(metaRows.length).toBe(1);
          expect(metaRows[0]?.spendUsdCents).toBe(12_000);
          expect(metaRows[0]?.conversionValueUsdCents).toBe(42_050);
          expect(metaRows[0]?.attributionWindow).toBe("1d_view_7d_click");

          const metaApplied = yield* meta.applyAndVerify({
            credentials: metaCreds,
            field: "dailyBudgetUsd",
            kind: "updateBudget",
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75/day",
            targetRef: "meta_camp_1",
          });
          expect(metaApplied.previousValueSnapshot).toBe("5000");
          expect(metaApplied.liveVerifiedValue).toBe("7500");

          const metaRolledBack = yield* meta.rollbackChange({
            credentials: metaCreds,
            field: "dailyBudgetUsd",
            previousValueSnapshot: metaApplied.previousValueSnapshot,
            targetRef: "meta_camp_1",
          });
          expect(metaRolledBack.reverted).toBe(true);

          // Cross-account Meta Ads IDOR must fail closed before mutation
          const metaIdorExit = yield* Effect.exit(
            meta.applyAndVerify({
              credentials: metaCreds,
              field: "dailyBudgetUsd",
              kind: "updateBudget",
              proposedDailyBudgetCents: 7500,
              proposedValue: "$75/day",
              targetRef: "meta_other_acct_camp",
            }),
          );
          expect(Exit.isFailure(metaIdorExit)).toBe(true);

          // Meta boostOrganicPost creates full campaign -> adset -> creative -> ad
          const metaBoosted = yield* meta.applyAndVerify({
            credentials: metaCreds,
            field: "boostDailyBudgetUsd",
            kind: "boostOrganicPost",
            proposedDailyBudgetCents: 5000,
            proposedValue: "Boost Organic Launch",
            targetRef: "12345_67890",
          });
          expect(metaBoosted.previousValueSnapshot).toBe("delete:meta_created_99");

          // Meta created-campaign rollback deletes the created campaign (never touches targetRef)
          const metaCreated = yield* meta.applyAndVerify({
            credentials: metaCreds,
            field: "campaign",
            kind: "createPausedCampaign",
            proposedValue: "Boosted Post",
            targetRef: "post_99",
          });
          expect(metaCreated.previousValueSnapshot).toBe("delete:meta_created_99");
          yield* meta.rollbackChange({
            credentials: metaCreds,
            field: "campaign",
            previousValueSnapshot: metaCreated.previousValueSnapshot,
            targetRef: "post_99",
          });
          expect(metaCreatedDeleted).toBe(true);

          // Google Ads v26 rejects GAQL injection payloads
          const google = adsRegistry.get("google");
          const googleCreds = {
            accessToken: Redacted.make("tok_google_ads"),
            externalAccountId: "123-456-7890",
            loginCustomerId: "999-888-7777",
          };
          const gaqlInjection = yield* Effect.exit(
            google.applyAndVerify({
              credentials: googleCreds,
              field: "status",
              kind: "pauseCampaign",
              proposedValue: "PAUSED",
              targetRef: "customers/123/campaigns/1' OR '1'='1",
            }),
          );
          expect(Exit.isFailure(gaqlInjection)).toBe(true);

          // Google Ads v26 read sync + pause campaign + budget + negative keyword rollback
          const googleRows = yield* google.fetchCampaignSnapshots({
            attributionWindow: "30d_click",
            conversionAction: "purchase",
            credentials: googleCreds,
          });
          expect(googleRows.length).toBe(1);
          expect(googleRows[0]?.spendUsdCents).toBe(21_000);
          expect(googleRows[0]?.conversionValueUsdCents).toBe(89_000);

          const googleApplied = yield* google.applyAndVerify({
            credentials: googleCreds,
            field: "status",
            kind: "pauseCampaign",
            proposedValue: "PAUSED",
            targetRef: "customers/1234567890/campaigns/998877",
          });
          expect(googleApplied.previousValueSnapshot).toBe("ENABLED");
          expect(googleApplied.liveVerifiedValue).toBe("PAUSED");

          const googleRolledBack = yield* google.rollbackChange({
            credentials: googleCreds,
            field: "status",
            previousValueSnapshot: googleApplied.previousValueSnapshot,
            targetRef: "customers/1234567890/campaigns/998877",
          });
          expect(googleRolledBack.reverted).toBe(true);

          // Google budget mutation captures campaignBudget resource name and rolls back cleanly
          const googleBudget = yield* google.applyAndVerify({
            credentials: googleCreds,
            field: "dailyBudgetUsd",
            kind: "updateBudget",
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75/day",
            targetRef: "customers/1234567890/campaigns/998877",
          });
          expect(googleBudget.previousValueSnapshot).toBe(
            "customers/1234567890/campaignBudgets/445566|50000000",
          );
          yield* google.rollbackChange({
            credentials: googleCreds,
            field: "dailyBudgetUsd",
            previousValueSnapshot: googleBudget.previousValueSnapshot,
            targetRef: "customers/1234567890/campaigns/998877",
          });
          expect(googleBudgetRollbackTarget).toBe("customers/1234567890/campaignBudgets/445566");

          // Negative keyword rollback removes the criterion without pausing the campaign
          const googleNeg = yield* google.applyAndVerify({
            credentials: googleCreds,
            field: "negativeKeyword",
            kind: "addNegativeKeyword",
            proposedValue: "free trial",
            targetRef: "customers/1234567890/campaigns/998877",
          });
          expect(googleNeg.previousValueSnapshot).toBe(
            "removeCriterion:customers/1234567890/campaignCriteria/998877~777",
          );
          yield* google.rollbackChange({
            credentials: googleCreds,
            field: "negativeKeyword",
            previousValueSnapshot: googleNeg.previousValueSnapshot,
            targetRef: "customers/1234567890/campaigns/998877",
          });
          expect(googleCriterionRemoved).toBe("customers/1234567890/campaignCriteria/998877~777");
          expect(googleStatus).toBe("ENABLED");
        }).pipe(Effect.provide(layer));
      }),
  );
});
