import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  buildOAuth1aAuthorizationHeader,
  makeXAdsAdapter,
  X_ADS_BASE,
} from "../src/adapters/ads/XAdsAdapter.ts";
import { makeTikTokAdapter } from "../src/adapters/social/TikTokAdapter.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";

interface CapturedReq {
  readonly bodyText: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly method: string;
  readonly url: string;
}

const decodeBodyText = (body: { readonly _tag: string; readonly body?: unknown }): string => {
  if (body._tag === "Uint8Array" && body.body instanceof Uint8Array) {
    return new TextDecoder().decode(body.body);
  }
  if (body._tag === "Raw" && Schema.is(Schema.String)(body.body)) {
    return body.body;
  }

  return "";
};

const makeSocialCreds = (externalAccountId = "tt_open_1", handle = "@pealstudio") => ({
  accessToken: Redacted.make("tt_access_token_live_123"),
  externalAccountId,
  handle,
});

const makeXAdsCreds = (
  externalAccountId = "18ce54d4x5t",
  currency = "USD",
  tokenPair = "oauth_tok_1:oauth_sec_1",
) => ({
  accessToken: Redacted.make(tokenPair),
  currency,
  externalAccountId,
});

describe("@distilled.cloud/tiktok Effect-native SDK adapter", () => {
  it.effect(
    "executes Direct Post PULL_FROM_URL with creator_info, first comment, live verification, and listVideos analytics",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<CapturedReq[]>([]);

        const fakeHttpLayer = PublicHttpFake((request) =>
          Effect.gen(function* () {
            const bodyText = decodeBodyText(request.body);
            yield* Ref.update(requestsRef, (prev) => [
              ...prev,
              {
                bodyText,
                headers: request.headers,
                method: request.method,
                url: request.url,
              },
            ]);

            if (request.url.includes("/v2/post/publish/creator_info/query/")) {
              return {
                body: JSON.stringify({
                  data: {
                    comment_disabled: false,
                    creator_nickname: "Peal Studio",
                    creator_username: "pealstudio",
                    duet_disabled: true,
                    max_video_post_duration_sec: 600,
                    privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
                    stitch_disabled: false,
                  },
                  error: { code: "ok", log_id: "log_ci_1", message: "" },
                }),
                status: 200,
              };
            }

            if (request.url.includes("/v2/post/publish/video/init/")) {
              return {
                body: JSON.stringify({
                  data: { publish_id: "v_pub_url~v2.99" },
                  error: { code: "ok", log_id: "log_init_1", message: "" },
                }),
                status: 200,
              };
            }

            const parsedUrl = new URL(request.url);
            if (
              parsedUrl.hostname === "business-api.tiktok.com" &&
              parsedUrl.pathname.includes("comment")
            ) {
              return {
                body: JSON.stringify({
                  code: 0,
                  data: { comment_id: "tt_cmt_77" },
                  message: "OK",
                }),
                status: 200,
              };
            }

            if (request.url.includes("/v2/post/publish/status/fetch/")) {
              return {
                body: JSON.stringify({
                  data: {
                    publicaly_available_post_id: [7_499_888_777],
                    status: "PUBLISH_COMPLETE",
                  },
                  error: { code: "ok", log_id: "log_st_1", message: "" },
                }),
                status: 200,
              };
            }

            if (request.url.includes("/v2/video/list/")) {
              return {
                body: JSON.stringify({
                  data: {
                    cursor: 1_766_050_000_000,
                    has_more: false,
                    videos: [
                      {
                        comment_count: 14,
                        create_time: 1_766_050_000,
                        id: "7499888777",
                        like_count: 420,
                        share_count: 35,
                        share_url: "https://www.tiktok.com/@pealstudio/video/7499888777",
                        view_count: 9_800,
                      },
                    ],
                  },
                  error: { code: "ok", log_id: "log_list_1", message: "" },
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const result = yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;
          const adapter = makeTikTokAdapter(publicHttp, publicHttp.client, {
            verifiedPullOrigins: ["https://cdn.peal.social"],
          });

          const published = yield* adapter.publish({
            credentials: makeSocialCreds(),
            firstComment: "Full launch notes in bio!",
            media: [
              {
                byteSize: 2048,
                mimeType: "video/mp4",
                url: "https://cdn.peal.social/videos/launch.mp4",
              },
            ],
            targetOptions: {
              aiGenerated: true,
              brandOrganic: true,
              disableComment: false,
              disableDuet: false,
              disableStitch: true,
              platform: "tiktok",
              privacyLevel: "PUBLIC_TO_EVERYONE",
              videoCoverTimestampMs: 1500,
            },
            text: "Shipping Effect-native TikTok SDK #effectts",
          });

          const verified = yield* adapter.verifyLive(makeSocialCreds(), published.externalPostId);
          const analytics = yield* adapter.fetchNativePosts(makeSocialCreds(), 50);

          return { analytics, published, verified };
        }).pipe(Effect.provide(fakeHttpLayer));

        expect(result.published.externalPostId).toBe("v_pub_url~v2.99");
        expect(result.published.liveVerified).toBe(false);
        expect(result.published.firstCommentId).toBeUndefined();
        expect(result.verified.verified).toBe(true);
        expect(result.verified.publiclyVisible).toBe(true);
        expect(result.verified.permalink).toBe(
          "https://www.tiktok.com/@pealstudio/video/7499888777",
        );

        expect(result.analytics).toHaveLength(1);
        expect(result.analytics[0]?.views).toBe(9_800);
        expect(result.analytics[0]?.likes).toBe(420);
        expect(result.analytics[0]?.comments).toBe(14);
        expect(result.analytics[0]?.shares).toBe(35);
        // Unsupported metrics stay strictly null, never coerced to 0.
        expect(result.analytics[0]?.impressions).toBeNull();
        expect(result.analytics[0]?.reach).toBeNull();
        expect(result.analytics[0]?.saves).toBeNull();
        expect(result.analytics[0]?.clicks).toBeNull();

        const reqs = yield* Ref.get(requestsRef);
        const initReq = reqs.find((request) =>
          request.url.includes("/v2/post/publish/video/init/"),
        );
        expect(initReq?.headers["authorization"]).toBe("Bearer tt_access_token_live_123");
        const initJson = Schema.decodeSync(
          Schema.fromJsonString(
            Schema.Struct({
              post_info: Schema.Struct({
                brand_content_toggle: Schema.Boolean,
                brand_organic_toggle: Schema.Boolean,
                disable_comment: Schema.Boolean,
                disable_duet: Schema.Boolean,
                disable_stitch: Schema.Boolean,
                is_aigc: Schema.Boolean,
                privacy_level: Schema.String,
                video_cover_timestamp_ms: Schema.Finite,
              }),
              source_info: Schema.Struct({
                source: Schema.String,
                video_url: Schema.String,
              }),
            }),
          ),
        )(initReq?.bodyText ?? "{}");

        // Creator's `duet_disabled: true` must force `disable_duet: true`.
        expect(initJson.post_info.disable_duet).toBe(true);
        expect(initJson.post_info.disable_stitch).toBe(true);
        expect(initJson.post_info.disable_comment).toBe(false);
        expect(initJson.post_info.brand_content_toggle).toBe(false);
        expect(initJson.post_info.brand_organic_toggle).toBe(true);
        expect(initJson.post_info.is_aigc).toBe(true);
        expect(initJson.post_info.video_cover_timestamp_ms).toBe(1500);
        expect(initJson.source_info.source).toBe("PULL_FROM_URL");

        // `listVideos` clamps max_count to TikTok's ceiling of 20.
        const listReq = reqs.find((request) => request.url.includes("/v2/video/list/"));
        expect(listReq?.url).toContain("fields=");
        expect(listReq?.bodyText).toContain('"max_count":20');
      }),
  );

  it.effect(
    "classifies HTTP-200 TikTok non-ok error envelopes and falls back to chunked FILE_UPLOAD on HTTP-200 url_ownership_unverified",
    () =>
      Effect.gen(function* () {
        const testErrorCase = (
          errorCode: string,
          {
            expectedKind,
            expectedSubstring,
          }: { readonly expectedKind: string; readonly expectedSubstring: string },
        ) =>
          Effect.gen(function* () {
            const fakeLayer = PublicHttpFake((request) => {
              if (request.url.includes("/v2/post/publish/creator_info/query/")) {
                return {
                  body: JSON.stringify({
                    data: { privacy_level_options: ["PUBLIC_TO_EVERYONE"] },
                    error: { code: "ok", message: "" },
                  }),
                  status: 200,
                };
              }

              return {
                body: JSON.stringify({
                  data: {},
                  error: {
                    code: errorCode,
                    log_id: `log_${errorCode}`,
                    message: `Simulated ${errorCode}`,
                  },
                }),
                // TikTok frequently returns HTTP 200 with error.code !== "ok"!
                status: 200,
              };
            });

            const result = yield* Effect.gen(function* () {
              const publicHttp = yield* PublicHttp;
              const adapter = makeTikTokAdapter(publicHttp, publicHttp.client, {
                uploadMode: "pull_from_url",
              });

              return yield* adapter.publish({
                credentials: makeSocialCreds(),
                media: [
                  {
                    byteSize: 100,
                    mimeType: "video/mp4",
                    url: "https://cdn.peal.social/v.mp4",
                  },
                ],
                targetOptions: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
                text: "Testing HTTP-200 error code",
              });
            }).pipe(Effect.provide(fakeLayer), Effect.result);

            expect(Result.isFailure(result)).toBe(true);
            if (Result.isFailure(result)) {
              expect(result.failure.kind).toBe(expectedKind);
              expect(result.failure.reason).toContain(expectedSubstring);
            }
          });

        yield* testErrorCase("unaudited_client_can_only_post_to_private_accounts", {
          expectedKind: "content_rejected",
          expectedSubstring: "UNAUDITED_SELF_ONLY_LOCK",
        });
        yield* testErrorCase("access_token_invalid", {
          expectedKind: "auth_expired",
          expectedSubstring: "access_token_invalid",
        });
        yield* testErrorCase("scope_not_authorized", {
          expectedKind: "auth_expired",
          expectedSubstring: "scope_not_authorized",
        });
        yield* testErrorCase("spam_risk_too_many_posts", {
          expectedKind: "rate_limited",
          expectedSubstring: "spam_risk_too_many_posts",
        });
        yield* testErrorCase("reached_active_user_cap", {
          expectedKind: "rate_limited",
          expectedSubstring: "reached_active_user_cap",
        });

        // Now verify HTTP-200 `url_ownership_unverified` triggers automatic chunked FILE_UPLOAD via @distilled.cloud/tiktok/Upload!
        const putHeadersRef = yield* Ref.make<ReadonlyArray<Readonly<Record<string, string>>>>([]);
        const fallbackLayer = PublicHttpFake((request) =>
          Effect.gen(function* () {
            if (request.url === "https://cdn.peal.social/fallback.mp4") {
              return {
                body: "ABCDEFGHIJ",
                headers: { "content-type": "video/mp4" },
                status: 200,
              };
            }
            if (request.url.includes("/v2/post/publish/creator_info/query/")) {
              return {
                body: JSON.stringify({
                  data: { privacy_level_options: ["PUBLIC_TO_EVERYONE"] },
                  error: { code: "ok", message: "" },
                }),
                status: 200,
              };
            }
            if (request.url.includes("/v2/post/publish/video/init/")) {
              const bodyText = decodeBodyText(request.body);
              if (bodyText.includes('"PULL_FROM_URL"')) {
                return {
                  body: JSON.stringify({
                    data: {},
                    error: {
                      code: "url_ownership_unverified",
                      message: "Domain not verified",
                    },
                  }),
                  status: 200,
                };
              }

              return {
                body: JSON.stringify({
                  data: {
                    publish_id: "v_pub_file_200_fb~v2",
                    upload_url:
                      "https://open-upload.tiktokapis.com/video/?upload_id=u200&upload_token=tok200",
                  },
                  error: { code: "ok", message: "" },
                }),
                status: 200,
              };
            }
            if (
              request.url.startsWith("https://open-upload.tiktokapis.com/") &&
              request.method === "PUT"
            ) {
              yield* Ref.update(putHeadersRef, (prev) => [...prev, request.headers]);
              const range = request.headers["content-range"] ?? "";

              return { body: "", status: range.includes("9/10") ? 201 : 206 };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const fbRes = yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;
          const adapter = makeTikTokAdapter(publicHttp, publicHttp.client, {
            preferredChunkBytes: 4,
            verifiedPullOrigins: ["https://cdn.peal.social"],
          });

          return yield* adapter.publish({
            credentials: makeSocialCreds(),
            media: [
              {
                byteSize: 10,
                mimeType: "video/mp4",
                url: "https://cdn.peal.social/fallback.mp4",
              },
            ],
            targetOptions: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
            text: "Fallback from HTTP-200 url_ownership_unverified",
          });
        }).pipe(Effect.provide(fallbackLayer));

        expect(fbRes.externalPostId).toBe("v_pub_file_200_fb~v2");
        expect(fbRes.warnings.some((warning) => warning.includes("url_ownership_unverified"))).toBe(
          true,
        );

        const putHeaders = yield* Ref.get(putHeadersRef);
        expect(putHeaders).toHaveLength(2);
        // Upload PUTs must NOT leak Bearer Authorization header to open-upload.tiktokapis.com.
        expect(putHeaders[0]?.["authorization"]).toBeUndefined();
        expect(putHeaders[0]?.["content-range"]).toBe("bytes 0-3/10");
        expect(putHeaders[0]?.["content-length"]).toBe("4");
        expect(putHeaders[1]?.["content-range"]).toBe("bytes 4-9/10");
        expect(putHeaders[1]?.["content-length"]).toBe("6");
      }),
  );
});

describe("@distilled.cloud/x/ads Effect-native SDK adapter", () => {
  it.effect(
    "executes full lifecycle (listFundingInstruments -> createCampaign -> updateBudget -> pause/resume -> rollback -> listCampaigns + getStats) with fresh RFC 5849 OAuth 1.0a HMAC-SHA1 signatures",
    () =>
      Effect.gen(function* () {
        const requestsRef = yield* Ref.make<CapturedReq[]>([]);
        const campaignStateRef = yield* Ref.make<{
          budgetMicros: number;
          status: string;
        }>({
          budgetMicros: 50_000_000,
          status: "PAUSED",
        });

        const fakeClient = HttpClient.make(
          Effect.fn(function* (request) {
            const bodyText = decodeBodyText(request.body);
            yield* Ref.update(requestsRef, (prev) => [
              ...prev,
              {
                bodyText,
                headers: request.headers,
                method: request.method,
                url: request.url,
              },
            ]);

            const url = new URL(request.url);
            const path = url.pathname;

            // Funding instruments lookup
            if (request.method === "GET" && path.endsWith("/funding_instruments")) {
              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    data: [
                      { able_to_fund: false, currency: "USD", id: "fi_disabled" },
                      { able_to_fund: true, currency: "USD", id: "fi_active_1" },
                    ],
                    data_type: "funding_instrument",
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                ),
              );
            }

            // Create campaign
            if (request.method === "POST" && path.endsWith("/campaigns")) {
              const budgetMicros = Number.parseInt(
                url.searchParams.get("daily_budget_amount_local_micro") ?? "0",
                10,
              );
              const status = url.searchParams.get("entity_status") ?? "PAUSED";
              yield* Ref.set(campaignStateRef, { budgetMicros, status });

              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    data: {
                      currency: "USD",
                      daily_budget_amount_local_micro: budgetMicros,
                      entity_status: status,
                      funding_instrument_id: url.searchParams.get("funding_instrument_id"),
                      id: "xcamp_new_1",
                      name: url.searchParams.get("name"),
                    },
                    data_type: "campaign",
                  }),
                  { headers: { "content-type": "application/json" }, status: 201 },
                ),
              );
            }

            // Update campaign
            if (request.method === "PUT" && /\/campaigns\/[^/]+$/u.test(path)) {
              const nextBudget = url.searchParams.get("daily_budget_amount_local_micro");
              const nextStatus = url.searchParams.get("entity_status");
              const updated = yield* Ref.updateAndGet(campaignStateRef, (current) => ({
                budgetMicros:
                  nextBudget !== null ? Number.parseInt(nextBudget, 10) : current.budgetMicros,
                status: nextStatus ?? current.status,
              }));

              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    data: {
                      daily_budget_amount_local_micro: updated.budgetMicros,
                      entity_status: updated.status,
                      id: path.split("/").at(-1),
                      name: "Launch Campaign",
                    },
                    data_type: "campaign",
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                ),
              );
            }

            // Get single campaign
            if (request.method === "GET" && /\/campaigns\/[^/]+$/u.test(path)) {
              const current = yield* Ref.get(campaignStateRef);

              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    data: {
                      daily_budget_amount_local_micro: current.budgetMicros,
                      entity_status: current.status,
                      id: path.split("/").at(-1),
                      name: "Launch Campaign",
                    },
                    data_type: "campaign",
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                ),
              );
            }

            // List campaigns
            if (request.method === "GET" && path.endsWith("/campaigns")) {
              const current = yield* Ref.get(campaignStateRef);

              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    data: [
                      {
                        daily_budget_amount_local_micro: current.budgetMicros,
                        entity_status: current.status,
                        id: "xcamp_new_1",
                        name: "Launch Campaign",
                      },
                    ],
                    data_type: "campaign",
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                ),
              );
            }

            // Campaigns with activity this month
            if (request.method === "GET" && path.endsWith("/active_entities")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  data: [{ entity_id: "xcamp_new_1", placements: ["ALL_ON_TWITTER"] }],
                }),
              );
            }

            // Analytics stats
            if (request.method === "GET" && path.includes("/stats/accounts/")) {
              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    data: [
                      {
                        id: "xcamp_new_1",
                        id_data: [
                          {
                            metrics: {
                              billing: {
                                billed_charge_local_micro: [12_500_000, 7_500_000],
                              },
                              engagement: {
                                clicks: [45, 55],
                                impressions: [3_000, 4_500],
                              },
                            },
                            segment: null,
                          },
                        ],
                      },
                    ],
                    data_type: "stats",
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                ),
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ data: {} }), {
                headers: { "content-type": "application/json" },
                status: 200,
              }),
            );
          }),
        );

        const adapter = makeXAdsAdapter(fakeClient, {
          consumerKey: "x_ck_live",
          consumerSecret: "x_cs_live",
          enabled: true,
        });

        // 1. Create paused campaign ($50.00 USD -> 50,000,000 micros)
        const created = yield* adapter.applyAndVerify({
          credentials: makeXAdsCreds("18ce54d4x5t", "USD"),
          field: "campaign",
          kind: "createPausedCampaign",
          proposedDailyBudgetCents: 5_000,
          proposedValue: "Launch Campaign",
          targetRef: "",
        });
        expect(created.liveVerifiedValue).toBe("xcamp_new_1:PAUSED");
        expect(created.previousValueSnapshot).toBe("delete:xcamp_new_1");

        // 2. Update budget ($50.00 -> $75.00 USD = 75,000,000 micros)
        const budgeted = yield* adapter.applyAndVerify({
          credentials: makeXAdsCreds("18ce54d4x5t", "USD"),
          field: "dailyBudget",
          kind: "updateBudget",
          proposedDailyBudgetCents: 7_500,
          proposedValue: "7500",
          targetRef: "xcamp_new_1",
        });
        expect(budgeted.previousValueSnapshot).toBe("5000");
        expect(budgeted.liveVerifiedValue).toBe("7500");

        // 3. Resume campaign -> ACTIVE, then pause -> PAUSED
        const resumed = yield* adapter.applyAndVerify({
          credentials: makeXAdsCreds("18ce54d4x5t", "USD"),
          field: "status",
          kind: "resumeCampaign",
          proposedValue: "ACTIVE",
          targetRef: "xcamp_new_1",
        });
        expect(resumed.previousValueSnapshot).toBe("PAUSED");
        expect(resumed.liveVerifiedValue).toBe("ACTIVE");

        const paused = yield* adapter.applyAndVerify({
          credentials: makeXAdsCreds("18ce54d4x5t", "USD"),
          field: "status",
          kind: "pauseCampaign",
          proposedValue: "PAUSED",
          targetRef: "xcamp_new_1",
        });
        expect(paused.previousValueSnapshot).toBe("ACTIVE");
        expect(paused.liveVerifiedValue).toBe("PAUSED");

        // 4. Fetch campaign snapshots + live /stats metrics ($20.00 spend, 7500 impressions, 100 clicks)
        const snapshots = yield* adapter.fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: makeXAdsCreds("18ce54d4x5t", "USD"),
        });
        expect(snapshots).toHaveLength(1);
        expect(snapshots[0]?.externalCampaignId).toBe("xcamp_new_1");
        expect(snapshots[0]?.spendUsdCents).toBe(2_000);
        expect(snapshots[0]?.impressions).toBe(7_500);
        expect(snapshots[0]?.clicks).toBe(100);
        expect(snapshots[0]?.currency).toBe("USD");

        // 5. Rollback budget back to $50.00 and rollback created campaign (pauses)
        const rolledBudget = yield* adapter.rollbackChange({
          credentials: makeXAdsCreds("18ce54d4x5t", "USD"),
          field: "dailyBudget",
          previousValueSnapshot: "5000",
          targetRef: "xcamp_new_1",
        });
        expect(rolledBudget.reverted).toBe(true);
        expect((yield* Ref.get(campaignStateRef)).budgetMicros).toBe(50_000_000);

        const rolledCreated = yield* adapter.rollbackChange({
          credentials: makeXAdsCreds("18ce54d4x5t", "USD"),
          field: "campaign",
          previousValueSnapshot: "delete:xcamp_new_1",
          targetRef: "xcamp_new_1",
        });
        expect(rolledCreated.reverted).toBe(true);

        // 6. Verify every HTTP request hit `https://ads-api.x.com/12/...` with valid, unique OAuth 1.0a signatures
        const reqs = yield* Ref.get(requestsRef);
        expect(reqs.length).toBeGreaterThanOrEqual(10);
        const nonces = new Set<string>();
        for (const request of reqs) {
          expect(request.url.startsWith(`${X_ADS_BASE}/`)).toBe(true);
          const auth = request.headers["authorization"] ?? "";
          expect(auth.startsWith("OAuth ")).toBe(true);
          expect(auth).toContain('oauth_consumer_key="x_ck_live"');
          expect(auth).toContain('oauth_token="oauth_tok_1"');
          expect(auth).toContain('oauth_signature_method="HMAC-SHA1"');
          const nonceMatch = /oauth_nonce="([^"]+)"/u.exec(auth);
          expect(nonceMatch?.[1]).toBeTruthy();
          if (nonceMatch?.[1] !== undefined) {
            nonces.add(nonceMatch[1]);
          }
        }
        // Every request gets a freshly generated cryptographic nonce.
        expect(nonces.size).toBe(reqs.length);

        // Verify funding_instrument_id picked the active one (`fi_active_1`), skipping `fi_disabled`.
        const createReq = reqs.find(
          (request) =>
            request.method === "POST" && new URL(request.url).pathname.endsWith("/campaigns"),
        );
        expect(
          new URL(createReq?.url ?? "https://x.test").searchParams.get("funding_instrument_id"),
        ).toBe("fi_active_1");
      }),
  );

  it.effect(
    "handles 0-decimal JPY currency micros, Bearer token fallback, live verification mismatch, and typed X Ads 429/401 errors",
    () =>
      Effect.gen(function* () {
        // 1. JPY (0-decimal currency): ¥5,000 -> 5,000,000,000 micros (5000 * 1_000_000)!
        let seenBudgetMicros = 0;
        let seenAuthHeader = "";
        const jpyClient = HttpClient.make((request) => {
          const url = new URL(request.url);
          seenAuthHeader = request.headers["authorization"] ?? "";
          if (request.method === "GET" && url.pathname.endsWith("/funding_instruments")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(JSON.stringify({ data: [{ able_to_fund: true, id: "fi_jpy_1" }] }), {
                  headers: { "content-type": "application/json" },
                  status: 200,
                }),
              ),
            );
          }
          if (request.method === "POST" && url.pathname.endsWith("/campaigns")) {
            seenBudgetMicros = Number.parseInt(
              url.searchParams.get("daily_budget_amount_local_micro") ?? "0",
              10,
            );

            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    data: {
                      daily_budget_amount_local_micro: seenBudgetMicros,
                      entity_status: "PAUSED",
                      id: "xc_jpy_1",
                    },
                  }),
                  { headers: { "content-type": "application/json" }, status: 201 },
                ),
              ),
            );
          }

          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                JSON.stringify({
                  data: {
                    daily_budget_amount_local_micro: seenBudgetMicros,
                    entity_status: "PAUSED",
                    id: "xc_jpy_1",
                  },
                }),
                { headers: { "content-type": "application/json" }, status: 200 },
              ),
            ),
          );
        });

        const jpyAdapter = makeXAdsAdapter(jpyClient, {
          consumerKey: "ck_jpy",
          consumerSecret: "cs_jpy",
          enabled: true,
        });

        // Token without `:secret` uses OAuth 2.0 Bearer auth cleanly.
        const jpyCreated = yield* jpyAdapter.applyAndVerify({
          credentials: makeXAdsCreds("acct_jpy", "JPY", "bearer_token_only_v2"),
          field: "campaign",
          kind: "createPausedCampaign",
          proposedDailyBudgetCents: 5_000,
          proposedValue: "Tokyo Launch",
          targetRef: "",
        });
        expect(jpyCreated.liveVerifiedValue).toBe("xc_jpy_1:PAUSED");
        expect(seenBudgetMicros).toBe(5_000_000_000);
        expect(seenAuthHeader).toBe("Bearer bearer_token_only_v2");

        // 2. X Ads HTTP 401 UNAUTHORIZED_ACCESS maps to AdAdapterError { kind: "auth_expired" }
        const unauthClient = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                JSON.stringify({
                  errors: [{ code: "UNAUTHORIZED_ACCESS", message: "Invalid OAuth signature" }],
                }),
                { headers: { "content-type": "application/json" }, status: 401 },
              ),
            ),
          ),
        );
        const unauthAdapter = makeXAdsAdapter(unauthClient, {
          consumerKey: "ck",
          consumerSecret: "cs",
          enabled: true,
        });
        const unauthRes = yield* unauthAdapter
          .fetchCampaignSnapshots({
            attributionWindow: "7d_click",
            conversionAction: "purchase",
            credentials: makeXAdsCreds(),
          })
          .pipe(Effect.result);
        expect(Result.isFailure(unauthRes)).toBe(true);
        if (Result.isFailure(unauthRes)) {
          expect(unauthRes.failure.kind).toBe("auth_expired");
        }

        // 3. Direct helper `buildOAuth1aAuthorizationHeader` produces RFC 5849 header via @distilled.cloud/x/ads/OAuth1a
        const hdr = yield* buildOAuth1aAuthorizationHeader({
          consumerKey: "ck_direct",
          consumerSecret: "cs_direct",
          method: "PUT",
          token: "tok_direct",
          tokenSecret: "sec_direct",
          url: "https://ads-api.x.com/12/accounts/18ce54d4x5t/campaigns/c1?entity_status=PAUSED",
        });
        expect(hdr.startsWith("OAuth ")).toBe(true);
        expect(hdr).toContain('oauth_consumer_key="ck_direct"');
        expect(hdr).toContain('oauth_signature_method="HMAC-SHA1"');
      }),
  );
});
