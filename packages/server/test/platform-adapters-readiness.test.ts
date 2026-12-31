import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import { createAdAccountAds } from "@distilled.cloud/meta-business/meta-business";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { registerLocalMediaResolver } from "../src/adapters/social/MediaFetch.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import {
  TIKTOK_MAX_CHUNK_BYTES,
  TIKTOK_MIN_CHUNK_BYTES,
  computeTikTokUploadPlan,
  isUnverifiedTikTokPullUrl,
  makeTikTokAdapter,
  shouldUseTikTokFileUpload,
} from "../src/adapters/social/TikTokAdapter.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";

const utf8Decoder = new TextDecoder();

interface RecordedRequest {
  readonly bodyText: string;
  readonly formFields: ReadonlyMap<string, string>;
  readonly headers: Readonly<Record<string, string>>;
  readonly method: string;
  readonly url: string;
}

const decodeRequestBody = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";

const decodeFormFields = (
  request: HttpClientRequest.HttpClientRequest,
): ReadonlyMap<string, string> => {
  const fields = new Map<string, string>();
  if (request.body._tag !== "FormData") {
    return fields;
  }

  for (const [key, value] of request.body.formData.entries()) {
    if (Schema.is(Schema.String)(value)) {
      fields.set(key, value);
    }
  }
  return fields;
};

const recordRequest = (request: HttpClientRequest.HttpClientRequest): RecordedRequest => ({
  bodyText: decodeRequestBody(request),
  formFields: decodeFormFields(request),
  headers: { ...request.headers },
  method: request.method,
  url: request.url,
});

const makeCreds = (externalAccountId: string, handle: string) => ({
  accessToken: Redacted.make("tok_readiness_test"),
  externalAccountId,
  handle,
});

describe("Platform adapters production readiness", () => {
  // The SDK's schema leaves `creative_id` out, and drops fields it doesn't know. Peal patches it in.
  it.effect("sends the creative_id of an existing creative when it creates a Meta ad", () =>
    Effect.gen(function* () {
      const requestsRef = yield* Ref.make<readonly RecordedRequest[]>([]);
      const fakeHttp = PublicHttpFake((request) =>
        Ref.update(requestsRef, (items) => [...items, recordRequest(request)]).pipe(
          Effect.as({ body: JSON.stringify({ id: "ad_1" }), status: 200 }),
        ),
      );

      yield* Effect.gen(function* () {
        const { client } = yield* PublicHttp;
        yield* createAdAccountAds({
          ad_account_id: "act_123456",
          adset_id: "adset_1",
          creative: { creative_id: "creative_1" },
          name: "Northstar ad",
          status: "PAUSED",
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, client),
          Effect.provide(
            MetaCredentials.fromAccessToken({ accessToken: Redacted.make("meta_ads_tok") }),
          ),
        );
      }).pipe(Effect.provide(fakeHttp));

      const [sent] = yield* Ref.get(requestsRef);
      expect(new URL(sent?.url ?? "").pathname).toBe("/v27.0/act_123456/ads");
      expect(sent?.bodyText).toBe(
        JSON.stringify({
          adset_id: "adset_1",
          creative: { creative_id: "creative_1" },
          name: "Northstar ad",
          status: "PAUSED",
        }),
      );
    }),
  );

  it.effect(
    "aligns Meta adapters (Instagram, Facebook, Meta Ads) to Graph API v27.0 and Google Ads adapter to v26",
    () =>
      Effect.gen(function* () {
        expect(MetaCredentials.DEFAULT_API_VERSION).toBe("v27.0");

        const requestsRef = yield* Ref.make<readonly RecordedRequest[]>([]);
        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(requestsRef, (items) => [...items, recordRequest(request)]);
            const parsedUrl = new URL(request.url);

            if (parsedUrl.pathname.includes("/media_publish")) {
              return { body: JSON.stringify({ id: "ig_v27_post_1" }), status: 200 };
            }
            if (parsedUrl.pathname.includes("/media") && request.method === "POST") {
              return { body: JSON.stringify({ id: "ig_v27_container_1" }), status: 200 };
            }
            if (parsedUrl.pathname.includes("/feed") && request.method === "POST") {
              return { body: JSON.stringify({ id: "page_v27_post_1" }), status: 200 };
            }
            if (parsedUrl.pathname.includes("/insights")) {
              return { body: JSON.stringify({ data: [] }), status: 200 };
            }
            if (
              parsedUrl.hostname === "googleads.googleapis.com" &&
              parsedUrl.pathname.startsWith("/v26/") &&
              parsedUrl.pathname.includes("search")
            ) {
              return { body: JSON.stringify({ results: [] }), status: 200 };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const config = ServerConfigTest({
          googleAdsDeveloperToken: Option.some(Redacted.make("dev_tok_v26")),
        });
        const layer = Layer.mergeAll(
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
        );

        yield* Effect.gen(function* () {
          const social = yield* SocialAdapterRegistry;
          const ads = yield* AdAdapterRegistry;

          yield* social.get("instagram").publish({
            credentials: makeCreds("ig_user_v27", "@northwind"),
            media: [
              {
                byteSize: 120_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/photo.jpg",
              },
            ],
            targetOptions: { platform: "instagram" },
            text: "Version alignment check",
          });

          yield* social.get("facebook").publish({
            credentials: makeCreds("page_v27", "Northwind"),
            media: [],
            targetOptions: { platform: "facebook" },
            text: "FB v27 check",
          });

          yield* ads.get("meta").fetchCampaignSnapshots({
            attributionWindow: "1d_view_7d_click",
            conversionAction: "purchase",
            credentials: {
              accessToken: Redacted.make("meta_ads_tok"),
              currency: "USD",
              externalAccountId: "act_123456",
            },
          });

          yield* ads.get("google").fetchCampaignSnapshots({
            attributionWindow: "30d_click",
            conversionAction: "all",
            credentials: {
              accessToken: Redacted.make("gads_tok"),
              currency: "USD",
              externalAccountId: "123-456-7890",
            },
          });
        }).pipe(Effect.provide(layer));

        const recorded = yield* Ref.get(requestsRef);
        const metaUrls = recorded
          .map((item) => new URL(item.url))
          .filter((parsed) => parsed.hostname === "graph.facebook.com");
        expect(metaUrls.length).toBeGreaterThanOrEqual(4);
        for (const parsed of metaUrls) {
          expect(parsed.protocol).toBe("https:");
          expect(parsed.hostname).toBe("graph.facebook.com");
          expect(parsed.pathname.startsWith("/v27.0/")).toBe(true);
        }

        const googleReq = recorded.find(
          (item) => new URL(item.url).hostname === "googleads.googleapis.com",
        );
        expect(googleReq).toBeDefined();
        const googleUrl = googleReq === undefined ? undefined : new URL(googleReq.url);
        expect(googleUrl?.protocol).toBe("https:");
        expect(googleUrl?.hostname).toBe("googleads.googleapis.com");
        expect(googleUrl?.pathname.startsWith("/v26/")).toBe(true);
        expect(googleReq?.headers["developer-token"]).toBe("dev_tok_v26");
      }),
  );

  it.effect(
    "posts Instagram firstComment on feed/Reel posts, stays non-fatal on comment errors, and skips with warning on Stories",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<readonly RecordedRequest[]>([]);
        let failComment = false;

        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(requestsRef, (items) => [...items, recordRequest(request)]);

            if (request.url.includes("/comments") && request.method === "POST") {
              if (failComment) {
                return {
                  body: JSON.stringify({
                    error: {
                      code: 10,
                      message: "Application does not have instagram_manage_comments permission",
                      type: "OAuthException",
                    },
                  }),
                  status: 403,
                };
              }
              return { body: JSON.stringify({ id: "ig_comment_901" }), status: 200 };
            }
            if (request.url.includes("/media_publish") && request.method === "POST") {
              return { body: JSON.stringify({ id: "ig_pub_501" }), status: 200 };
            }
            if (request.url.includes("/media") && request.method === "POST") {
              return { body: JSON.stringify({ id: "ig_cont_501" }), status: 200 };
            }
            if (request.url.includes("/ig_cont_501") && request.method === "GET") {
              return {
                body: JSON.stringify({ id: "ig_cont_501", status_code: "FINISHED" }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const layer = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp));

        yield* Effect.gen(function* () {
          const ig = (yield* SocialAdapterRegistry).get("instagram");
          const credentials = makeCreds("17841400999", "@northwind");

          // 1. Feed photo + firstComment succeeds and returns firstCommentId
          const feedRes = yield* ig.publish({
            credentials: credentials,
            firstComment: "Link and full breakdown in bio!",
            media: [
              {
                altText: "Product screenshot",
                byteSize: 250_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/hero.jpg",
              },
            ],
            targetOptions: { format: "feed", platform: "instagram" },
            text: "New release is live.",
          });
          expect(feedRes.externalPostId).toBe("ig_pub_501");
          expect(feedRes.firstCommentId).toBe("ig_comment_901");
          expect(feedRes.warnings).toEqual([]);

          // 2. Non-fatal comment failure preserves published post and records warning
          failComment = true;
          const warnRes = yield* ig.publish({
            credentials: credentials,
            firstComment: "Follow-up hashtags #launch",
            media: [
              {
                byteSize: 250_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/hero2.jpg",
              },
            ],
            targetOptions: { format: "feed", platform: "instagram" },
            text: "Second release post.",
          });
          expect(warnRes.externalPostId).toBe("ig_pub_501");
          expect(warnRes.firstCommentId).toBeUndefined();
          expect(
            warnRes.warnings.some((warning) => warning.includes("optional first comment failed")),
          ).toBe(true);

          // 3. Story skips firstComment without hitting /comments and records warning
          failComment = false;
          const storyRes = yield* ig.publish({
            credentials: credentials,
            firstComment: "Should be skipped on Stories",
            media: [
              {
                byteSize: 180_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/story.jpg",
              },
            ],
            targetOptions: { format: "story", platform: "instagram" },
            text: "",
          });
          expect(storyRes.externalPostId).toBe("ig_pub_501");
          expect(storyRes.firstCommentId).toBeUndefined();
          expect(
            storyRes.warnings.some((warning) =>
              warning.includes("Instagram Stories do not support scheduled first comments"),
            ),
          ).toBe(true);
        }).pipe(Effect.provide(layer));

        const recorded = yield* Ref.get(requestsRef);
        const commentCalls = recorded.filter(
          (item) => item.url.includes("/ig_pub_501/comments") && item.method === "POST",
        );
        // 2 calls (feed success + feed non-fatal failure); story must NOT call /comments
        expect(commentCalls.length).toBe(2);
        const firstCommentPayload = Schema.decodeSync(
          Schema.fromJsonString(Schema.Struct({ message: Schema.String })),
        )(commentCalls[0]?.bodyText ?? "{}");
        expect(firstCommentPayload.message).toBe("Link and full breakdown in bio!");
      }),
  );

  it("computes TikTok FILE_UPLOAD chunk plans and unverified URL detection across edge boundaries", () => {
    // Small file (< 5 MiB): single chunk with chunkSize === videoSize
    const small = computeTikTokUploadPlan(3 * 1024 * 1024);
    expect(small.totalChunkCount).toBe(1);
    expect(small.chunkSize).toBe(3 * 1024 * 1024);
    expect(small.chunks).toEqual([
      { byteLength: 3 * 1024 * 1024, firstByte: 0, lastByte: 3 * 1024 * 1024 - 1 },
    ]);

    // 15 MiB with 10 MiB default -> floor(15/10)=1 -> single chunk (chunkSize === videoSize)
    const medium = computeTikTokUploadPlan(15 * 1024 * 1024);
    expect(medium.totalChunkCount).toBe(1);
    expect(medium.chunkSize).toBe(15 * 1024 * 1024);

    // 25 MiB with 10 MiB default -> floor(25/10)=2 -> 10 MiB + 15 MiB trailing oversized chunk
    const multi = computeTikTokUploadPlan(25 * 1024 * 1024);
    expect(multi.totalChunkCount).toBe(2);
    expect(multi.chunkSize).toBe(10 * 1024 * 1024);
    expect(multi.chunks[0]).toEqual({
      byteLength: 10 * 1024 * 1024,
      firstByte: 0,
      lastByte: 10 * 1024 * 1024 - 1,
    });
    expect(multi.chunks[1]).toEqual({
      byteLength: 15 * 1024 * 1024,
      firstByte: 10 * 1024 * 1024,
      lastByte: 25 * 1024 * 1024 - 1,
    });

    // 70 MiB with 64 MiB preferred -> exceeds 64 MiB single-chunk cap so splits into >= 2 valid chunks
    const large = computeTikTokUploadPlan(70 * 1024 * 1024, TIKTOK_MAX_CHUNK_BYTES);
    expect(large.totalChunkCount).toBe(2);
    expect(large.chunkSize).toBeGreaterThanOrEqual(TIKTOK_MIN_CHUNK_BYTES);
    expect(large.chunkSize).toBeLessThanOrEqual(TIKTOK_MAX_CHUNK_BYTES);
    expect(large.chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)).toBe(70 * 1024 * 1024);

    // Unverified host / presigned / local detection
    expect(
      isUnverifiedTikTokPullUrl("https://acct.eu.r2.cloudflarestorage.com/bucket/clip.mp4"),
    ).toBe(true);
    expect(isUnverifiedTikTokPullUrl("https://pub-abc123.r2.dev/clip.mp4")).toBe(true);
    expect(
      isUnverifiedTikTokPullUrl(
        "https://media.peal.social/clip.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef",
      ),
    ).toBe(true);
    expect(isUnverifiedTikTokPullUrl("/api/media/local/ws_1/asset_1")).toBe(true);
    expect(isUnverifiedTikTokPullUrl("https://media.peal.social/workspaces/ws_1/clip.mp4")).toBe(
      false,
    );

    // Origin matching does not confuse prefix-lookalike hostnames
    expect(
      shouldUseTikTokFileUpload("https://media.peal.social.evil.example/clip.mp4", {
        verifiedPullOrigins: ["https://media.peal.social"],
      }),
    ).toBe(true);
    expect(
      shouldUseTikTokFileUpload("https://media.peal.social/workspaces/ws_1/clip.mp4", {
        verifiedPullOrigins: ["https://media.peal.social"],
      }),
    ).toBe(false);
  });

  it.effect(
    "enforces TikTok creator_info/query pre-publish check, privacy validation, and post_info flags on Direct Post",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<readonly RecordedRequest[]>([]);
        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(requestsRef, (items) => [...items, recordRequest(request)]);

            if (request.url.includes("/v2/post/publish/creator_info/query/")) {
              return {
                body: JSON.stringify({
                  data: {
                    comment_disabled: false,
                    creator_nickname: "Northwind",
                    creator_username: "northwind",
                    duet_disabled: true,
                    max_video_post_duration_sec: 600,
                    privacy_level_options: ["MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
                    stitch_disabled: false,
                  },
                  error: { code: "ok", message: "" },
                }),
                status: 200,
              };
            }
            if (request.url.includes("/v2/post/publish/video/init/")) {
              return {
                body: JSON.stringify({
                  data: { publish_id: "v_pub_url~v2.999" },
                  error: { code: "ok", message: "" },
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const layer = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp));

        yield* Effect.gen(function* () {
          const tt = (yield* SocialAdapterRegistry).get("tiktok");
          const credentials = makeCreds("tt_open_1", "@northwind");

          // 1. Disallowed privacy_level is rejected before calling video/init
          const disallowedExit = yield* Effect.exit(
            tt.publish({
              credentials: credentials,
              media: [
                {
                  byteSize: 2_000_000,
                  mimeType: "video/mp4",
                  url: "https://media.peal.social/demo.mp4",
                },
              ],
              targetOptions: {
                deliveryMode: "directPost",
                platform: "tiktok",
                privacyLevel: "PUBLIC_TO_EVERYONE",
              },
              text: "Public launch attempt",
            }),
          );
          expect(Exit.isFailure(disallowedExit)).toBe(true);
          if (Exit.isFailure(disallowedExit)) {
            const firstReason = disallowedExit.cause.reasons[0];
            expect(firstReason?._tag).toBe("Fail");
            if (firstReason?._tag === "Fail") {
              expect(firstReason.error.kind).toBe("content_rejected");
              expect(firstReason.error.reason).toContain("PUBLIC_TO_EVERYONE");
            }
          }

          // 2. Branded content with SELF_ONLY is rejected pre-flight
          const brandedSelfOnlyExit = yield* Effect.exit(
            tt.publish({
              credentials: credentials,
              media: [
                {
                  byteSize: 2_000_000,
                  mimeType: "video/mp4",
                  url: "https://media.peal.social/demo.mp4",
                },
              ],
              targetOptions: {
                brandContent: true,
                deliveryMode: "directPost",
                platform: "tiktok",
                privacyLevel: "SELF_ONLY",
              },
              text: "Sponsored self-only clip",
            }),
          );
          expect(Exit.isFailure(brandedSelfOnlyExit)).toBe(true);

          // 3. Allowed privacy_level succeeds and merges creator_info + TikTokOptions into post_info
          const okRes = yield* tt.publish({
            credentials: credentials,
            media: [
              {
                byteSize: 2_000_000,
                mimeType: "video/mp4",
                url: "https://media.peal.social/demo.mp4",
              },
            ],
            targetOptions: {
              aiGenerated: true,
              brandOrganic: true,
              deliveryMode: "directPost",
              disableStitch: true,
              platform: "tiktok",
              privacyLevel: "MUTUAL_FOLLOW_FRIENDS",
              videoCoverTimestampMs: 1500,
            },
            text: "Friends-only product clip",
          });
          expect(okRes.externalPostId).toBe("v_pub_url~v2.999");
        }).pipe(Effect.provide(layer));

        const recorded = yield* Ref.get(requestsRef);
        const initCalls = recorded.filter((item) =>
          item.url.includes("/v2/post/publish/video/init/"),
        );
        // Only the 3rd attempt reached video/init
        expect(initCalls.length).toBe(1);

        const initBody = Schema.decodeSync(
          Schema.fromJsonString(
            Schema.Struct({
              post_info: Schema.Struct({
                brand_organic_toggle: Schema.Boolean,
                disable_duet: Schema.Boolean,
                disable_stitch: Schema.Boolean,
                is_aigc: Schema.Boolean,
                privacy_level: Schema.String,
                title: Schema.String,
                video_cover_timestamp_ms: Schema.Finite,
              }),
            }),
          ),
        )(initCalls[0]?.bodyText ?? "{}");

        expect(initBody.post_info).toEqual({
          brand_organic_toggle: true,
          disable_duet: true,
          disable_stitch: true,
          is_aigc: true,
          privacy_level: "MUTUAL_FOLLOW_FRIENDS",
          title: "Friends-only product clip",
          video_cover_timestamp_ms: 1500,
        });
      }),
  );

  it.effect(
    "uses TikTok FILE_UPLOAD proactively when S3_PUBLIC_BASE_URL is unset or unverified R2, falls back on url_ownership_unverified, and supports multi-chunk + Draft/Inbox uploads",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<readonly RecordedRequest[]>([]);
        const videoBytesPayload = "0123456789"; // 10 bytes for deterministic multi-chunk verification
        let rejectPullOnce = false;

        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(requestsRef, (items) => [...items, recordRequest(request)]);

            if (request.method === "GET" && request.url.endsWith(".mp4")) {
              return {
                body: videoBytesPayload,
                headers: { "content-type": "video/mp4" },
                status: 200,
              };
            }
            if (request.url.includes("/v2/post/publish/creator_info/query/")) {
              return {
                body: JSON.stringify({
                  data: {
                    privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
                  },
                  error: { code: "ok", message: "" },
                }),
                status: 200,
              };
            }
            if (
              request.url.includes("/v2/post/publish/video/init/") ||
              request.url.includes("/v2/post/publish/inbox/video/init/")
            ) {
              const bodyText = decodeRequestBody(request);
              if (bodyText.includes('"PULL_FROM_URL"') && rejectPullOnce) {
                rejectPullOnce = false;
                return {
                  body: JSON.stringify({
                    error: {
                      code: "url_ownership_unverified",
                      message: "Please review our URL ownership verification guidelines",
                    },
                  }),
                  status: 400,
                };
              }
              if (bodyText.includes('"FILE_UPLOAD"')) {
                const isInbox = request.url.includes("/inbox/video/init/");
                return {
                  body: JSON.stringify({
                    data: {
                      publish_id: isInbox ? "v_inbox_file~v2.1" : "v_pub_file~v2.1",
                      upload_url:
                        "https://open-upload.tiktokapis.com/video/?upload_id=u1&upload_token=t1",
                    },
                    error: { code: "ok", message: "" },
                  }),
                  status: 200,
                };
              }
              return {
                body: JSON.stringify({
                  data: { publish_id: "v_pub_url~v2.1" },
                  error: { code: "ok", message: "" },
                }),
                status: 200,
              };
            }
            const parsedUrl = new URL(request.url);
            if (
              parsedUrl.protocol === "https:" &&
              parsedUrl.hostname === "open-upload.tiktokapis.com" &&
              request.method === "PUT"
            ) {
              const range = request.headers["content-range"] ?? "";
              const isFinal = range.includes("9/10");
              return { body: "", status: isFinal ? 201 : 206 };
            }
            if (request.url.includes("/v2/post/publish/status/fetch/")) {
              return {
                body: JSON.stringify({
                  data: {
                    publicaly_available_post_id: [],
                    status: "SEND_TO_USER_INBOX",
                  },
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        // 1. Production ServerConfig with S3_PUBLIC_BASE_URL unset -> proactive FILE_UPLOAD
        const unsetPublicBaseCfg = ServerConfigTest({ s3PublicBaseUrl: Option.none() });
        const unsetLayer = SocialAdapterRegistryLive.pipe(
          Layer.provide(Layer.mergeAll(fakeHttp, unsetPublicBaseCfg)),
        );

        yield* Effect.gen(function* () {
          const tt = (yield* SocialAdapterRegistry).get("tiktok");
          const result = yield* tt.publish({
            credentials: makeCreds("tt_prod_1", "@northwind"),
            media: [
              {
                byteSize: 10,
                mimeType: "video/mp4",
                url: "https://acct.eu.r2.cloudflarestorage.com/peal/clip.mp4?X-Amz-Signature=sig1",
              },
            ],
            targetOptions: {
              deliveryMode: "directPost",
              platform: "tiktok",
              privacyLevel: "PUBLIC_TO_EVERYONE",
            },
            text: "Proactive file upload when S3_PUBLIC_BASE_URL unset",
          });
          expect(result.externalPostId).toBe("v_pub_file~v2.1");
        }).pipe(Effect.provide(unsetLayer));

        // 2. Custom S3_PUBLIC_BASE_URL where TikTok rejects PULL_FROM_URL with url_ownership_unverified -> automatic FILE_UPLOAD fallback
        rejectPullOnce = true;
        const customCdnCfg = ServerConfigTest({
          s3PublicBaseUrl: Option.some("https://media.peal.social"),
        });
        const customCdnLayer = SocialAdapterRegistryLive.pipe(
          Layer.provide(Layer.mergeAll(fakeHttp, customCdnCfg)),
        );

        yield* Effect.gen(function* () {
          const tt = (yield* SocialAdapterRegistry).get("tiktok");
          const result = yield* tt.publish({
            credentials: makeCreds("tt_prod_2", "@northwind"),
            media: [
              {
                byteSize: 10,
                mimeType: "video/mp4",
                url: "https://media.peal.social/workspaces/ws_1/clip.mp4",
              },
            ],
            targetOptions: {
              deliveryMode: "directPost",
              platform: "tiktok",
              privacyLevel: "PUBLIC_TO_EVERYONE",
            },
            text: "Fallback to FILE_UPLOAD on url_ownership_unverified",
          });
          expect(result.externalPostId).toBe("v_pub_file~v2.1");
          expect(
            result.warnings.some((warning) => warning.includes("url_ownership_unverified")),
          ).toBe(true);
        }).pipe(Effect.provide(customCdnLayer));

        // 3. Multi-chunk FILE_UPLOAD + Draft/Inbox (video.upload scope: skips creator_info/query and omits post_info)
        yield* Ref.set(requestsRef, []);
        yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;
          const ttChunked = makeTikTokAdapter(publicHttp, publicHttp.client, {
            preferredChunkBytes: 4,
            uploadMode: "file_upload",
          });

          const inboxRes = yield* ttChunked.publish({
            credentials: makeCreds("tt_inbox_1", "@northwind"),
            media: [
              {
                byteSize: 10,
                mimeType: "video/mp4",
                url: "https://media.peal.social/draft.mp4",
              },
            ],
            targetOptions: { deliveryMode: "draftInbox", platform: "tiktok" },
            text: "Draft video for TikTok audio picker",
          });
          expect(inboxRes.mode).toBe("draftInbox");
          expect(inboxRes.externalPostId).toBe("v_inbox_file~v2.1");

          const verifiedInbox = yield* ttChunked.verifyLive(
            makeCreds("tt_inbox_1", "@northwind"),
            inboxRes.externalPostId,
          );
          expect(verifiedInbox.verified).toBe(true);
          expect(verifiedInbox.publiclyVisible).toBe(false);
        }).pipe(Effect.provide(fakeHttp));

        const inboxRequests = yield* Ref.get(requestsRef);
        // Draft/Inbox must NOT call creator_info/query (which requires video.publish, not video.upload)
        expect(
          inboxRequests.some((item) => item.url.includes("/v2/post/publish/creator_info/query/")),
        ).toBe(false);

        const inboxInit = inboxRequests.find((item) =>
          item.url.includes("/v2/post/publish/inbox/video/init/"),
        );
        expect(inboxInit).toBeDefined();
        expect(inboxInit?.bodyText).not.toContain("post_info");
        const inboxInitDecoded = Schema.decodeSync(
          Schema.fromJsonString(
            Schema.Struct({
              source_info: Schema.Struct({
                chunk_size: Schema.Finite,
                source: Schema.String,
                total_chunk_count: Schema.Finite,
                video_size: Schema.Finite,
              }),
            }),
          ),
        )(inboxInit?.bodyText ?? "{}");
        expect(inboxInitDecoded.source_info).toEqual({
          chunk_size: 4,
          source: "FILE_UPLOAD",
          total_chunk_count: 2,
          video_size: 10,
        });

        const chunkPuts = inboxRequests.filter((item) => {
          const parsed = new URL(item.url);
          return (
            parsed.protocol === "https:" &&
            parsed.hostname === "open-upload.tiktokapis.com" &&
            item.method === "PUT"
          );
        });
        expect(chunkPuts.length).toBe(2);
        expect(chunkPuts[0]?.headers["content-range"]).toBe("bytes 0-3/10");
        expect(chunkPuts[0]?.headers["content-length"]).toBe("4");
        expect(chunkPuts[0]?.bodyText).toBe("0123");
        expect(chunkPuts[1]?.headers["content-range"]).toBe("bytes 4-9/10");
        expect(chunkPuts[1]?.headers["content-length"]).toBe("6");
        expect(chunkPuts[1]?.bodyText).toBe("456789");

        // 4. Local media path (`/api/media/local/...`) proactively uses FILE_UPLOAD via local resolver
        const encoder = new TextEncoder();
        const previousResolver = registerLocalMediaResolver((workspaceId, assetId) =>
          workspaceId === "ws_local" && assetId === "vid_1" ? encoder.encode("0123456789") : null,
        );
        yield* Effect.ensuring(
          Effect.gen(function* () {
            const tt = (yield* SocialAdapterRegistry).get("tiktok");
            const localRes = yield* tt.publish({
              credentials: makeCreds("tt_local_1", "@northwind"),
              media: [
                {
                  byteSize: 10,
                  mimeType: "video/mp4",
                  url: "/api/media/local/ws_local/vid_1",
                },
              ],
              targetOptions: { deliveryMode: "draftInbox", platform: "tiktok" },
              text: "Local self-hosted upload",
              workspaceId: "ws_local",
            });
            expect(localRes.externalPostId).toBe("v_inbox_file~v2.1");
          }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)))),
          Effect.sync(() => {
            registerLocalMediaResolver(previousResolver);
          }),
        );
      }),
  );

  it.effect(
    "publishes Facebook multi-photo posts via unpublished photos + attached_media and forwards videoTitle",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<readonly RecordedRequest[]>([]);
        let photoCounter = 0;

        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(requestsRef, (items) => [...items, recordRequest(request)]);

            if (request.url.includes("/photos") && request.method === "POST") {
              photoCounter += 1;
              return {
                body: JSON.stringify({ id: `fb_photo_${String(photoCounter)}` }),
                status: 200,
              };
            }
            if (request.url.includes("/feed") && request.method === "POST") {
              return { body: JSON.stringify({ id: "page_55_multi_1" }), status: 200 };
            }
            if (request.url.includes("/videos") && request.method === "POST") {
              return { body: JSON.stringify({ id: "page_55_vid_1" }), status: 200 };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const layer = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp));

        yield* Effect.gen(function* () {
          const fb = (yield* SocialAdapterRegistry).get("facebook");
          const credentials = makeCreds("page_55", "Northwind");

          const multiRes = yield* fb.publish({
            credentials: credentials,
            media: [
              {
                altText: "Slide 1",
                byteSize: 120_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/p1.jpg",
              },
              {
                altText: "Slide 2",
                byteSize: 140_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/p2.jpg",
              },
            ],
            targetOptions: { platform: "facebook" },
            text: "Two-photo album update",
          });
          expect(multiRes.externalPostId).toBe("page_55_multi_1");

          const singleRes = yield* fb.publish({
            credentials: credentials,
            media: [
              {
                altText: "Single shot",
                byteSize: 90_000,
                mimeType: "image/jpeg",
                url: "https://cdn.peal.example/single.jpg",
              },
            ],
            targetOptions: { platform: "facebook" },
            text: "Single photo post",
          });
          expect(singleRes.externalPostId).toBe("fb_photo_3");

          const videoRes = yield* fb.publish({
            credentials: credentials,
            media: [
              {
                byteSize: 3_000_000,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/walkthrough.mp4",
              },
            ],
            targetOptions: { platform: "facebook", videoTitle: "Launch Walkthrough" },
            text: "Full demo description",
          });
          expect(videoRes.externalPostId).toBe("page_55_vid_1");
        }).pipe(Effect.provide(layer));

        const recorded = yield* Ref.get(requestsRef);
        const photoCalls = recorded.filter(
          (item) => item.url.includes("/page_55/photos") && item.method === "POST",
        );
        expect(photoCalls.length).toBe(3);
        expect(photoCalls[0]?.bodyText).toContain('"published":false');
        expect(photoCalls[1]?.bodyText).toContain('"published":false');
        expect(photoCalls[2]?.bodyText).toContain('"published":true');

        const feedCall = recorded.find(
          (item) => item.url.includes("/page_55/feed") && item.method === "POST",
        );
        expect(feedCall).toBeDefined();
        const attachedMedia = Schema.decodeSync(
          Schema.fromJsonString(Schema.Array(Schema.Struct({ media_fbid: Schema.String }))),
        )(feedCall?.formFields.get("attached_media") ?? "[]");
        expect(attachedMedia).toEqual([{ media_fbid: "fb_photo_1" }, { media_fbid: "fb_photo_2" }]);
        expect(feedCall?.formFields.get("message")).toBe("Two-photo album update");
        expect(feedCall?.formFields.get("published")).toBe("true");

        const videoCall = recorded.find(
          (item) => item.url.includes("/page_55/videos") && item.method === "POST",
        );
        expect(videoCall?.formFields.get("title")).toBe("Launch Walkthrough");
      }),
  );

  it.effect(
    "supports both LinkedIn personal (urn:li:person) and organization (urn:li:organization) authors and X v2 media uploads",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<readonly RecordedRequest[]>([]);
        let liCounter = 0;

        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(requestsRef, (items) => [...items, recordRequest(request)]);
            const parsedUrl = new URL(request.url);

            if (
              request.method === "GET" &&
              parsedUrl.protocol === "https:" &&
              parsedUrl.hostname === "cdn.peal.example"
            ) {
              return {
                body: "BINARY_MEDIA_BYTES",
                headers: { "content-type": "application/octet-stream" },
                status: 200,
              };
            }
            if (
              parsedUrl.hostname === "api.linkedin.com" &&
              parsedUrl.pathname.startsWith("/rest/images") &&
              parsedUrl.searchParams.get("action") === "initializeUpload"
            ) {
              return {
                body: JSON.stringify({
                  value: {
                    image: "urn:li:image:person_img_1",
                    uploadUrl: "https://upload.linkedin.example/person-img",
                    uploadUrlExpiresAt: 1_900_000_000_000,
                  },
                }),
                status: 200,
              };
            }
            if (
              parsedUrl.protocol === "https:" &&
              parsedUrl.hostname === "upload.linkedin.example" &&
              request.method === "PUT"
            ) {
              return { body: "", status: 201 };
            }
            if (
              parsedUrl.hostname === "api.linkedin.com" &&
              parsedUrl.pathname.startsWith("/rest/posts") &&
              request.method === "POST"
            ) {
              liCounter += 1;
              return {
                body: "{}",
                headers: {
                  "content-type": "application/json",
                  "x-restli-id": `urn:li:share:li_${String(liCounter)}`,
                },
                status: 201,
              };
            }
            if (
              parsedUrl.hostname === "api.linkedin.com" &&
              parsedUrl.pathname.startsWith("/rest/socialActions/") &&
              request.method === "POST"
            ) {
              return { body: JSON.stringify({ id: "li_comment_1" }), status: 201 };
            }
            if (
              parsedUrl.hostname === "api.x.com" &&
              parsedUrl.pathname.startsWith("/2/media/upload/initialize")
            ) {
              return {
                body: JSON.stringify({ data: { id: "x_vid_1", media_key: "7_x_vid_1" } }),
                status: 200,
              };
            }
            if (
              parsedUrl.hostname === "api.x.com" &&
              parsedUrl.pathname.startsWith("/2/media/upload/") &&
              parsedUrl.pathname.includes("/append")
            ) {
              return { body: JSON.stringify({ data: { expires_at: 3600 } }), status: 200 };
            }
            if (
              parsedUrl.hostname === "api.x.com" &&
              parsedUrl.pathname.startsWith("/2/media/upload/") &&
              parsedUrl.pathname.includes("/finalize")
            ) {
              return {
                body: JSON.stringify({
                  data: {
                    id: "x_vid_1",
                    media_key: "7_x_vid_1",
                    processing_info: { state: "succeeded" },
                  },
                }),
                status: 200,
              };
            }
            if (
              parsedUrl.hostname === "api.x.com" &&
              parsedUrl.pathname.startsWith("/2/media/upload") &&
              request.method === "POST"
            ) {
              return {
                body: JSON.stringify({ data: { id: "x_img_1", media_key: "3_x_img_1" } }),
                status: 200,
              };
            }
            if (
              parsedUrl.hostname === "api.x.com" &&
              parsedUrl.pathname.startsWith("/2/media/metadata") &&
              request.method === "POST"
            ) {
              return { body: JSON.stringify({ data: { id: "x_img_1" } }), status: 200 };
            }
            if (
              parsedUrl.hostname === "api.x.com" &&
              parsedUrl.pathname.startsWith("/2/tweets") &&
              request.method === "POST"
            ) {
              return {
                body: JSON.stringify({ data: { id: "x_post_1", text: "ok" } }),
                status: 201,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const layer = SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp));

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const li = registry.get("linkedin");

          // 1. LinkedIn Personal profile (`urn:li:person:...`) with image + connections visibility + disableReshare + firstComment
          const personRes = yield* li.publish({
            credentials: makeCreds("urn:li:person:abc123", "maxime"),
            firstComment: "Personal follow-up note",
            media: [
              {
                altText: "Chart",
                byteSize: 18,
                mimeType: "image/png",
                url: "https://cdn.peal.example/chart.png",
              },
            ],
            targetOptions: {
              disableReshare: true,
              platform: "linkedin",
              visibility: "connections",
            },
            text: "Personal profile update",
          });
          expect(personRes.externalPostId).toBe("urn:li:share:li_1");
          expect(personRes.firstCommentId).toBe("li_comment_1");
          expect(personRes.warnings).toEqual([]);

          // 2. LinkedIn Company Page (`urn:li:organization:...`): connections degrades safely to PUBLIC with warning
          const orgRes = yield* li.publish({
            credentials: makeCreds("urn:li:organization:998877", "northwind"),
            firstComment: "Company comment",
            media: [],
            targetOptions: { platform: "linkedin", visibility: "connections" },
            text: "Organization announcement",
          });
          expect(orgRes.externalPostId).toBe("urn:li:share:li_2");
          expect(orgRes.firstCommentId).toBe("li_comment_1");
          expect(
            orgRes.warnings.some((warning) => warning.includes("connections-only visibility")),
          ).toBe(true);

          // 3. X direct image upload + chunked video upload with OAuth2 Bearer token (`media.write` scope)
          const xAdapter = registry.get("x");
          const xCreds = makeCreds("x_user_99", "@northwind");
          const xImgPost = yield* xAdapter.publish({
            credentials: xCreds,
            media: [
              {
                altText: "Launch diagram",
                byteSize: 18,
                mimeType: "image/png",
                url: "https://cdn.peal.example/diagram.png",
              },
            ],
            targetOptions: { platform: "x" },
            text: "Image upload on X v2",
          });
          expect(xImgPost.externalPostId).toBe("x_post_1");

          const xVidPost = yield* xAdapter.publish({
            credentials: xCreds,
            media: [
              {
                byteSize: 18,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/clip.mp4",
              },
            ],
            targetOptions: { platform: "x" },
            text: "Video upload on X v2",
          });
          expect(xVidPost.externalPostId).toBe("x_post_1");
        }).pipe(Effect.provide(layer));

        const recorded = yield* Ref.get(requestsRef);
        const liPosts = recorded.filter((item) => {
          const parsed = new URL(item.url);
          return (
            parsed.hostname === "api.linkedin.com" &&
            parsed.pathname.startsWith("/rest/posts") &&
            item.method === "POST"
          );
        });
        expect(liPosts.length).toBe(2);
        expect(liPosts[0]?.bodyText).toContain('"author":"urn:li:person:abc123"');
        expect(liPosts[0]?.bodyText).toContain('"visibility":"CONNECTIONS"');
        expect(liPosts[0]?.bodyText).toContain('"isReshareDisabledByAuthor":true');
        expect(liPosts[1]?.bodyText).toContain('"author":"urn:li:organization:998877"');
        expect(liPosts[1]?.bodyText).toContain('"visibility":"PUBLIC"');

        const xMediaUploads = recorded.filter((item) => {
          const parsed = new URL(item.url);
          return parsed.hostname === "api.x.com" && parsed.pathname.startsWith("/2/media/upload");
        });
        // 1 direct image + 3 chunked video calls (initialize, append, finalize)
        expect(xMediaUploads.length).toBe(4);
        for (const uploadReq of xMediaUploads) {
          expect(uploadReq.headers["authorization"]).toBe("Bearer tok_readiness_test");
        }
      }),
  );
});
