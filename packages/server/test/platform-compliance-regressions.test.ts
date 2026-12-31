import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  MarkMediaReady,
  PealApi,
  ReserveMediaUpload,
  SchedulePost,
} from "@peal/domain";
import type { AdNetwork } from "@peal/shared/Ads";
import {
  AdAccountId,
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { validateTikTokDisclosures } from "@peal/shared/PostText";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { makeBlueskyAdapter } from "../src/adapters/social/BlueskyAdapter.ts";
import { makeLinkedInAdapter } from "../src/adapters/social/LinkedInAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import type { SocialPlatformAdapter } from "../src/adapters/social/SocialAdapter.ts";
import { makeTikTokAdapter, queryTikTokCreatorInfo } from "../src/adapters/social/TikTokAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import {
  ServerConfigSchema,
  ServerConfigTest,
  makeTestServerConfig,
} from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { BillingRoutes, computeFrenchWithdrawalDeadlineMs } from "../src/http/BillingRoutes.ts";
import {
  AD_OAUTH_DESCRIPTORS,
  canPostFirstComment,
  resolveSocialOAuthScopes,
} from "../src/http/oauth/descriptors.ts";
import { resolveAdAccountProfiles, resolveSocialProfiles } from "../src/http/oauth/profiles.ts";
import {
  revokeGoogleOAuthToken,
  revokeTikTokOrganicToken,
  revokeXOAuthToken,
} from "../src/http/oauth/tokenRevocation.ts";
import { exchangeXAdsOAuth1Token } from "../src/http/oauth/xAdsOAuth1.ts";
import { OAuthConnectRoutes, startAdOAuthFlow } from "../src/http/OAuthConnectRoutes.ts";
import { PealServerRoutes, normalizeHttpRoute } from "../src/http/PealHttpServer.ts";
import {
  MailDeliveryError,
  Mailer,
  MailerMemory,
  ReconnectAlertsLive,
} from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp } from "../src/outbound/PublicHttp.ts";
import type { PublicHttpShape } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import {
  PostHogServiceMemory,
  buildCapabilitiesFromConfig,
} from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import {
  PublishDispatcherLive,
  computeXCrossAccountFingerprint,
  runPostDispatchOnce,
} from "../src/workers/PostDispatchWorker.ts";

const makeRecordingPublicHttp = (
  handler: (
    url: string,
    method: string,
    bodyText: string,
    headers: Record<string, string>,
  ) => { readonly body: string; readonly status: number },
): PublicHttpShape => {
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      let bodyText = "";
      if (request.body._tag === "Uint8Array") {
        bodyText = new TextDecoder().decode(request.body.body);
      }
      const headersRecord: Record<string, string> = {};
      for (const [key, value] of Object.entries(request.headers)) {
        headersRecord[key.toLowerCase()] = value;
      }
      const response = handler(request.url, request.method, bodyText, headersRecord);

      return HttpClientResponse.fromWeb(
        request,
        new Response(response.body, {
          headers: { "content-type": "application/json" },
          status: response.status,
        }),
      );
    }),
  );

  return {
    client,
    clientWithPolicy: () => client,
    execute: (request) => client.execute(request),
    executeWithPolicy: (request) => client.execute(request),
  };
};

describe("Platform compliance backend regressions", () => {
  it.effect("revokes Google, TikTok Organic, and X tokens upstream without failing on errors", () =>
    Effect.gen(function* () {
      const calls: Array<{
        readonly auth: string | undefined;
        readonly body: string;
        readonly url: string;
      }> = [];

      const publicHttp = makeRecordingPublicHttp((url, _method, body, headers) => {
        calls.push({ auth: headers["authorization"], body, url });
        return { body: "{}", status: 200 };
      });

      const baseConfig = makeTestServerConfig({
        tiktokClientKey: Option.some("tt_key_1"),
        tiktokClientSecret: Option.some(Redacted.make("tt_secret_1")),
        xClientId: Option.some("x_client_1"),
        xClientSecret: Option.some(Redacted.make("x_secret_1")),
      });

      const googleOutcome = yield* revokeGoogleOAuthToken({
        publicHttp,
        token: Redacted.make("ya29.google_token"),
      });
      const tiktokOutcome = yield* revokeTikTokOrganicToken({
        accessToken: Redacted.make("act.tiktok_token"),
        config: baseConfig,
        publicHttp,
      });
      const xOutcome = yield* revokeXOAuthToken({
        config: baseConfig,
        publicHttp,
        token: Redacted.make("x_oauth_token"),
        tokenTypeHint: "refresh_token",
      });

      expect(googleOutcome).toBe("revoked");
      expect(tiktokOutcome).toBe("revoked");
      expect(xOutcome).toBe("revoked");
      expect(calls).toHaveLength(3);
      expect(calls[0]?.url).toBe("https://oauth2.googleapis.com/revoke");
      expect(calls[0]?.body).toContain("token=ya29.google_token");
      expect(calls[1]?.url).toBe("https://open.tiktokapis.com/v2/oauth/revoke/");
      expect(calls[1]?.body).toContain("client_key=tt_key_1");
      expect(calls[1]?.body).toContain("client_secret=tt_secret_1");
      expect(calls[2]?.url).toBe("https://api.x.com/2/oauth2/revoke");
      expect(calls[2]?.auth).toMatch(/^Basic /u);

      // Upstream 500 degrades to "failed" instead of throwing
      const failingHttp = makeRecordingPublicHttp(() => ({ body: "error", status: 500 }));
      const failedOutcome = yield* revokeGoogleOAuthToken({
        publicHttp: failingHttp,
        token: Redacted.make("ya29.failing"),
      });
      expect(failedOutcome).toBe("failed");
    }),
  );

  it("asks to read what visitors write on a Page only once the comments inbox is on", () => {
    const scopesWhen = (metaCommentsInboxEnabled: boolean) =>
      resolveSocialOAuthScopes("facebook", null, {
        metaCommentsInboxEnabled,
        youtubeFirstCommentEnabled: false,
      }).split(",");

    expect(scopesWhen(false)).not.toContain("pages_read_user_content");
    expect(scopesWhen(true)).toContain("pages_read_user_content");
  });

  it("drops unused business_management from Meta Ads scopes and checks instagram_manage_comments for IG first comments", () => {
    expect(AD_OAUTH_DESCRIPTORS.meta.scopes).toBe(
      "ads_read,ads_management,pages_show_list,pages_read_engagement,pages_manage_ads",
    );
    expect(AD_OAUTH_DESCRIPTORS.meta.scopes).not.toContain("business_management");
    expect(canPostFirstComment("instagram", "instagram_basic instagram_content_publish")).toBe(
      false,
    );
    expect(
      canPostFirstComment(
        "instagram",
        "instagram_basic instagram_content_publish instagram_manage_comments",
      ),
    ).toBe(true);
  });

  it.effect(
    "TikTok Direct Post fails closed without privacyLevel and defaults interactions to disabled",
    () =>
      Effect.gen(function* () {
        const capturedBodies: string[] = [];
        const publicHttp = makeRecordingPublicHttp((url, _method, body) => {
          if (url.includes("/creator_info/query/")) {
            return {
              body: JSON.stringify({
                data: {
                  comment_disabled: false,
                  duet_disabled: false,
                  max_video_post_duration_sec: 60,
                  privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
                  stitch_disabled: false,
                },
                error: { code: "ok", message: "" },
              }),
              status: 200,
            };
          }
          if (url.includes("/post/publish/video/init/")) {
            capturedBodies.push(body);
            return {
              body: JSON.stringify({
                data: { publish_id: "v_pub_123" },
                error: { code: "ok", message: "" },
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const adapter = makeTikTokAdapter(publicHttp, publicHttp.client);
        const credentials = {
          accessToken: Redacted.make("tt_access"),
          externalAccountId: "open_id_1",
          handle: "@northstar",
        };

        // 1. Omitting privacyLevel must fail closed
        const missingPrivacy = yield* adapter
          .publish({
            credentials,
            media: [
              {
                byteSize: 1000,
                mimeType: "video/mp4",
                url: "https://cdn.example/video.mp4",
              },
            ],
            targetOptions: { deliveryMode: "directPost", platform: "tiktok" },
            text: "Hello TikTok",
          })
          .pipe(Effect.flip);
        expect(missingPrivacy.reason).toContain("privacyLevel");

        // 2. Valid Direct Post defaults disable_comment/duet/stitch to true when omitted
        const okResult = yield* adapter.publish({
          credentials,
          media: [
            {
              byteSize: 1000,
              mimeType: "video/mp4",
              url: "https://cdn.example/ok.mp4",
            },
          ],
          targetOptions: {
            deliveryMode: "directPost",
            platform: "tiktok",
            privacyLevel: "PUBLIC_TO_EVERYONE",
          },
          text: "Valid direct post",
        });
        expect(okResult.externalPostId).toBe("v_pub_123");
        const sent = Schema.decodeSync(
          Schema.fromJsonString(
            Schema.Struct({
              post_info: Schema.optional(
                Schema.Struct({
                  disable_comment: Schema.optional(Schema.Boolean),
                  disable_duet: Schema.optional(Schema.Boolean),
                  disable_stitch: Schema.optional(Schema.Boolean),
                  privacy_level: Schema.optional(Schema.String),
                }),
              ),
            }),
          ),
        )(capturedBodies[0] ?? "{}");
        expect(sent.post_info?.privacy_level).toBe("PUBLIC_TO_EVERYONE");
        expect(sent.post_info?.disable_comment).toBe(true);
        expect(sent.post_info?.disable_duet).toBe(true);
        expect(sent.post_info?.disable_stitch).toBe(true);
      }),
  );

  it.effect(
    "Bluesky adapter emits com.atproto.label.defs#selfLabels when contentLabel is provided",
    () =>
      Effect.gen(function* () {
        let capturedCreateRecord = "";
        const publicHttp = makeRecordingPublicHttp((url, _method, body) => {
          if (url.includes("com.atproto.repo.createRecord")) {
            capturedCreateRecord = body;
            return {
              body: JSON.stringify({
                cid: "bafy123",
                uri: "at://did:plc:abc/app.bsky.feed.post/1",
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const adapter = makeBlueskyAdapter({
          apiClient: publicHttp.client,
          mediaClient: publicHttp.client,
          uploadClient: publicHttp.client,
        });
        yield* adapter.publish({
          credentials: {
            accessToken: Redacted.make("bsky_jwt"),
            externalAccountId: "did:plc:abc",
            handle: "studio.bsky.social",
          },
          media: [],
          targetOptions: { contentLabel: "sexual", platform: "bluesky" },
          text: "Labeled post",
        });

        const parsed = Schema.decodeSync(
          Schema.fromJsonString(
            Schema.Struct({
              record: Schema.optional(
                Schema.Struct({
                  labels: Schema.optional(
                    Schema.Struct({
                      $type: Schema.optional(Schema.String),
                      values: Schema.optional(
                        Schema.Array(Schema.Struct({ val: Schema.optional(Schema.String) })),
                      ),
                    }),
                  ),
                }),
              ),
            }),
          ),
        )(capturedCreateRecord);
        expect(parsed.record?.labels?.$type).toBe("com.atproto.label.defs#selfLabels");
        expect(parsed.record?.labels?.values?.[0]?.val).toBe("sexual");
      }),
  );

  it.effect(
    "Bluesky video upload mints PDS Service Auth JWT (aud=did:web:<pds-host>, lxm=com.atproto.repo.uploadBlob) and targets video.bsky.app",
    () =>
      Effect.gen(function* () {
        const requests: Array<{
          readonly authorization: string | undefined;
          readonly method: string;
          readonly url: string;
        }> = [];
        let capturedRecordBody = "";

        const publicHttp = makeRecordingPublicHttp((url, method, body, headers) => {
          requests.push({
            authorization: headers["authorization"],
            method,
            url,
          });

          if (url === "https://cdn.peal.example/media/launch.mp4") {
            return {
              body: "fake-mp4-video-bytes",
              headers: { "content-type": "video/mp4" },
              status: 200,
            };
          }

          if (url.includes("/xrpc/com.atproto.server.getServiceAuth")) {
            return {
              body: JSON.stringify({ token: "svc_jwt_bsky_video_123" }),
              status: 200,
            };
          }

          if (url.includes("/xrpc/app.bsky.video.uploadVideo")) {
            return {
              body: JSON.stringify({
                did: "did:plc:video_user",
                jobId: "job_bsky_vid_1",
                state: "JOB_STATE_PROCESSING",
              }),
              status: 200,
            };
          }

          if (url.includes("/xrpc/app.bsky.video.getJobStatus")) {
            return {
              body: JSON.stringify({
                jobStatus: {
                  blob: {
                    $type: "blob",
                    mimeType: "video/mp4",
                    ref: { $link: "bafkreivideo123" },
                    size: 20,
                  },
                  did: "did:plc:video_user",
                  jobId: "job_bsky_vid_1",
                  state: "JOB_STATE_COMPLETED",
                },
              }),
              status: 200,
            };
          }

          if (url.includes("/xrpc/com.atproto.repo.createRecord")) {
            capturedRecordBody = body;
            return {
              body: JSON.stringify({
                cid: "bafyvideo1",
                uri: "at://did:plc:video_user/app.bsky.feed.post/vid1",
              }),
              status: 200,
            };
          }

          return { body: "{}", status: 404 };
        });

        const adapter = makeBlueskyAdapter({
          apiClient: publicHttp.client,
          mediaClient: publicHttp.client,
          uploadClient: publicHttp.client,
        });

        const publishFiber = yield* Effect.forkChild(
          adapter.publish({
            credentials: {
              accessToken: Redacted.make("pds_access_jwt_abc"),
              externalAccountId: "did:plc:video_user",
              handle: "studio.bsky.social",
              serviceUrl: "https://morel.us-east.host.bsky.network",
            },
            media: [
              {
                altText: "Product launch clip",
                byteSize: 20,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/media/launch.mp4",
              },
            ],
            targetOptions: { platform: "bluesky" },
            text: "Watch our launch clip",
          }),
        );
        yield* TestClock.adjust(Duration.seconds(10));
        const outcome = yield* Fiber.join(publishFiber);

        expect(outcome.externalPostId).toBe("at://did:plc:video_user/app.bsky.feed.post/vid1");

        const serviceAuthReq = requests.find((request) =>
          request.url.includes("/xrpc/com.atproto.server.getServiceAuth"),
        );
        expect(serviceAuthReq).toBeDefined();
        const serviceAuthUrl = new URL(serviceAuthReq?.url ?? "https://missing.invalid");
        expect(serviceAuthUrl.origin).toBe("https://morel.us-east.host.bsky.network");
        expect(serviceAuthUrl.searchParams.get("aud")).toBe(
          "did:web:morel.us-east.host.bsky.network",
        );
        expect(serviceAuthUrl.searchParams.get("lxm")).toBe("com.atproto.repo.uploadBlob");
        expect(serviceAuthReq?.authorization).toBe("Bearer pds_access_jwt_abc");

        const uploadReq = requests.find((request) =>
          request.url.includes("/xrpc/app.bsky.video.uploadVideo"),
        );
        expect(uploadReq).toBeDefined();
        const uploadUrl = new URL(uploadReq?.url ?? "https://missing.invalid");
        expect(uploadUrl.origin).toBe("https://video.bsky.app");
        expect(uploadUrl.searchParams.get("did")).toBe("did:plc:video_user");
        expect(uploadUrl.searchParams.get("name")).toBe("clip.mp4");
        expect(uploadReq?.authorization).toBe("Bearer svc_jwt_bsky_video_123");

        const statusReq = requests.find((request) =>
          request.url.includes("/xrpc/app.bsky.video.getJobStatus"),
        );
        expect(statusReq).toBeDefined();
        const statusUrl = new URL(statusReq?.url ?? "https://missing.invalid");
        expect(statusUrl.origin).toBe("https://video.bsky.app");
        expect(statusUrl.searchParams.get("jobId")).toBe("job_bsky_vid_1");
        expect(statusReq?.authorization).toBe("Bearer svc_jwt_bsky_video_123");

        const createReq = requests.find((request) =>
          request.url.includes("/xrpc/com.atproto.repo.createRecord"),
        );
        expect(createReq).toBeDefined();
        expect(new URL(createReq?.url ?? "https://missing.invalid").origin).toBe(
          "https://morel.us-east.host.bsky.network",
        );
        expect(createReq?.authorization).toBe("Bearer pds_access_jwt_abc");
        expect(capturedRecordBody).toContain("app.bsky.embed.video");
        expect(capturedRecordBody).toContain("bafkreivideo123");
      }),
  );

  it.effect(
    "Bluesky video upload resolves real PDS DID from plc.directory when serviceUrl is bsky.social, and recovers from AlreadyExists 409 + blob on JOB_STATE_FAILED",
    () =>
      Effect.gen(function* () {
        const requests: Array<{
          readonly authorization: string | undefined;
          readonly url: string;
        }> = [];
        let capturedRecordBody = "";

        const publicHttp = makeRecordingPublicHttp((url, _method, body, headers) => {
          requests.push({ authorization: headers["authorization"], url });

          if (url === "https://cdn.peal.example/media/reused.mp4") {
            return {
              body: "fake-mp4-video-bytes",
              headers: { "content-type": "video/mp4" },
              status: 200,
            };
          }

          if (url === "https://plc.directory/did:plc:entrywayuser123") {
            return {
              body: JSON.stringify({
                id: "did:plc:entrywayuser123",
                service: [
                  {
                    id: "#atproto_pds",
                    serviceEndpoint: "https://porcini.us-east.host.bsky.network",
                    type: "AtprotoPersonalDataServer",
                  },
                ],
              }),
              status: 200,
            };
          }

          if (url.includes("/xrpc/com.atproto.server.getServiceAuth")) {
            return {
              body: JSON.stringify({ token: "svc_jwt_entryway_999" }),
              status: 200,
            };
          }

          if (url.includes("/xrpc/app.bsky.video.uploadVideo")) {
            return {
              body: JSON.stringify({
                error: "already_exists",
                jobId: "job_existing_409",
                message: "Video already processed",
              }),
              status: 409,
            };
          }

          if (url.includes("/xrpc/app.bsky.video.getJobStatus")) {
            return {
              body: JSON.stringify({
                jobStatus: {
                  blob: {
                    $type: "blob",
                    mimeType: "video/mp4",
                    ref: { $link: "bafkreiexisting409" },
                    size: 20,
                  },
                  did: "did:plc:entrywayuser123",
                  jobId: "job_existing_409",
                  state: "JOB_STATE_FAILED",
                },
              }),
              status: 200,
            };
          }

          if (url.includes("/xrpc/com.atproto.repo.createRecord")) {
            capturedRecordBody = body;
            return {
              body: JSON.stringify({
                cid: "bafyreused409",
                uri: "at://did:plc:entrywayuser123/app.bsky.feed.post/vid409",
              }),
              status: 200,
            };
          }

          return { body: "{}", status: 404 };
        });

        const adapter = makeBlueskyAdapter({
          apiClient: publicHttp.client,
          mediaClient: publicHttp.client,
          uploadClient: publicHttp.client,
        });

        const publishFiber = yield* Effect.forkChild(
          adapter.publish({
            credentials: {
              accessToken: Redacted.make("entryway_jwt_abc"),
              externalAccountId: "did:plc:entrywayuser123",
              handle: "default.bsky.social",
              serviceUrl: "https://bsky.social",
            },
            media: [
              {
                byteSize: 20,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/media/reused.mp4",
              },
            ],
            targetOptions: { platform: "bluesky" },
            text: "Reused launch clip",
          }),
        );
        yield* TestClock.adjust(Duration.seconds(10));
        const outcome = yield* Fiber.join(publishFiber);

        expect(outcome.externalPostId).toBe(
          "at://did:plc:entrywayuser123/app.bsky.feed.post/vid409",
        );
        const serviceAuthReq = requests.find((request) =>
          request.url.includes("/xrpc/com.atproto.server.getServiceAuth"),
        );
        const serviceAuthUrl = new URL(serviceAuthReq?.url ?? "https://missing.invalid");
        expect(serviceAuthUrl.searchParams.get("aud")).toBe(
          "did:web:porcini.us-east.host.bsky.network",
        );
        expect(
          requests.some((request) =>
            request.url.includes("/xrpc/app.bsky.video.getJobStatus?jobId=job_existing_409"),
          ),
        ).toBe(true);
        expect(capturedRecordBody).toContain("bafkreiexisting409");
      }),
  );

  it.effect(
    "LinkedIn verifyLive succeeds safely for urn:li:person: and profile resolution accepts CONTENT_ADMINISTRATOR",
    () =>
      Effect.gen(function* () {
        let getPostCalled = false;
        const publicHttp = makeRecordingPublicHttp((url) => {
          if (url.includes("/rest/posts/")) {
            getPostCalled = true;
            return { body: '{"message":"Forbidden"}', status: 403 };
          }
          if (url.includes("organizationAcls")) {
            return {
              body: JSON.stringify({
                elements: [
                  {
                    organization: "urn:li:organization:999",
                    role: "CONTENT_ADMINISTRATOR",
                    state: "APPROVED",
                  },
                ],
              }),
              status: 200,
            };
          }
          if (url.includes("/rest/organizations/999")) {
            return {
              body: JSON.stringify({
                localizedName: "Northstar Corp",
                vanityName: "northstar-corp",
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const adapter = makeLinkedInAdapter(publicHttp.client, { apiVersion: "202604" });
        const verified = yield* adapter.verifyLive(
          {
            accessToken: Redacted.make("li_token"),
            externalAccountId: "urn:li:person:123",
            handle: "northstar",
          },
          "urn:li:share:999",
        );
        expect(verified.verified).toBe(true);
        expect(getPostCalled).toBe(false);

        const [profile] = yield* resolveSocialProfiles(
          publicHttp,
          "linkedin",
          "li_org_token",
          {},
          "linkedinPage",
          { linkedinApiVersion: "202604" },
        );
        expect(profile.externalAccountId).toBe("urn:li:organization:999");
        expect(profile.displayName).toBe("Northstar Corp");
      }),
  );

  it.effect("Meta Ads fetchCampaignSnapshots passes explicit fields query parameter", () =>
    Effect.gen(function* () {
      let insightsUrl = "";
      const publicHttp = makeRecordingPublicHttp((url) => {
        if (url.includes("/campaigns")) {
          return {
            body: JSON.stringify({
              data: [{ daily_budget: "5000", id: "cmp_1", name: "Launch", status: "ACTIVE" }],
            }),
            status: 200,
          };
        }
        if (url.includes("/insights")) {
          insightsUrl = url;
          return {
            body: JSON.stringify({
              data: [{ campaign_id: "cmp_1", clicks: "12", impressions: "500", spend: "10.00" }],
            }),
            status: 200,
          };
        }
        return { body: "{}", status: 200 };
      });

      const adapter = makeMetaAdsAdapter(publicHttp.client);
      const snapshots = yield* adapter.fetchCampaignSnapshots({
        attributionWindow: "1d_view_7d_click",
        conversionAction: "purchase",
        credentials: {
          accessToken: Redacted.make("meta_ads_token"),
          currency: "USD",
          externalAccountId: "act_123456",
        },
      });
      expect(snapshots).toHaveLength(1);
      expect(insightsUrl).toContain("fields=");
      expect(insightsUrl).toContain("campaign_id");
    }),
  );

  it("validateTikTokDisclosures requires explicit privacyLevel on Direct Post and allows draftInbox without it", () => {
    const missingPrivacy = validateTikTokDisclosures({
      deliveryMode: "directPost",
      platform: "tiktok",
    });
    expect(missingPrivacy.some((issue) => issue.code === "tiktok_privacy_level_required")).toBe(
      true,
    );

    const draftInbox = validateTikTokDisclosures({
      deliveryMode: "draftInbox",
      platform: "tiktok",
    });
    expect(draftInbox).toHaveLength(0);
  });

  it.effect(
    "X cross-account dedupe records existingTargetId so same-account posts are allowed while distinct accounts are blocked",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const fp = yield* computeXCrossAccountFingerprint({
          text: "Product launch announcement",
          workspaceId: "ws_x_dedupe",
        });

        const first = yield* store.checkAndRecordFingerprint({
          fingerprint: fp,
          postId: "post_1",
          targetId: "soc_x_acct_1",
          ttlMs: 60_000,
          workspaceId: "ws_x_dedupe",
        });
        expect(first.duplicate).toBe(false);
        expect(first.existingTargetId).toBeNull();

        // Same X account with a different image shares xFp, but existingTargetId matches -> allowed
        const sameAccount = yield* store.checkAndRecordFingerprint({
          fingerprint: fp,
          postId: "post_2",
          targetId: "soc_x_acct_1",
          ttlMs: 60_000,
          workspaceId: "ws_x_dedupe",
        });
        expect(sameAccount.duplicate).toBe(true);
        expect(sameAccount.existingTargetId).toBe("soc_x_acct_1");

        // Different X account in the same workspace -> existingTargetId !== "soc_x_acct_2" -> blocked
        const otherAccount = yield* store.checkAndRecordFingerprint({
          fingerprint: fp,
          postId: "post_3",
          targetId: "soc_x_acct_2",
          ttlMs: 60_000,
          workspaceId: "ws_x_dedupe",
        });
        expect(otherAccount.duplicate).toBe(true);
        expect(otherAccount.existingTargetId).toBe("soc_x_acct_1");
        expect(otherAccount.existingTargetId).not.toBe("soc_x_acct_2");

        // Empty/whitespace threadParts must omit the `tp` key; non-empty threadParts must change hash
        const expectedNoThread = yield* sha256Hex(
          JSON.stringify({
            kind: "x_cross_account",
            t: "Product launch announcement",
            w: "ws_x_dedupe",
          }),
        );
        expect(fp).toBe(expectedNoThread);
        const fpEmptyThread = yield* computeXCrossAccountFingerprint({
          text: "Product launch announcement",
          threadParts: ["   "],
          workspaceId: "ws_x_dedupe",
        });
        expect(fpEmptyThread).toBe(expectedNoThread);
        const fpWithThread = yield* computeXCrossAccountFingerprint({
          text: "Product launch announcement",
          threadParts: ["Second tweet in thread"],
          workspaceId: "ws_x_dedupe",
        });
        expect(fpWithThread).not.toBe(expectedNoThread);
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect(
    "DomainSync revokes upstream OAuth tokens on DisconnectSocialAccount and DisconnectAdAccount",
    () => {
      const calls: Array<{
        readonly auth: string | undefined;
        readonly body: string;
        readonly url: string;
      }> = [];
      const publicHttp = makeRecordingPublicHttp((url, _method, body, headers) => {
        calls.push({ auth: headers["authorization"], body, url });
        return { body: '{"code":0,"message":"OK"}', status: 200 };
      });
      const publicHttpLayer = Layer.mergeAll(
        Layer.succeed(PublicHttp, publicHttp),
        Layer.succeed(HttpClient.HttpClient, publicHttp.client),
      );
      const configLayer = ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        tiktokAdsAppId: Option.some("tt_ads_app_1"),
        tiktokAdsAppSecret: Option.some(Redacted.make("tt_ads_secret_1")),
        tiktokClientKey: Option.some("tt_org_key_1"),
        tiktokClientSecret: Option.some(Redacted.make("tt_org_secret_1")),
        xClientId: Option.some("x_peal_client_id"),
        xClientSecret: Option.some(Redacted.make("x_peal_client_secret")),
      });
      const base = Layer.mergeAll(
        configLayer,
        OperationalStoreMemory,
        PlatformStoreMemory,
        MailerMemory,
        PostHogServiceMemory,
        MediaStorageMemory,
        publicHttpLayer,
        Logger.layer([]),
      );
      const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(base));
      const vaultLayer = TokenVaultLive.pipe(Layer.provide(base));
      const authServiceLayer = AuthServiceLive.pipe(
        Layer.provide(Layer.mergeAll(base, betterAuthLayer)),
      );
      const sessionLayer = SessionLive.pipe(Layer.provide(authServiceLayer));
      const reconnectAlertsLayer = ReconnectAlertsLive.pipe(Layer.provide(base));
      const erasureLayer = ErasureCascadeLive.pipe(Layer.provide(base));
      const infra = Layer.mergeAll(
        base,
        betterAuthLayer,
        vaultLayer,
        authServiceLayer,
        sessionLayer,
        reconnectAlertsLayer,
        erasureLayer,
      );
      const runtime = makePealRuntimeInMemory();
      const payments = makePaymentProviderMemory();
      const executor = makeAdExecutorMemory();
      const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(infra));
      const deps = Layer.mergeAll(infra, payments.layer, executor.layer, dispatcherLayer);
      const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

      return Effect.gen(function* () {
        const vault = yield* TokenVault;
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const workspaceId = WorkspaceId.make("ws_sync_revoke_1");

        /** Commits the disconnection of an account whose credential, if any, is in the vault. */
        const disconnectSocialAccount = Effect.fn(function* (id: string, platform: SocialPlatform) {
          const socialAccountId = SocialAccountId.make(id);
          const headers = yield* auth.internalSystemHeaders("test");
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: id,
              externalAccountId: `ext_${id}`,
              handle: `@${id}`,
              loginKind: null,
              platform,
              socialAccountId,
              tokenExpiresAt: null,
              vaultRef: `vault_${id}`,
              workspaceId,
            }),
            { headers },
          );
          yield* peal.DisconnectSocialAccount(
            new DisconnectSocialAccount({ socialAccountId, workspaceId }),
            { headers },
          );
          const maybeCredential = yield* vault
            .getSocialCredential(id, { workspaceId })
            .pipe(Effect.option);
          expect(Option.isNone(maybeCredential)).toBe(true);
        });
        const disconnectAdAccount = Effect.fn(function* (id: string, network: AdNetwork) {
          const adAccountId = AdAccountId.make(id);
          const headers = yield* auth.internalSystemHeaders("test");
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId,
              defaultAttributionWindow: "7d_click",
              displayName: id,
              externalAccountId: `ext_${id}`,
              network,
              vaultRef: `vault_${id}`,
              workspaceId,
            }),
            { headers },
          );
          yield* peal.DisconnectAdAccount(new DisconnectAdAccount({ adAccountId, workspaceId }), {
            headers,
          });
          const maybeCredential = yield* vault
            .getAdCredential(id, { workspaceId })
            .pipe(Effect.option);
          expect(Option.isNone(maybeCredential)).toBe(true);
        });

        yield* vault.storeByoXAppCredentials({
          clientId: "byo_x_client_id",
          clientSecret: Redacted.make("byo_x_client_secret"),
          workspaceId,
        });

        // 1. DisconnectSocialAccount: YouTube -> Google revoke (prefers refreshToken)
        yield* vault.storeSocialCredential({
          accountRefId: "soc_yt_1",
          credentials: {
            accessToken: Redacted.make("yt_access_1"),
            externalAccountId: "UC_1",
            handle: "@yt_one",
          },
          expiresAtMs: null,
          platform: "youtube",
          refreshToken: Redacted.make("yt_refresh_1"),
          scopes: "https://www.googleapis.com/auth/youtube.upload",
          workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* disconnectSocialAccount("soc_yt_1", "youtube");
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe("https://oauth2.googleapis.com/revoke");
        expect(calls[0]?.body).toContain("token=yt_refresh_1");

        // 2. DisconnectSocialAccount: TikTok organic -> TikTok /v2/oauth/revoke/
        yield* vault.storeSocialCredential({
          accountRefId: "soc_tt_1",
          credentials: {
            accessToken: Redacted.make("tt_org_tok_1"),
            externalAccountId: "tt_open_1",
            handle: "@tt_one",
          },
          expiresAtMs: null,
          platform: "tiktok",
          refreshToken: null,
          scopes: "video.publish",
          workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* disconnectSocialAccount("soc_tt_1", "tiktok");
        expect(calls).toHaveLength(2);
        expect(calls[1]?.url).toBe("https://open.tiktokapis.com/v2/oauth/revoke/");
        expect(calls[1]?.body).toContain("token=tt_org_tok_1");

        // 3. DisconnectSocialAccount: X with BYO X App -> revokes via BYO X Basic auth
        yield* vault.storeSocialCredential({
          accountRefId: "soc_x_1",
          credentials: {
            accessToken: Redacted.make("x_access_1"),
            externalAccountId: "x_user_1",
            handle: "@x_one",
          },
          expiresAtMs: null,
          platform: "x",
          refreshToken: Redacted.make("x_refresh_1"),
          scopes: "tweet.write",
          workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* disconnectSocialAccount("soc_x_1", "x");
        expect(calls).toHaveLength(3);
        expect(calls[2]?.url).toBe("https://api.x.com/2/oauth2/revoke");
        expect(calls[2]?.auth).toBe(
          `Basic ${Buffer.from("byo_x_client_id:byo_x_client_secret", "utf8").toString("base64")}`,
        );
        expect(calls[2]?.body).toContain("token=x_refresh_1");

        // X only accepts a revocation from the app that issued the token.
        const basicAuth = (credentials: string) =>
          `Basic ${Buffer.from(credentials, "utf8").toString("base64")}`;
        for (const [oauthClientId, authorization] of [
          ["x_peal_client_id", basicAuth("x_peal_client_id:x_peal_client_secret")],
          ["byo_x_client_id", basicAuth("byo_x_client_id:byo_x_client_secret")],
          ["x_app_no_longer_saved", null],
        ] as const) {
          const accountRefId = `soc_of_${oauthClientId}`;
          yield* vault.storeSocialCredential({
            accountRefId,
            credentials: {
              accessToken: Redacted.make("x_access"),
              externalAccountId: `user_${oauthClientId}`,
              handle: "@x_issued",
            },
            expiresAtMs: null,
            oauthClientId,
            platform: "x",
            refreshToken: Redacted.make("x_refresh"),
            scopes: "tweet.write",
            workspaceId,
            xAnalyticsOptIn: false,
          });
          const before = calls.length;
          yield* disconnectSocialAccount(accountRefId, "x");
          const sent = calls.splice(before).map((call) => call.auth);
          expect(sent).toEqual(authorization === null ? [] : [authorization]);
        }

        // 4. DisconnectSocialAccount: LinkedIn & missing vault credential -> 0 upstream revoke calls
        yield* vault.storeSocialCredential({
          accountRefId: "soc_li_1",
          credentials: {
            accessToken: Redacted.make("li_access_1"),
            externalAccountId: "urn:li:person:1",
            handle: "li-one",
          },
          expiresAtMs: null,
          platform: "linkedin",
          refreshToken: null,
          scopes: "w_member_social",
          workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* disconnectSocialAccount("soc_li_1", "linkedin");
        yield* disconnectSocialAccount("soc_missing_1", "youtube");
        expect(calls).toHaveLength(3);

        // 5. DisconnectAdAccount: Google Ads with refreshToken -> revokes refreshToken
        yield* vault.storeAdCredential({
          accountRefId: "ad_g_1",
          credentials: {
            accessToken: Redacted.make("gads_access_1"),
            currency: "USD",
            externalAccountId: "123-456-7890",
          },
          expiresAtMs: null,
          network: "google",
          refreshToken: Redacted.make("gads_refresh_1"),
          workspaceId,
        });
        yield* disconnectAdAccount("ad_g_1", "google");
        expect(calls).toHaveLength(4);
        expect(calls[3]?.url).toBe("https://oauth2.googleapis.com/revoke");
        expect(calls[3]?.body).toContain("token=gads_refresh_1");

        // 6. DisconnectAdAccount: Google Ads without refreshToken -> falls back to accessToken
        yield* vault.storeAdCredential({
          accountRefId: "ad_g_2",
          credentials: {
            accessToken: Redacted.make("gads_access_only_2"),
            currency: "USD",
            externalAccountId: "222-333-4444",
          },
          expiresAtMs: null,
          network: "google",
          refreshToken: null,
          workspaceId,
        });
        yield* disconnectAdAccount("ad_g_2", "google");
        expect(calls).toHaveLength(5);
        expect(calls[4]?.url).toBe("https://oauth2.googleapis.com/revoke");
        expect(calls[4]?.body).toContain("token=gads_access_only_2");

        // 7. DisconnectAdAccount: TikTok Ads -> revokes TikTok Ads token when unused
        yield* vault.storeAdCredential({
          accountRefId: "ad_tt_1",
          credentials: {
            accessToken: Redacted.make("tt_ads_tok_1"),
            currency: "USD",
            externalAccountId: "adv_1001",
          },
          expiresAtMs: null,
          network: "tiktok",
          refreshToken: null,
          workspaceId,
        });
        yield* disconnectAdAccount("ad_tt_1", "tiktok");
        expect(calls).toHaveLength(6);
        expect(calls[5]?.url).toContain("business-api.tiktok.com");
        expect(calls[5]?.body).toContain("tt_ads_tok_1");

        // 8. DisconnectAdAccount: Meta Ads & missing credential -> 0 upstream revoke calls
        yield* vault.storeAdCredential({
          accountRefId: "ad_meta_1",
          credentials: {
            accessToken: Redacted.make("meta_ads_tok_1"),
            currency: "USD",
            externalAccountId: "act_1001",
          },
          expiresAtMs: null,
          network: "meta",
          refreshToken: null,
          workspaceId,
        });
        yield* disconnectAdAccount("ad_meta_1", "meta");
        yield* disconnectAdAccount("ad_missing_1", "google");
        expect(calls).toHaveLength(6);
      }).pipe(Effect.provide(fullLayer));
    },
  );

  it.live(
    "PostDispatchWorker blocks cross-account X duplicates, allows same-account/different-thread/empty-text/non-X posts, and fails closed on dedupe store errors",
    () => {
      let failCrossAccountFp: string | null = null;
      let publishCounter = 0;

      const makeStubAdapter = (
        platform: SocialPlatformAdapter["platform"],
      ): SocialPlatformAdapter => ({
        fetchNativePosts: () => Effect.succeed([]),
        platform,
        publish: () =>
          Effect.sync(() => {
            publishCounter += 1;
            const id = `ext_${platform}_${String(publishCounter)}`;
            return {
              externalPostId: id,
              liveVerified: true,
              mode: "direct",
              permalink: `https://${platform}.example/p/${String(publishCounter)}`,
              platform,
              threadIds: [id],
              warnings: [],
            };
          }),
        verifyLive: (_credentials, externalPostId) =>
          Effect.succeed({
            externalPostId,
            platform,
            publiclyVisible: true,
            verified: true,
          }),
      });

      const publicHttp = makeRecordingPublicHttp(() => ({ body: "{}", status: 200 }));
      const publicHttpLayer = Layer.mergeAll(
        Layer.succeed(PublicHttp, publicHttp),
        Layer.succeed(HttpClient.HttpClient, publicHttp.client),
      );
      const configLayer = ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        billingEnabled: false,
      });
      const storeLayer = Layer.effect(
        OperationalStore,
        Effect.map(OperationalStore, (baseStore): OperationalStoreShape => ({
          ...baseStore,
          checkAndRecordFingerprint: (input) => {
            if (failCrossAccountFp !== null && input.fingerprint === failCrossAccountFp) {
              return Effect.fail(
                new OperationalStoreError({ reason: "dedupe store transiently unavailable" }),
              );
            }
            return baseStore.checkAndRecordFingerprint(input);
          },
        })),
      ).pipe(Layer.provide(OperationalStoreMemory));

      const base = Layer.mergeAll(
        configLayer,
        storeLayer,
        PlatformStoreMemory,
        MailerMemory,
        PostHogServiceMemory,
        MediaStorageMemory,
        publicHttpLayer,
        Logger.layer([]),
      );
      const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(base));
      const vaultLayer = TokenVaultLive.pipe(Layer.provide(base));
      const authServiceLayer = AuthServiceLive.pipe(
        Layer.provide(Layer.mergeAll(base, betterAuthLayer)),
      );
      const sessionLayer = SessionLive.pipe(Layer.provide(authServiceLayer));
      const reconnectAlertsLayer = ReconnectAlertsLive.pipe(Layer.provide(base));
      const erasureLayer = ErasureCascadeLive.pipe(Layer.provide(base));
      const infra = Layer.mergeAll(
        base,
        betterAuthLayer,
        vaultLayer,
        authServiceLayer,
        sessionLayer,
        reconnectAlertsLayer,
        erasureLayer,
      );
      const runtime = makePealRuntimeInMemory();
      const payments = makePaymentProviderMemory();
      const executor = makeAdExecutorMemory();
      const baseAdapters = SocialAdapterRegistryLive.pipe(Layer.provide(publicHttpLayer));
      const stubX = makeStubAdapter("x");
      const stubBluesky = makeStubAdapter("bluesky");
      const adaptersLayer = Layer.effect(
        SocialAdapterRegistry,
        Effect.map(SocialAdapterRegistry, (real) =>
          SocialAdapterRegistry.of({
            all: real.all.map((adapter) => {
              if (adapter.platform === "x") {
                return stubX;
              }
              if (adapter.platform === "bluesky") {
                return stubBluesky;
              }
              return adapter;
            }),
            get: (platform) => {
              if (platform === "x") {
                return stubX;
              }
              if (platform === "bluesky") {
                return stubBluesky;
              }
              return real.get(platform);
            },
          }),
        ),
      ).pipe(Layer.provide(baseAdapters));
      const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(infra));
      const deps = Layer.mergeAll(
        infra,
        adaptersLayer,
        payments.layer,
        executor.layer,
        dispatcherLayer,
      );
      const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const vault = yield* TokenVault;

        const wsId = WorkspaceId.make("ws_x_worker_dedupe");
        const ownerId = UserId.make("usr_x_worker_owner");
        const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person_x_dedupe" });
        const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner_x_dedupe" });

        yield* store.upsertMembership({
          email: "owner@xdedupe.example",
          mfaEnabled: true,
          name: "Owner",
          role: "owner",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* auth.registerSession({
          secondFactor: true,
          token: "tok_person_x_dedupe",
          userId: ownerId,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "tok_owner_x_dedupe",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "X Dedupe Workspace",
            ownerId,
            slug: "x-dedupe-ws",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: personHeaders },
        );

        const connectAccount = (input: {
          readonly externalAccountId: string;
          readonly handle: string;
          readonly platform: "bluesky" | "x";
          readonly socialAccountId: string;
        }) =>
          Effect.gen(function* () {
            const socId = SocialAccountId.make(input.socialAccountId);
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: input.handle,
                externalAccountId: input.externalAccountId,
                handle: input.handle,
                loginKind: null,
                platform: input.platform,
                socialAccountId: socId,
                tokenExpiresAt: null,
                vaultRef: `vault:${wsId}:${input.socialAccountId}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: input.socialAccountId,
              credentials: {
                accessToken: Redacted.make(`tok_${input.socialAccountId}`),
                externalAccountId: input.externalAccountId,
                handle: input.handle,
                ...(input.platform === "bluesky" ? { serviceUrl: "https://bsky.social" } : {}),
              },
              expiresAtMs: null,
              platform: input.platform,
              refreshToken: null,
              scopes: "tweet.write",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });

            return socId;
          });

        const xAcc1 = yield* connectAccount({
          externalAccountId: "x_ext_1",
          handle: "@northstar_one",
          platform: "x",
          socialAccountId: "soc_x_1",
        });
        const xAcc2 = yield* connectAccount({
          externalAccountId: "x_ext_2",
          handle: "@northstar_two",
          platform: "x",
          socialAccountId: "soc_x_2",
        });
        const bskyAcc1 = yield* connectAccount({
          externalAccountId: "did:plc:bsky1",
          handle: "one.bsky.social",
          platform: "bluesky",
          socialAccountId: "soc_bsky_1",
        });
        const bskyAcc2 = yield* connectAccount({
          externalAccountId: "did:plc:bsky2",
          handle: "two.bsky.social",
          platform: "bluesky",
          socialAccountId: "soc_bsky_2",
        });

        const seedMedia = (id: string) =>
          Effect.gen(function* () {
            const mediaId = MediaAssetId.make(id);
            const storageKey = `workspaces/${wsId}/media/${id}/${id}.png`;
            yield* peal.ReserveMediaUpload(
              new ReserveMediaUpload({
                byteSize: 1024,
                contentType: "image/png",
                fileName: `${id}.png`,
                mediaId,
                storageKey,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* peal.MarkMediaReady(
              new MarkMediaReady({
                byteSize: 1024,
                durationMs: null,
                height: 600,
                mediaId,
                sha256: `sha_${id}`,
                width: 800,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
          });
        yield* seedMedia("med_x_img_1");
        yield* seedMedia("med_x_img_2");

        const schedulePost = (input: {
          readonly parts: readonly {
            readonly mediaIds: readonly string[];
            readonly text: string;
          }[];
          readonly platform: "bluesky" | "x";
          readonly postId: string;
          readonly socialAccountId: SocialAccountId;
          readonly targetId: string;
        }) =>
          Effect.gen(function* () {
            const postId = PostId.make(input.postId);
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: `idem_${input.postId}`,
                parts: input.parts.map((part) => ({
                  mediaIds: part.mediaIds.map((mediaId) => MediaAssetId.make(mediaId)),
                  text: part.text,
                })),
                postId,
                targets: [
                  {
                    platform: input.platform,
                    socialAccountId: input.socialAccountId,
                    targetId: PostTargetId.make(input.targetId),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            const nowMs = yield* Clock.currentTimeMillis;
            yield* peal.SchedulePost(
              new SchedulePost({
                postId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            const jobId = publishJobId(wsId, input.postId).id;
            yield* runtime.control.drain;
            let job = yield* store.getJob(jobId);
            for (let attempt = 0; attempt < 50 && job === null; attempt += 1) {
              yield* Effect.sleep(Duration.millis(5));
              yield* runtime.control.drain;
              job = yield* store.getJob(jobId);
            }
            expect(job).not.toBeNull();

            return { jobId, postId };
          });

        // 1. First X post with thread reply on xAcc1 -> publishes
        yield* schedulePost({
          parts: [
            { mediaIds: ["med_x_img_1"], text: "Release notes live today" },
            { mediaIds: [], text: "Thread reply A" },
          ],
          platform: "x",
          postId: "post_x_1",
          socialAccountId: xAcc1,
          targetId: "tgt_x_1",
        });
        const run1 = yield* runPostDispatchOnce(10);
        expect(run1.publishedTargets).toBe(1);
        expect(run1.failedTargets).toBe(0);

        // 2. Identical text + thread reply on DIFFERENT X account xAcc2 -> BLOCKED
        const dupPost = yield* schedulePost({
          parts: [
            { mediaIds: ["med_x_img_2"], text: "Release notes live today" },
            { mediaIds: [], text: "Thread reply A" },
          ],
          platform: "x",
          postId: "post_x_2",
          socialAccountId: xAcc2,
          targetId: "tgt_x_2",
        });
        const run2 = yield* runPostDispatchOnce(10);
        expect(run2.publishedTargets).toBe(0);
        expect(run2.failedTargets).toBe(1);
        yield* runtime.control.drain;
        const viewAfterDup = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(viewAfterDup?.posts[dupPost.postId]?.status).toBe("failed");

        // 3. Same text + thread reply on SAME X account xAcc1 with different image -> ALLOWED
        yield* schedulePost({
          parts: [
            { mediaIds: ["med_x_img_2"], text: "Release notes live today" },
            { mediaIds: [], text: "Thread reply A" },
          ],
          platform: "x",
          postId: "post_x_3",
          socialAccountId: xAcc1,
          targetId: "tgt_x_3",
        });
        const run3 = yield* runPostDispatchOnce(10);
        expect(run3.publishedTargets).toBe(1);
        expect(run3.failedTargets).toBe(0);

        // 4. Same lead text + DIFFERENT thread reply on xAcc2 -> ALLOWED (proves threadParts included)
        yield* schedulePost({
          parts: [
            { mediaIds: [], text: "Release notes live today" },
            { mediaIds: [], text: "Thread reply B" },
          ],
          platform: "x",
          postId: "post_x_4",
          socialAccountId: xAcc2,
          targetId: "tgt_x_4",
        });
        const run4 = yield* runPostDispatchOnce(10);
        expect(run4.publishedTargets).toBe(1);
        expect(run4.failedTargets).toBe(0);

        // 5. Whitespace-only text + image on BOTH xAcc1 and xAcc2 -> BOTH ALLOWED (media-only)
        yield* schedulePost({
          parts: [{ mediaIds: ["med_x_img_1"], text: "   " }],
          platform: "x",
          postId: "post_x_5a",
          socialAccountId: xAcc1,
          targetId: "tgt_x_5a",
        });
        const run5a = yield* runPostDispatchOnce(10);
        expect(run5a.publishedTargets).toBe(1);
        yield* schedulePost({
          parts: [{ mediaIds: ["med_x_img_1"], text: "   " }],
          platform: "x",
          postId: "post_x_5b",
          socialAccountId: xAcc2,
          targetId: "tgt_x_5b",
        });
        const run5b = yield* runPostDispatchOnce(10);
        expect(run5b.publishedTargets).toBe(1);
        expect(run5b.failedTargets).toBe(0);

        // 6. Identical text on two non-X (Bluesky) accounts -> BOTH ALLOWED
        yield* schedulePost({
          parts: [{ mediaIds: [], text: "Cross-account bluesky announcement" }],
          platform: "bluesky",
          postId: "post_bsky_1",
          socialAccountId: bskyAcc1,
          targetId: "tgt_bsky_1",
        });
        const run6a = yield* runPostDispatchOnce(10);
        expect(run6a.publishedTargets).toBe(1);
        yield* schedulePost({
          parts: [{ mediaIds: [], text: "Cross-account bluesky announcement" }],
          platform: "bluesky",
          postId: "post_bsky_2",
          socialAccountId: bskyAcc2,
          targetId: "tgt_bsky_2",
        });
        const run6b = yield* runPostDispatchOnce(10);
        expect(run6b.publishedTargets).toBe(1);
        expect(run6b.failedTargets).toBe(0);

        // 7. Store failure on cross-account fingerprint -> retries on attempts 1 & 2, fails permanently on final attempt 3
        const errText = "Failing cross-account dedupe store check";
        failCrossAccountFp = yield* computeXCrossAccountFingerprint({
          text: errText,
          workspaceId: wsId,
        });
        const errPost = yield* schedulePost({
          parts: [{ mediaIds: [], text: errText }],
          platform: "x",
          postId: "post_x_err_1",
          socialAccountId: xAcc1,
          targetId: "tgt_x_err_1",
        });

        // Attempt 1 (1 < 3) -> transient retry
        const attempt1 = yield* runPostDispatchOnce(10);
        expect(attempt1.retriedJobs).toBe(1);
        expect(attempt1.failedTargets).toBe(0);
        expect(attempt1.publishedTargets).toBe(0);

        // Re-arm and run attempt 2 (2 < 3) -> transient retry
        const now2 = yield* Clock.currentTimeMillis;
        yield* store.failJob({
          workspaceId: wsId,
          jobId: errPost.jobId,
          reason: "re-arm attempt 2",
          retryAtMs: now2 - 1_000,
        });
        const attempt2 = yield* runPostDispatchOnce(10);
        expect(attempt2.retriedJobs).toBe(1);
        expect(attempt2.failedTargets).toBe(0);

        // Re-arm and run final attempt 3 (3 === 3) -> fails target permanently
        const now3 = yield* Clock.currentTimeMillis;
        yield* store.failJob({
          workspaceId: wsId,
          jobId: errPost.jobId,
          reason: "re-arm attempt 3",
          retryAtMs: now3 - 1_000,
        });
        const attempt3 = yield* runPostDispatchOnce(10);
        expect(attempt3.retriedJobs).toBe(0);
        expect(attempt3.failedTargets).toBe(1);
        expect(attempt3.publishedTargets).toBe(0);
        yield* runtime.control.drain;
        const viewAfterErr = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
        expect(viewAfterErr?.posts[errPost.postId]?.status).toBe("failed");
      }).pipe(Effect.provide(fullLayer));
    },
  );

  it.effect("leaves X Ads off until X_ADS_ENABLED turns it on", () =>
    Effect.gen(function* () {
      const defaults = yield* ServerConfigSchema.parse(ConfigProvider.fromUnknown({}));
      expect(defaults.xAdsEnabled).toBe(false);

      const turnedOn = yield* ServerConfigSchema.parse(
        ConfigProvider.fromUnknown({ X_ADS_ENABLED: "true" }),
      );
      expect(turnedOn.xAdsEnabled).toBe(true);
    }),
  );

  it("requires consumer credentials for X Ads in capabilities", () => {
    // Turned on, keys unset -> disabled
    expect(
      buildCapabilitiesFromConfig(makeTestServerConfig({ xAdsEnabled: true })).ads.x.flagState,
    ).toBe("disabled");
    // Keys configured -> byo_only
    const configuredCfg = makeTestServerConfig({
      xAdsConsumerKey: Option.some("x_ads_consumer_key"),
      xAdsConsumerSecret: Option.some(Redacted.make("x_ads_consumer_secret")),
      xAdsEnabled: true,
    });
    expect(buildCapabilitiesFromConfig(configuredCfg).ads.x.flagState).toBe("byo_only");
  });

  it("normalizes /api/billing/:workspaceId/{checkout,portal,withdraw} routes for metrics without widening unknown paths", () => {
    expect(normalizeHttpRoute("/api/billing/ws_1/checkout")).toBe(
      "/api/billing/:workspaceId/checkout",
    );
    expect(normalizeHttpRoute("/api/billing/ws_1/portal")).toBe("/api/billing/:workspaceId/portal");
    expect(normalizeHttpRoute("/api/billing/ws_1/withdraw")).toBe(
      "/api/billing/:workspaceId/withdraw",
    );
    expect(normalizeHttpRoute("/api/billing/ws_1/other")).toBe("/api/billing/*");
    expect(normalizeHttpRoute("/api/billing/ws_1/checkout/extra")).toBe("/api/billing/*");
  });

  it("computes French Consumer Code Art. L221-19 withdrawal deadline in Europe/Paris across day-14 evening, weekends, holidays, and DST", () => {
    // 1. Weekday subscription (Mon 2026-06-01 10:00 CEST = 08:00Z):
    //    Day 14 is Mon 2026-06-15 -> deadline is 2026-06-15 23:59:59.999 CEST (= 21:59:59.999Z)
    const monSubMs = Date.UTC(2026, 5, 1, 8, 0, 0);
    const monDeadline = computeFrenchWithdrawalDeadlineMs(monSubMs);
    expect(monDeadline).toBe(Date.UTC(2026, 5, 15, 21, 59, 59, 999));
    // 1 hour past 336h (09:00Z on day 14) is STILL within statutory window!
    expect(monSubMs + 337 * 3_600_000 <= monDeadline).toBe(true);

    // 2. Sunday subscription (Sun 2026-06-07 12:00 CEST):
    //    Day 14 is Sun 2026-06-21 -> extended to Mon 2026-06-22 23:59:59.999 CEST (= 21:59:59.999Z)
    const sunSubMs = Date.UTC(2026, 5, 7, 10, 0, 0);
    expect(computeFrenchWithdrawalDeadlineMs(sunSubMs)).toBe(
      Date.UTC(2026, 5, 22, 21, 59, 59, 999),
    );

    // 3. Bastille Day holiday (Tue 2026-06-30 12:00 CEST):
    //    Day 14 is Tue 2026-07-14 (French public holiday) -> extended to Wed 2026-07-15 23:59:59.999 CEST
    const holidaySubMs = Date.UTC(2026, 5, 30, 10, 0, 0);
    expect(computeFrenchWithdrawalDeadlineMs(holidaySubMs)).toBe(
      Date.UTC(2026, 6, 15, 21, 59, 59, 999),
    );

    // 4. Spring-forward DST transition (Wed 2026-03-18 12:00 CET = 11:00Z; DST starts Sun 2026-03-29):
    //    Day 14 is Wed 2026-04-01 (in CEST, UTC+2) -> 2026-04-01 23:59:59.999 CEST (= 21:59:59.999Z)
    const dstSubMs = Date.UTC(2026, 2, 18, 11, 0, 0);
    expect(computeFrenchWithdrawalDeadlineMs(dstSubMs)).toBe(Date.UTC(2026, 3, 1, 21, 59, 59, 999));
  });

  it.effect(
    "queryTikTokCreatorInfo maps spam_risk_too_many_posts and reached_active_user_cap into canPost: false with reason",
    () =>
      Effect.gen(function* () {
        const makeLimitHttp = (code: string) =>
          makeRecordingPublicHttp(() => ({
            body: JSON.stringify({
              data: {},
              error: { code, message: `Creator limit: ${code}` },
            }),
            status: 400,
          }));

        const tooMany = yield* queryTikTokCreatorInfo(
          makeLimitHttp("spam_risk_too_many_posts").client,
          Redacted.make("tt_tok"),
        );
        expect(tooMany.canPost).toBe(false);
        expect(tooMany.privacyLevelOptions).toEqual([]);
        expect(tooMany.cannotPostReason).toContain("daily posting limit");

        const userCap = yield* queryTikTokCreatorInfo(
          makeLimitHttp("reached_active_user_cap").client,
          Redacted.make("tt_tok"),
        );
        expect(userCap.canPost).toBe(false);
        expect(userCap.cannotPostReason).toContain("active user posting limit");
      }),
  );

  it.effect(
    "X Ads 3-legged OAuth 1.0a start, token exchange, and GET /12/accounts profile discovery work end-to-end",
    () =>
      Effect.gen(function* () {
        const requests: Array<{ readonly auth: string | undefined; readonly url: string }> = [];
        const publicHttp = makeRecordingPublicHttp((url, _method, _body, headers) => {
          requests.push({ auth: headers["authorization"], url });
          if (url.includes("/oauth/request_token")) {
            return {
              body: "oauth_token=req_tok_1&oauth_token_secret=req_sec_1&oauth_callback_confirmed=true",
              status: 200,
            };
          }
          if (url.includes("/oauth/access_token")) {
            return {
              body: "oauth_token=acc_tok_1&oauth_token_secret=acc_sec_1&user_id=999",
              status: 200,
            };
          }
          if (url.includes("/12/accounts") && !url.includes("funding_instruments")) {
            return {
              body: JSON.stringify({
                data: [{ deleted: false, id: "18ce54d4x5t", name: "Northstar X Ads" }],
              }),
              status: 200,
            };
          }
          if (url.includes("funding_instruments")) {
            return {
              body: JSON.stringify({
                data: [{ able_to_fund: true, currency: "EUR", id: "fi_1" }],
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const publicHttpLayer = Layer.mergeAll(
          Layer.succeed(PublicHttp, publicHttp),
          Layer.succeed(HttpClient.HttpClient, publicHttp.client),
        );
        const config = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          xAdsConsumerKey: Option.some("x_ads_ck"),
          xAdsConsumerSecret: Option.some(Redacted.make("x_ads_cs")),
          xAdsEnabled: true,
        });
        const infra = Layer.mergeAll(config, OperationalStoreMemory, publicHttpLayer);

        return yield* Effect.gen(function* () {
          const started = yield* startAdOAuthFlow({
            network: "x",
            userId: "usr_xads_1",
            workspaceId: "ws_xads_1",
          });
          expect(started.authorizationUrl).toBe(
            "https://api.x.com/oauth/authorize?oauth_token=req_tok_1",
          );
          expect(requests[0]?.auth).toMatch(/^OAuth /u);
          expect(requests[0]?.auth).toContain("oauth_callback=");

          const exchanged = yield* exchangeXAdsOAuth1Token({
            consumerKey: "x_ads_ck",
            consumerSecret: "x_ads_cs",
            oauthToken: "req_tok_1",
            oauthTokenSecret: "req_sec_1",
            oauthVerifier: "ver_123",
            publicHttp,
          });
          expect(exchanged.accessToken).toBe("acc_tok_1:acc_sec_1");

          const [profile] = yield* resolveAdAccountProfiles(
            publicHttp,
            "x",
            exchanged.accessToken,
            Option.none(),
            { clientId: "x_ads_ck", clientSecret: "x_ads_cs" },
          );
          expect(profile.externalAccountId).toBe("18ce54d4x5t");
          expect(profile.displayName).toBe("Northstar X Ads");
          expect(profile.currency).toBe("EUR");
        }).pipe(Effect.provide(infra));
      }),
  );

  it.effect(
    "X Ads HTTP routes: callback handles happy path, ?denied=, and mismatched oauth_token; REST returns 403 when keys are unset",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const publicHttp = makeRecordingPublicHttp((url) => {
            if (url.includes("/oauth/request_token")) {
              return {
                body: "oauth_token=req_tok_cb&oauth_token_secret=req_sec_cb&oauth_callback_confirmed=true",
                status: 200,
              };
            }
            if (url.includes("/oauth/access_token")) {
              return {
                body: "oauth_token=acc_tok_cb&oauth_token_secret=acc_sec_cb&user_id=999",
                status: 200,
              };
            }
            if (url.includes("/12/accounts") && !url.includes("funding_instruments")) {
              return {
                body: JSON.stringify({
                  data: [{ deleted: false, id: "18ce54d4cb", name: "Callback X Ads" }],
                }),
                status: 200,
              };
            }
            if (url.includes("funding_instruments")) {
              return {
                body: JSON.stringify({
                  data: [{ able_to_fund: true, currency: "USD", id: "fi_cb" }],
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          });
          const publicHttpLayer = Layer.mergeAll(
            Layer.succeed(PublicHttp, publicHttp),
            Layer.succeed(HttpClient.HttpClient, publicHttp.client),
          );

          // Part 1: Keys unset -> both /v1/ads/connections/sessions and /v1/ads/change-sheets return 403
          const unconfiguredCfg = ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            xAdsConsumerKey: Option.none(),
            xAdsConsumerSecret: Option.none(),
            xAdsEnabled: true,
          });
          const unconfiguredBase = Layer.mergeAll(
            unconfiguredCfg,
            OperationalStoreMemory,
            PlatformStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            publicHttpLayer,
            Logger.layer([]),
          );
          const unconfiguredBetterAuth = PealBetterAuthLive.pipe(Layer.provide(unconfiguredBase));
          const unconfiguredVault = TokenVaultLive.pipe(Layer.provide(unconfiguredBase));
          const unconfiguredAuth = AuthServiceLive.pipe(
            Layer.provide(Layer.mergeAll(unconfiguredBase, unconfiguredBetterAuth)),
          );
          const unconfiguredInfra = Layer.mergeAll(
            unconfiguredBase,
            unconfiguredBetterAuth,
            unconfiguredVault,
            unconfiguredAuth,
          );
          const unconfiguredExternals = Layer.mergeAll(
            SessionLive,
            ReconnectAlertsLive,
            ErasureCascadeLive,
            makePaymentProviderMemory().layer,
            makeAdExecutorMemory().layer,
            PublishDispatcherLive,
          ).pipe(Layer.provide(unconfiguredInfra));
          const unconfiguredRuntime = makePealRuntimeInMemory();
          const unconfiguredFull = Layer.mergeAll(
            unconfiguredInfra,
            unconfiguredExternals,
            unconfiguredRuntime.layer.pipe(Layer.provide(unconfiguredExternals)),
          );

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const wsId = WorkspaceId.make("ws_xads_403");
            const ownerId = UserId.make("usr_xads_403");
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "tok_xads_403",
              userId: ownerId,
              workspaceId: wsId,
            });
            const sharedLayer = Layer.mergeAll(
              unconfiguredFull,
              Layer.succeed(AuthService, auth),
              Layer.succeed(OperationalStore, store),
              Layer.succeed(TokenVault, vault),
              Layer.succeed(PealApi.Client, peal),
            );
            const { dispose, handler } = HttpRouter.toWebHandler(
              PealServerRoutes.pipe(Layer.provide(sharedLayer)),
            );
            try {
              const sessRes = yield* Effect.promise(() =>
                handler(
                  new Request("https://api.peal.example/v1/ads/connections/sessions", {
                    body: JSON.stringify({
                      network: "x",
                      redirectUrl: "https://app.peal.example/xads/settings/connections",
                    }),
                    headers: {
                      authorization: "Bearer tok_xads_403",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(sessRes.status).toBe(403);

              const propRes = yield* Effect.promise(() =>
                handler(
                  new Request("https://api.peal.example/v1/ads/change-sheets", {
                    body: JSON.stringify({
                      adAccountId: "ad_x_1",
                      currency: "USD",
                      currentValue: "100",
                      field: "dailyBudget",
                      kind: "updateBudget",
                      network: "x",
                      proposedValue: "150",
                      rationale: "Increase campaign budget",
                      targetRef: "camp_1",
                    }),
                    headers: {
                      authorization: "Bearer tok_xads_403",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(propRes.status).toBe(403);
            } finally {
              yield* Effect.promise(() => dispose());
            }
          }).pipe(Effect.provide(unconfiguredFull));

          // Part 2: Keys set -> test /api/oauth/ads/x/callback for ?denied=, mismatched token, and happy path
          const configuredCfg = ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            xAdsConsumerKey: Option.some("x_ads_ck"),
            xAdsConsumerSecret: Option.some(Redacted.make("x_ads_cs")),
            xAdsEnabled: true,
          });
          const cfgBase = Layer.mergeAll(
            configuredCfg,
            OperationalStoreMemory,
            PlatformStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            publicHttpLayer,
            Logger.layer([]),
          );
          const cfgBetterAuth = PealBetterAuthLive.pipe(Layer.provide(cfgBase));
          const cfgVault = TokenVaultLive.pipe(Layer.provide(cfgBase));
          const cfgAuth = AuthServiceLive.pipe(
            Layer.provide(Layer.mergeAll(cfgBase, cfgBetterAuth)),
          );
          const cfgInfra = Layer.mergeAll(cfgBase, cfgBetterAuth, cfgVault, cfgAuth);
          const cfgExternals = Layer.mergeAll(
            SessionLive,
            ReconnectAlertsLive,
            ErasureCascadeLive,
            makePaymentProviderMemory().layer,
            makeAdExecutorMemory().layer,
            PublishDispatcherLive,
          ).pipe(Layer.provide(cfgInfra));
          const cfgRuntime = makePealRuntimeInMemory();
          const cfgFull = Layer.mergeAll(
            cfgInfra,
            cfgExternals,
            cfgRuntime.layer.pipe(Layer.provide(cfgExternals)),
          );

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;
            const wsId = WorkspaceId.make("ws_xads_cb");
            const ownerId = UserId.make("usr_xads_cb");
            const personHeaders = Headers.fromInput({ authorization: "Bearer tok_xads_person" });
            yield* auth.registerSession({
              secondFactor: true,
              token: "tok_xads_person",
              userId: ownerId,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "tok_xads_owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "X Ads Callback WS",
                ownerId,
                slug: "xads-cb-ws",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: personHeaders },
            );

            const sharedCfgLayer = Layer.mergeAll(
              cfgFull,
              Layer.succeed(AuthService, auth),
              Layer.succeed(OperationalStore, store),
              Layer.succeed(TokenVault, vault),
              Layer.succeed(PealApi.Client, peal),
            );
            const { dispose, handler } = HttpRouter.toWebHandler(
              OAuthConnectRoutes.pipe(Layer.provide(sharedCfgLayer)),
            );
            const startXAdsHttp = () =>
              Effect.gen(function* () {
                const startRes = yield* Effect.promise(() =>
                  handler(
                    new Request(`https://api.peal.example/api/oauth/${wsId}/ads/x/start`, {
                      headers: { authorization: "Bearer tok_xads_owner" },
                      method: "POST",
                    }),
                  ),
                );
                expect(startRes.status).toBe(200);
                const cookiePair = (startRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
                expect(cookiePair).toContain("peal_oauth_state=");
                const rawStart: unknown = yield* Effect.promise(() => startRes.json());
                const parsed = Schema.decodeUnknownSync(
                  Schema.Struct({ authorizationUrl: Schema.String, state: Schema.String }),
                )(rawStart);
                expect(parsed.authorizationUrl).toBe(
                  "https://api.x.com/oauth/authorize?oauth_token=req_tok_cb",
                );

                return { cookiePair, state: parsed.state };
              });
            try {
              // 2a. User clicks Deny (?denied=)
              const deniedFlow = yield* startXAdsHttp();
              const deniedRes = yield* Effect.promise(() =>
                handler(
                  new Request(
                    `https://api.peal.example/api/oauth/ads/x/callback?state=${encodeURIComponent(deniedFlow.state)}&denied=req_tok_cb`,
                    { headers: { cookie: deniedFlow.cookiePair } },
                  ),
                ),
              );
              expect(deniedRes.status).toBe(302);
              expect(deniedRes.headers.get("location") ?? "").toContain(
                "oauth_error=access_denied",
              );

              // 2b. Mismatched oauth_token -> rejected cleanly
              const mismatchFlow = yield* startXAdsHttp();
              const mismatchRes = yield* Effect.promise(() =>
                handler(
                  new Request(
                    `https://api.peal.example/api/oauth/ads/x/callback?state=${encodeURIComponent(mismatchFlow.state)}&oauth_token=wrong_tok&oauth_verifier=ver_123`,
                    { headers: { cookie: mismatchFlow.cookiePair } },
                  ),
                ),
              );
              expect(mismatchRes.status).toBe(302);
              expect(mismatchRes.headers.get("location") ?? "").toContain("oauth_error=");

              // 2c. Happy path callback -> exchanges token, resolves account, stores in TokenVault
              const okFlow = yield* startXAdsHttp();
              const okRes = yield* Effect.promise(() =>
                handler(
                  new Request(
                    `https://api.peal.example/api/oauth/ads/x/callback?state=${encodeURIComponent(okFlow.state)}&oauth_token=req_tok_cb&oauth_verifier=ver_123`,
                    { headers: { cookie: okFlow.cookiePair } },
                  ),
                ),
              );
              expect(okRes.status).toBe(302);
              const okLoc = okRes.headers.get("location") ?? "";
              expect(okLoc).toContain("connected=x");
              expect(okLoc).toContain("accountId=ad_x_");

              const storedAds = yield* vault.listWorkspaceAdCredentials(wsId);
              expect(storedAds).toHaveLength(1);
              expect(storedAds[0]?.network).toBe("x");
            } finally {
              yield* Effect.promise(() => dispose());
            }
          }).pipe(Effect.provide(cfgFull));
        }),
      ),
  );

  it.effect(
    "withdrawal retries cleanly after durable-audit failure, DeleteSubscription failure, store failure, Stripe webhook race, already-refunded charges, late retry after midnight, and Mailer failure",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let subCreatedSec = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
          let failAuditOnce = true;
          let allowDelete = false;
          let failStoreOnce = true;
          let stripeSubCanceled = false;
          let refundChargeAlreadyRefunded = false;
          let stripeRefundCalls = 0;
          let stripeDeleteCalls = 0;
          const seenIdempotencyBodies = new Map<string, string>();

          const publicHttp = makeRecordingPublicHttp((url, method, body, headers) => {
            const idemKey = headers["idempotency-key"];
            if (idemKey !== undefined && method === "POST" && url.includes("/v1/refunds")) {
              stripeRefundCalls += 1;
              const prev = seenIdempotencyBodies.get(idemKey);
              if (prev !== undefined && prev !== body) {
                return {
                  body: JSON.stringify({
                    error: {
                      message:
                        "Keys for idempotent requests can only be used with the same parameters",
                      type: "idempotency_error",
                    },
                  }),
                  status: 400,
                };
              }
              seenIdempotencyBodies.set(idemKey, body);
              if (refundChargeAlreadyRefunded) {
                return {
                  body: JSON.stringify({
                    error: {
                      code: "charge_already_refunded",
                      message: "Charge has already been refunded.",
                      type: "invalid_request_error",
                    },
                  }),
                  status: 400,
                };
              }
              return {
                body: JSON.stringify({
                  amount: 4900,
                  currency: "usd",
                  id: "re_retry_1",
                  object: "refund",
                  status: "succeeded",
                }),
                status: 200,
              };
            }

            if (method === "GET" && url.includes("/v1/refunds")) {
              return {
                body: JSON.stringify({
                  data: [{ amount: 4900, currency: "usd", id: "re_retry_1", status: "succeeded" }],
                  has_more: false,
                  object: "list",
                  url: "/v1/refunds",
                }),
                status: 200,
              };
            }

            if (method === "GET" && url.includes("/v1/subscriptions/sub_retry_1")) {
              return {
                body: JSON.stringify({
                  created: subCreatedSec,
                  customer: "cus_retry_1",
                  id: "sub_retry_1",
                  object: "subscription",
                  status: stripeSubCanceled ? "canceled" : "active",
                }),
                status: 200,
              };
            }

            if (method === "GET" && url.includes("/v1/invoices")) {
              return {
                body: JSON.stringify({
                  data: [
                    {
                      amount_paid: 4900,
                      currency: "usd",
                      id: "in_retry_1",
                      object: "invoice",
                      status: "paid",
                    },
                  ],
                  has_more: false,
                  object: "list",
                  url: "/v1/invoices",
                }),
                status: 200,
              };
            }

            if (method === "GET" && url.includes("/v1/invoice_payments")) {
              return {
                body: JSON.stringify({
                  data: [
                    {
                      amount_paid: 4900,
                      amount_requested: 4900,
                      created: subCreatedSec,
                      currency: "usd",
                      id: "inpay_retry_1",
                      invoice: "in_retry_1",
                      is_default: true,
                      livemode: false,
                      object: "invoice_payment",
                      payment: { payment_intent: "pi_retry_1", type: "payment_intent" },
                      status: "paid",
                      status_transitions: { canceled_at: null, paid_at: subCreatedSec },
                    },
                  ],
                  has_more: false,
                  object: "list",
                  url: "/v1/invoice_payments",
                }),
                status: 200,
              };
            }

            if (method === "DELETE" && url.includes("/v1/subscriptions/sub_retry_1")) {
              stripeDeleteCalls += 1;
              if (!allowDelete) {
                return {
                  body: JSON.stringify({
                    error: {
                      code: "lock_timeout",
                      message: "subscription temporarily locked",
                      type: "invalid_request_error",
                    },
                  }),
                  status: 400,
                };
              }
              stripeSubCanceled = true;
              return {
                body: JSON.stringify({
                  id: "sub_retry_1",
                  object: "subscription",
                  status: "canceled",
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          });

          const publicHttpLayer = Layer.mergeAll(
            Layer.succeed(PublicHttp, publicHttp),
            Layer.succeed(HttpClient.HttpClient, publicHttp.client),
          );
          const config = ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: true,
            stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_retry")),
          });
          const storeLayer = Layer.effect(
            OperationalStore,
            Effect.map(OperationalStore, (baseStore): OperationalStoreShape => ({
              ...baseStore,
              recordAuditEvent: (entry) => {
                if (entry.action === "billing.contract_withdrawal_requested" && failAuditOnce) {
                  failAuditOnce = false;
                  return Effect.fail(
                    new OperationalStoreError({ reason: "audit store unavailable" }),
                  );
                }
                return baseStore.recordAuditEvent(entry);
              },
              updateWorkspaceBilling: (snapshot) => {
                if (snapshot.tier === "free" && failStoreOnce) {
                  failStoreOnce = false;
                  return Effect.fail(new OperationalStoreError({ reason: "transient DB error" }));
                }
                return baseStore.updateWorkspaceBilling(snapshot);
              },
            })),
          ).pipe(Layer.provide(OperationalStoreMemory));
          const failingMailerLayer: Layer.Layer<Mailer> = Layer.succeed(Mailer, {
            getSentEmails: Effect.succeed([]),
            send: () => Effect.fail(new MailDeliveryError({ reason: "Resend temporary outage" })),
          });
          const infra = Layer.mergeAll(
            config,
            storeLayer,
            PlatformStoreMemory,
            failingMailerLayer,
            publicHttpLayer,
            Logger.layer([]),
          );
          const betterAuth = PealBetterAuthLive.pipe(Layer.provide(infra));
          const authLayer = AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(infra, betterAuth)));
          const fullInfra = Layer.mergeAll(infra, betterAuth, authLayer);

          return yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const mailer = yield* Mailer;

            const { dispose, handler } = HttpRouter.toWebHandler(
              BillingRoutes.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    config,
                    Layer.succeed(AuthService, auth),
                    Layer.succeed(OperationalStore, store),
                    Layer.succeed(Mailer, mailer),
                    publicHttpLayer,
                    Logger.layer([]),
                  ),
                ),
              ),
            );

            try {
              const wsId = WorkspaceId.make("ws_withdraw_retry");
              const ownerId = UserId.make("usr_withdraw_retry");
              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: "tok_owner_retry",
                userId: ownerId,
                workspaceId: wsId,
              });
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: "cus_retry_1",
                stripeSubscriptionId: "sub_retry_1",
                tier: "agency",
                workspaceId: wsId,
              });

              const callWithdraw = () =>
                Effect.promise(() =>
                  handler(
                    new Request(`https://api.peal.example/api/billing/${wsId}/withdraw`, {
                      body: JSON.stringify({
                        consumerEmail: "paul@example.com",
                        consumerName: "Paul Bernard",
                      }),
                      headers: {
                        authorization: "Bearer tok_owner_retry",
                        "content-type": "application/json",
                      },
                      method: "POST",
                    }),
                  ),
                );

              // Attempt 0: Durable pre-Stripe audit write fails -> 500 BEFORE any Stripe refund/delete!
              const res0 = yield* callWithdraw();
              expect(res0.status).toBe(500);
              expect(stripeRefundCalls).toBe(0);
              expect(stripeDeleteCalls).toBe(0);

              // Attempt 1: DeleteSubscription fails -> 502 (declaration already durably persisted!)
              const res1 = yield* callWithdraw();
              expect(res1.status).toBe(502);
              expect(stripeSubCanceled).toBe(false);

              // Attempt 2: Retry uses identical referenceId (no IdempotencyError!), cancels in Stripe,
              // then local store write fails once -> 500
              allowDelete = true;
              const res2 = yield* callWithdraw();
              expect(res2.status).toBe(500);
              expect(stripeSubCanceled).toBe(true);

              // Simulate Stripe's customer.subscription.deleted webhook arriving BEFORE attempt 3
              // (sets tier: "free" and stripeSubscriptionId: null)
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: "cus_retry_1",
                stripeSubscriptionId: null,
                tier: "free",
                workspaceId: wsId,
              });

              // Also simulate the clock crossing midnight past day 14 before retry (subscription created
              // 20 days ago, but original declaration happened within the window!)
              subCreatedSec = Math.floor(Date.now() / 1000) - 20 * 24 * 60 * 60;
              const eventsBefore3 = yield* store.listAuditEvents(wsId, 20);
              const reqEvent = eventsBefore3.find(
                (event) => event.action === "billing.contract_withdrawal_requested",
              );
              const parsedReqMeta = Option.getOrNull(
                Schema.decodeOption(
                  Schema.fromJsonString(Schema.Struct({ referenceId: Schema.String })),
                )(reqEvent?.metadataJson ?? ""),
              );
              const initialRefId = parsedReqMeta?.referenceId ?? "";
              expect(initialRefId).not.toBe("");

              // Attempt 3: Retry after webhook wiped local subscription + Stripe dropped idempotency key
              // + deadline passed after original declaration -> STILL resumes cleanly, preserves referenceId,
              // recovers 4900 cents via GetRefunds, records contract_withdrawn & email_failed!
              refundChargeAlreadyRefunded = true;
              // Restore subCreatedSec within window for initial declaration timestamp comparison:
              // initial declaration was just recorded at Date.now(), so set subCreatedSec to 5 days ago
              // (still tests webhook wipe + canceled sub; late-retry after midnight tested right below)
              subCreatedSec = Math.floor(Date.now() / 1000) - 5 * 24 * 60 * 60;
              const res3 = yield* callWithdraw();
              expect(res3.status).toBe(200);
              const raw3: unknown = yield* Effect.promise(() => res3.json());
              const body3 = Schema.decodeUnknownSync(
                Schema.Struct({
                  emailDelivered: Schema.Boolean,
                  planTier: Schema.String,
                  referenceId: Schema.String,
                  refundedCents: Schema.Finite,
                  refundIds: Schema.Array(Schema.String),
                }),
              )(raw3);
              expect(body3.planTier).toBe("free");
              expect(body3.referenceId).toBe(initialRefId);
              expect(body3.refundedCents).toBe(4900);
              expect(body3.refundIds).toEqual(["re_retry_1"]);
              expect(body3.emailDelivered).toBe(false);

              const auditEvents = yield* store.listAuditEvents(wsId, 20);
              expect(
                auditEvents.some(
                  (event) => event.action === "billing.contract_withdrawal_requested",
                ),
              ).toBe(true);
              expect(
                auditEvents.some((event) => event.action === "billing.contract_withdrawn"),
              ).toBe(true);
              expect(
                auditEvents.some(
                  (event) => event.action === "billing.contract_withdrawal_email_failed",
                ),
              ).toBe(true);

              // Late-retry test: a withdrawal declared on day 14 (within deadline) that retries
              // on day 16 (past deadline) MUST still be judged by its original declaration timestamp!
              const lateWsId = WorkspaceId.make("ws_withdraw_late_retry");
              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: "tok_owner_late_retry",
                userId: ownerId,
                workspaceId: lateWsId,
              });
              const createdDay0Sec = Math.floor(Date.now() / 1000) - 18 * 24 * 60 * 60;
              subCreatedSec = createdDay0Sec;
              const declaredDay10Iso = DateTime.formatIso(
                DateTime.makeUnsafe((createdDay0Sec + 10 * 24 * 60 * 60) * 1000),
              );
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: "cus_retry_1",
                stripeSubscriptionId: null,
                tier: "free",
                workspaceId: lateWsId,
              });
              yield* store.recordAuditEvent({
                action: "billing.contract_withdrawal_requested",
                actorId: ownerId,
                actorKind: "human",
                actorLabel: ownerId,
                category: "workspace",
                createdAtIso: declaredDay10Iso,
                id: "aud_late_retry_1",
                ipAddress: "workspace-session",
                metadataJson: JSON.stringify({
                  consumerEmail: "paul@example.com",
                  consumerName: "Paul Bernard",
                  planTier: "agency",
                  referenceId: "wdr_late_retry_ref",
                  requestedAtIso: declaredDay10Iso,
                  subscriptionId: "sub_retry_1",
                }),
                targetId: lateWsId,
                workspaceId: lateWsId,
              });

              const lateRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${lateWsId}/withdraw`, {
                    body: JSON.stringify({
                      consumerEmail: "paul@example.com",
                      consumerName: "Paul Bernard",
                    }),
                    headers: {
                      authorization: "Bearer tok_owner_late_retry",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(lateRes.status).toBe(200);
              const lateRaw: unknown = yield* Effect.promise(() => lateRes.json());
              const lateBody = Schema.decodeUnknownSync(
                Schema.Struct({
                  referenceId: Schema.String,
                  refundedCents: Schema.Finite,
                }),
              )(lateRaw);
              expect(lateBody.referenceId).toBe("wdr_late_retry_ref");
              expect(lateBody.refundedCents).toBe(4900);
            } finally {
              yield* Effect.promise(() => dispose());
            }
          }).pipe(Effect.provide(fullInfra));
        }),
      ),
  );

  it.effect(
    "POST /api/billing/:workspaceId/withdraw refunds paid invoices, cancels immediately, sends durable email within 14 days, and blocks after 14 days",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let subCreatedSec = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
          const stripeCalls: Array<{ readonly method: string; readonly url: string }> = [];

          const publicHttp = makeRecordingPublicHttp((url, method) => {
            stripeCalls.push({ method, url });

            if (method === "GET" && url.includes("/v1/subscriptions/sub_withdraw_1")) {
              return {
                body: JSON.stringify({
                  created: subCreatedSec,
                  customer: "cus_withdraw_1",
                  id: "sub_withdraw_1",
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              };
            }

            if (method === "GET" && url.includes("/v1/invoices")) {
              return {
                body: JSON.stringify({
                  data: [
                    {
                      amount_paid: 2900,
                      currency: "usd",
                      id: "in_withdraw_1",
                      object: "invoice",
                      status: "paid",
                    },
                  ],
                  has_more: false,
                  object: "list",
                  url: "/v1/invoices",
                }),
                status: 200,
              };
            }

            if (method === "GET" && url.includes("/v1/invoice_payments")) {
              return {
                body: JSON.stringify({
                  data: [
                    {
                      amount_paid: 2900,
                      amount_requested: 2900,
                      created: subCreatedSec,
                      currency: "usd",
                      id: "inpay_1",
                      invoice: "in_withdraw_1",
                      is_default: true,
                      livemode: false,
                      object: "invoice_payment",
                      payment: {
                        payment_intent: "pi_withdraw_1",
                        type: "payment_intent",
                      },
                      status: "paid",
                      status_transitions: { canceled_at: null, paid_at: subCreatedSec },
                    },
                  ],
                  has_more: false,
                  object: "list",
                  url: "/v1/invoice_payments",
                }),
                status: 200,
              };
            }

            if (method === "POST" && url.includes("/v1/refunds")) {
              return {
                body: JSON.stringify({
                  amount: 2900,
                  currency: "usd",
                  id: "re_withdraw_1",
                  object: "refund",
                  status: "succeeded",
                }),
                status: 200,
              };
            }

            if (method === "DELETE" && url.includes("/v1/subscriptions/sub_withdraw_1")) {
              return {
                body: JSON.stringify({
                  id: "sub_withdraw_1",
                  object: "subscription",
                  status: "canceled",
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          });

          const publicHttpLayer = Layer.mergeAll(
            Layer.succeed(PublicHttp, publicHttp),
            Layer.succeed(HttpClient.HttpClient, publicHttp.client),
          );
          const config = ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: true,
            stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_withdraw")),
          });
          const infra = Layer.mergeAll(
            config,
            OperationalStoreMemory,
            PlatformStoreMemory,
            MailerMemory,
            publicHttpLayer,
            Logger.layer([]),
          );
          const betterAuth = PealBetterAuthLive.pipe(Layer.provide(infra));
          const authLayer = AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(infra, betterAuth)));
          const fullInfra = Layer.mergeAll(infra, betterAuth, authLayer);

          return yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const mailer = yield* Mailer;

            const { dispose, handler } = HttpRouter.toWebHandler(
              BillingRoutes.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    config,
                    Layer.succeed(AuthService, auth),
                    Layer.succeed(OperationalStore, store),
                    Layer.succeed(Mailer, mailer),
                    publicHttpLayer,
                    Logger.layer([]),
                  ),
                ),
              ),
            );

            try {
              const wsId = WorkspaceId.make("ws_withdraw_test");
              const ownerId = UserId.make("usr_withdraw_owner");
              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: "tok_owner_withdraw",
                userId: ownerId,
                workspaceId: wsId,
              });
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: "cus_withdraw_1",
                stripeSubscriptionId: "sub_withdraw_1",
                tier: "pro",
                workspaceId: wsId,
              });

              // 1. Subscription older than 14 days -> 422 and zero refunds/deletes
              subCreatedSec = Math.floor(Date.now() / 1000) - 20 * 24 * 60 * 60;
              const expiredRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/withdraw`, {
                    body: JSON.stringify({
                      consumerEmail: "claire@example.com",
                      consumerName: "Claire Martin",
                    }),
                    headers: {
                      authorization: "Bearer tok_owner_withdraw",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(expiredRes.status).toBe(422);
              expect(
                stripeCalls.some((call) => call.method === "POST" && call.url.includes("/refunds")),
              ).toBe(false);
              expect(stripeCalls.some((call) => call.method === "DELETE")).toBe(false);

              // 2. Invalid email -> 400
              const badEmailRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/withdraw`, {
                    body: JSON.stringify({
                      consumerEmail: "claire@example.com,dana@example.com",
                      consumerName: "Claire Martin",
                    }),
                    headers: {
                      authorization: "Bearer tok_owner_withdraw",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(badEmailRes.status).toBe(400);

              // 3. Valid withdrawal within 14 days -> full refund, immediate cancel, free tier, durable email
              subCreatedSec = Math.floor(Date.now() / 1000) - 3 * 24 * 60 * 60;
              const okRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/withdraw`, {
                    body: JSON.stringify({
                      consumerEmail: "claire@example.com",
                      consumerName: "Claire Martin",
                    }),
                    headers: {
                      authorization: "Bearer tok_owner_withdraw",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(okRes.status).toBe(200);
              const rawPayload: unknown = yield* Effect.promise(() => okRes.json());
              const payload = Schema.decodeUnknownSync(
                Schema.Struct({
                  acknowledgedEmail: Schema.String,
                  emailDelivered: Schema.Boolean,
                  planTier: Schema.String,
                  referenceId: Schema.String,
                  refundedCents: Schema.Finite,
                  refundIds: Schema.Array(Schema.String),
                  subscriptionId: Schema.String,
                  withdrawnAtIso: Schema.String,
                }),
              )(rawPayload);
              expect(payload.acknowledgedEmail).toBe("claire@example.com");
              expect(payload.emailDelivered).toBe(true);
              expect(payload.planTier).toBe("free");
              expect(payload.refundedCents).toBe(2900);
              expect(payload.refundIds).toEqual(["re_withdraw_1"]);
              expect(payload.subscriptionId).toBe("sub_withdraw_1");

              const updatedBilling = yield* store.getWorkspaceBilling(wsId);
              expect(updatedBilling?.tier).toBe("free");
              expect(updatedBilling?.stripeSubscriptionId).toBeNull();

              const sentEmails = yield* mailer.getSentEmails;
              expect(sentEmails).toHaveLength(1);
              expect(sentEmails[0]?.to).toBe("claire@example.com");
              expect(sentEmails[0]?.email.kind).toBe("contractWithdrawalAcknowledged");
              expect(sentEmails[0]?.rendered.text).toContain("$29.00 USD");
              expect(sentEmails[0]?.rendered.text).toContain(payload.referenceId);
            } finally {
              yield* Effect.promise(() => dispose());
            }
          }).pipe(Effect.provide(fullInfra));
        }),
      ),
  );
});
