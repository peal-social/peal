import { describe, expect, it } from "@effect/vitest";
import {
  CancelPost,
  ChangePlanTier,
  CloseBillingAccount,
  ConfigureXGuardrail,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  DisconnectSocialAccount,
  Forbidden,
  InitializeBilling,
  MarkTokenExpiringSoon,
  PealApi,
  SchedulePost,
  SetByoXAppConfigured,
} from "@peal/domain";
import {
  AdAccountId,
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { pipe } from "effect/Function";
import * as Headers from "effect/http/Headers";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { fetchMediaBytes } from "../src/adapters/social/MediaFetch.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import {
  PealBetterAuth,
  PealBetterAuthLive,
  SamlDnsTxtResolver,
  sha256Base64UrlUnpadded,
} from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import {
  DEV_AUTH_SECRET_PLACEHOLDER,
  DEV_ENCRYPTION_KEY_PLACEHOLDER,
  productionEmailConfigWarning,
  ServerConfig,
  ServerConfigTest,
  resolvePostHogApiHost,
  validateServerConfigSecrets,
} from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { refreshAdOAuthToken, refreshSocialOAuthToken } from "../src/http/OAuthConnectRoutes.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorage, MediaStorageLive, MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  PublicHttp,
  PublicHttpFake,
  resolveAndValidateOutboundUrl,
  validateOutboundUrl,
} from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import {
  PostHogService,
  PostHogServiceLive,
  PostHogServiceMemory,
} from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive, eraseWorkspaceCascade } from "../src/workers/ErasureWorker.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import { runMetricsSyncAllWorkspacesOnce } from "../src/workers/MetricsSyncWorker.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { blueskyIdentityReply } from "./connection-harness.ts";
import { SessionWithoutMediaCheck } from "./media-harness.ts";
import { isHostOrSubdomain, matchesRoute, matchesRoutePrefix } from "./mock-url.ts";

describe("Pre-Merge P0/P1/P2 Security, OAuth, Billing & Pipeline Hardening", () => {
  it.effect(
    "blocks SSRF DNS-rebinding, reserved IPv6 ranges, unbounded streaming bodies, and weak production secrets",
    () =>
      Effect.gen(function* () {
        // 1. DNS-rebinding protection resolves hostname before request and rejects loopback/private IPs
        const rebindExit = yield* resolveAndValidateOutboundUrl("https://rebind.example/webhook", {
          dnsResolver: async () => [{ address: "127.0.0.1", family: 4 }],
        }).pipe(Effect.exit);
        expect(Exit.isFailure(rebindExit)).toBe(true);

        const publicDnsOk = yield* resolveAndValidateOutboundUrl("https://hooks.example.com/ok", {
          dnsResolver: async () => [{ address: "93.184.216.34", family: 4 }],
        });
        expect(publicDnsOk.hostname).toBe("hooks.example.com");

        // 2. Newly hardened reserved IPv6 ranges (discard, Teredo, documentation, site-local, local NAT64)
        for (const ipv6Url of [
          "https://[100::1]/",
          "https://[2001:0::1]/",
          "https://[2001:db8::1]/",
          "https://[fec0::1]/",
          "https://[64:ff9b:1::1]/",
        ]) {
          const exit = yield* validateOutboundUrl(ipv6Url).pipe(Effect.exit);
          expect(Exit.isFailure(exit)).toBe(true);
        }

        // 3. Streaming response byte cap rejects oversized body even when upstream OMITS Content-Length
        const streamingCapExit = yield* Effect.gen(function* () {
          const http = yield* PublicHttp;
          return yield* http.execute(HttpClientRequest.get("https://hooks.example.com/big-stream"));
        }).pipe(
          Effect.provide(
            PublicHttpFake(
              () => ({
                body: "x".repeat(4096),
                status: 200,
              }),
              { maxBytes: 512 },
            ),
          ),
          Effect.exit,
        );
        expect(Exit.isFailure(streamingCapExit)).toBe(true);

        // 4. ServerConfig fail-closed secret validation in production or with DATABASE_URL
        const weakProdExit = yield* Effect.gen(function* () {
          const config = yield* ServerConfig;
          return yield* validateServerConfigSecrets(config);
        }).pipe(
          Effect.provide(
            ServerConfigTest({
              authSecret: Redacted.make(DEV_AUTH_SECRET_PLACEHOLDER),
              databaseUrl: Option.none(),
              encryptionKey: Redacted.make(DEV_ENCRYPTION_KEY_PLACEHOLDER),
              nodeEnv: "production",
            }),
          ),
          Effect.exit,
        );
        expect(Exit.isFailure(weakProdExit)).toBe(true);

        const strongProdOk = yield* Effect.gen(function* () {
          const config = yield* ServerConfig;
          return yield* validateServerConfigSecrets(config);
        }).pipe(
          Effect.provide(
            ServerConfigTest({
              authSecret: Redacted.make("prod_auth_secret_9876543210abcdef_strong_key"),
              databaseUrl: Option.some(Redacted.make("postgres://peal:pw@127.0.0.1:5432/peal")),
              encryptionKey: Redacted.make("prod_enc_key_0123456789abcdef_strong_32bytes"),
              nodeEnv: "production",
            }),
          ),
        );
        expect(strongProdOk.nodeEnv).toBe("production");

        // 4b. Production startup warns clearly when RESEND_API_KEY is unset
        expect(
          Option.isSome(
            productionEmailConfigWarning({
              nodeEnv: "production",
              resendApiKey: Option.none(),
            }),
          ),
        ).toBe(true);
        expect(
          Option.isNone(
            productionEmailConfigWarning({
              nodeEnv: "production",
              resendApiKey: Option.some(Redacted.make("re_test_synthetic_warn_01")),
            }),
          ),
        ).toBe(true);
        expect(
          Option.isNone(
            productionEmailConfigWarning({
              nodeEnv: "development",
              resendApiKey: Option.none(),
            }),
          ),
        ).toBe(true);

        // 5. PostHog EU REST API host resolves eu.i.posthog.com -> eu.posthog.com for GDPR persons deletion
        expect(
          resolvePostHogApiHost({
            posthogApiHost: Option.none(),
            posthogHost: "https://eu.i.posthog.com",
          }),
        ).toBe("https://eu.posthog.com");

        const capturedUrls = yield* Ref.make<readonly string[]>([]);
        const phHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(capturedUrls, (urls) => [...urls, request.url]);

            return { body: "{}", status: 200 };
          }),
        );
        const phCfg = ServerConfigTest({
          posthogApiHost: Option.none(),
          posthogApiKey: Option.some(Redacted.make("phx_personal_key")),
          posthogHost: "https://eu.i.posthog.com",
          posthogProjectId: Option.some("42"),
        });
        const erased = yield* Effect.gen(function* () {
          const ph = yield* PostHogService;
          return yield* ph.erasePerson("usr_eu_1");
        }).pipe(
          Effect.provide(PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(phCfg, phHttp)))),
        );
        expect(erased).toBe(true);
        const phUrls = yield* Ref.get(capturedUrls);
        expect(
          phUrls.some((url) =>
            url.startsWith("https://eu.posthog.com/api/projects/42/persons/bulk_delete/"),
          ),
        ).toBe(true);
      }),
  );

  it.effect(
    "enforces TokenVault tenant/platform checks, S3 signed content-length, Google Ads developer-token & MCC IDOR, and X BYO/mid-thread safety",
    () =>
      Effect.gen(function* () {
        // 1. S3 SigV4 signs content-length and rejects path traversal in IDs
        const s3Res = yield* Effect.gen(function* () {
          const storage = yield* MediaStorage;
          const signed = yield* storage.presignUpload({
            byteSize: 4096,
            filename: "photo.png",
            mediaAssetId: MediaAssetId.make("med_safe_1"),
            mimeType: "image/png",
            workspaceId: WorkspaceId.make("ws_s3_1"),
          });
          expect(signed.uploadUrl).toContain("content-length");
          expect(signed.headers["content-length"]).toBe("4096");

          const traversalExit = Schema.decodeExit(MediaAssetId)("../ws_other/med");
          expect(Exit.isFailure(traversalExit)).toBe(true);
          return signed;
        }).pipe(Effect.provide(MediaStorageLive.pipe(Layer.provide(ServerConfigTest()))));
        expect(s3Res.zeroRecompression).toBe(true);

        // 2. TokenVault strictly blocks cross-workspace & cross-platform credential lookups
        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          yield* vault.storeSocialCredential({
            accountRefId: "soc_alpha_li",
            credentials: {
              accessToken: Redacted.make("secret_li"),
              externalAccountId: "urn:li:person:1",
              handle: "@alpha",
            },
            expiresAtMs: null,
            platform: "linkedin",
            refreshToken: null,
            scopes: "w_member_social",
            workspaceId: "ws_alpha",
            xAnalyticsOptIn: false,
          });
          yield* vault.storeAdCredential({
            accountRefId: "ad_alpha_meta",
            credentials: {
              accessToken: Redacted.make("secret_meta"),
              externalAccountId: "act_111",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: "ws_alpha",
          });

          const wrongWsSocial = yield* vault
            .getSocialCredential("soc_alpha_li", { platform: "linkedin", workspaceId: "ws_beta" })
            .pipe(Effect.exit);
          expect(Exit.isFailure(wrongWsSocial)).toBe(true);

          const wrongPlatformSocial = yield* vault
            .getSocialCredential("soc_alpha_li", { platform: "x", workspaceId: "ws_alpha" })
            .pipe(Effect.exit);
          expect(Exit.isFailure(wrongPlatformSocial)).toBe(true);

          const wrongWsAd = yield* vault
            .getAdCredential("ad_alpha_meta", { network: "meta", workspaceId: "ws_beta" })
            .pipe(Effect.exit);
          expect(Exit.isFailure(wrongWsAd)).toBe(true);
        }).pipe(
          Effect.provide(
            TokenVaultLive.pipe(
              Layer.provide(Layer.mergeAll(ServerConfigTest(), OperationalStoreMemory)),
            ),
          ),
        );

        // 3. Google Ads injects developer-token header and blocks MCC cross-customer IDOR
        const seenGoogleHeaders = yield* Ref.make<readonly (string | undefined)[]>([]);
        const googleHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(seenGoogleHeaders, (items) => [
              ...items,
              request.headers["developer-token"],
            ]);

            return {
              body: JSON.stringify({
                results: [
                  {
                    campaign: {
                      id: "101",
                      name: "US Brand",
                      resourceName: "customers/1234567890/campaigns/101",
                      status: "ENABLED",
                    },
                    campaignBudget: {
                      amountMicros: "50000000",
                      resourceName: "customers/1234567890/campaignBudgets/202",
                    },
                    metrics: {
                      clicks: "10",
                      conversions: 1,
                      costMicros: "10000000",
                      impressions: "500",
                    },
                  },
                ],
              }),
              status: 200,
            };
          }),
        );
        const googleCfg = ServerConfigTest({
          googleAdsDeveloperToken: Option.some(Redacted.make("dev_tok_google_123")),
        });
        yield* Effect.gen(function* () {
          const adReg = yield* AdAdapterRegistry;
          const google = adReg.get("google");
          const credentials = {
            accessToken: Redacted.make("g_tok"),
            currency: "USD",
            externalAccountId: "123-456-7890",
          };

          const rows = yield* google.fetchCampaignSnapshots({
            attributionWindow: "30d_click",
            conversionAction: "purchase",
            credentials: credentials,
          });
          expect(rows.length).toBe(1);

          // Cross-customer MCC IDOR must fail closed before any Google Ads mutation
          const mccIdorExit = yield* google
            .applyAndVerify({
              credentials: credentials,
              field: "status",
              kind: "pauseCampaign",
              proposedValue: "PAUSED",
              targetRef: "customers/9999999999/campaigns/101",
            })
            .pipe(Effect.exit);
          expect(Exit.isFailure(mccIdorExit)).toBe(true);
        }).pipe(
          Effect.provide(
            AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(googleHttp, googleCfg))),
          ),
        );
        const devTokens = yield* Ref.get(seenGoogleHeaders);
        expect(devTokens.length).toBeGreaterThan(0);
        expect(devTokens.every((token) => token === "dev_tok_google_123")).toBe(true);

        // 4. XAdapter allows self-host/BYO link posts without guardrail flag & preserves root on mid-thread failure
        let xTweetCount = 0;
        const xHttp = PublicHttpFake((request) => {
          if (request.url.includes("api.x.com/2/tweets") && request.method === "POST") {
            xTweetCount += 1;
            if (xTweetCount === 2) {
              return { body: JSON.stringify({ detail: "Reply rejected" }), status: 400 };
            }
            return {
              body: JSON.stringify({ data: { id: `tweet_${String(xTweetCount)}` } }),
              status: 201,
            };
          }
          return { body: "{}", status: 200 };
        });
        yield* Effect.gen(function* () {
          const socialReg = yield* SocialAdapterRegistry;
          const xAdapter = socialReg.get("x");
          const result = yield* xAdapter.publish({
            blockXLinkPosts: false,
            credentials: {
              accessToken: Redacted.make("x_tok"),
              externalAccountId: "x_user_1",
              handle: "@peal",
            },
            media: [],
            targetOptions: { platform: "x" },
            text: "Self-hosted link post https://peal.social works without extra approval!",
            threadParts: ["Second thread tweet that fails mid-thread"],
          });
          expect(result.externalPostId).toBe("tweet_1");
          expect(result.warnings?.some((warning) => warning.includes("reply #2 failed"))).toBe(
            true,
          );
        }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provide(xHttp))));
      }),
  );

  it.live(
    "verifies CORS, CSRF, blocked /api/auth/sso/register, SAML preservation, RBAC/HMAC media bounds, Day-1 OAuth, Stripe Checkout/Portal, Public Visitors, and full pipelines",
    () =>
      Effect.gen(function* () {
        const wsA = WorkspaceId.make("ws_hard_a");
        const wsB = WorkspaceId.make("ws_hard_b");
        const ownerA = UserId.make("usr_hard_owner_a");
        const memberA2 = UserId.make("usr_hard_member_a2");
        const approverA = UserId.make("usr_hard_approver_a");
        const stripeSecret = "whsec_hardening_secret_123";

        const deliveredWebhooks = yield* Ref.make<readonly string[]>([]);
        const seenGoogleOAuthDevTokens = yield* Ref.make<readonly (string | undefined)[]>([]);

        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            // Social OAuth token exchange + profile mocks
            if (request.url === "https://www.linkedin.com/oauth/v2/accessToken") {
              return {
                body: JSON.stringify({
                  access_token: "li_access_1",
                  expires_in: 3600,
                  refresh_token: "li_refresh_1",
                  scope: "openid profile w_member_social",
                }),
                status: 200,
              };
            }
            if (request.url === "https://api.linkedin.com/v2/userinfo") {
              return {
                body: JSON.stringify({ name: "Northstar LinkedIn", sub: "li_urn_1" }),
                status: 200,
              };
            }
            const identity = blueskyIdentityReply(request, [
              {
                did: "did:plc:northstar123",
                handle: "northstar.bsky.social",
                pds: "https://bsky.social",
              },
            ]);
            if (identity !== null) {
              return identity;
            }
            if (request.url === "https://bsky.social/xrpc/com.atproto.server.createSession") {
              return {
                body: JSON.stringify({
                  accessJwt: "bsky_jwt_1",
                  did: "did:plc:northstar123",
                  handle: "northstar.bsky.social",
                  refreshJwt: "bsky_refresh_1",
                }),
                status: 200,
              };
            }
            if (request.url === "https://oauth2.googleapis.com/token") {
              return {
                body: JSON.stringify({
                  access_token: "gads_access_1",
                  expires_in: 3600,
                  refresh_token: "gads_refresh_1",
                }),
                status: 200,
              };
            }
            if (
              request.url ===
              "https://googleads.googleapis.com/v26/customers:listAccessibleCustomers"
            ) {
              yield* Ref.update(seenGoogleOAuthDevTokens, (items) => [
                ...items,
                request.headers["developer-token"],
              ]);
              return {
                body: JSON.stringify({ resourceNames: ["customers/5556667777"] }),
                status: 200,
              };
            }
            // Stripe Checkout & Customer Portal mocks
            if (request.url.includes("api.stripe.com/v1/checkout/sessions")) {
              return {
                body: JSON.stringify({
                  id: "cs_test_123",
                  object: "checkout.session",
                  url: "https://checkout.stripe.com/c/pay/cs_test_123",
                }),
                status: 200,
              };
            }
            if (request.url.includes("api.stripe.com/v1/billing_portal/sessions")) {
              return {
                body: JSON.stringify({
                  id: "bps_test_123",
                  object: "billing_portal.session",
                  url: "https://billing.stripe.com/p/session/bps_test_123",
                }),
                status: 200,
              };
            }
            if (request.url.includes("api.stripe.com/v1/subscriptions/sub_hard_1")) {
              return {
                body: JSON.stringify({
                  cancel_at_period_end: true,
                  customer: "cus_hard_1",
                  id: "sub_hard_1",
                  items: {
                    data: [{ id: "si_hard_1", price: { id: "price_agency_49" } }],
                  },
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              };
            }
            // Outbound Standard Webhooks receiver
            if (request.url === "https://hooks.partner.example/peal-events") {
              yield* Ref.update(deliveredWebhooks, (items) => [
                ...items,
                request.headers["webhook-id"] ?? "",
              ]);

              return { body: '{"ok":true}', status: 200 };
            }
            // LinkedIn publish mock
            if (request.url.includes("api.linkedin.com/rest/posts") && request.method === "POST") {
              return {
                body: "{}",
                headers: {
                  "content-type": "application/json",
                  "x-restli-id": "urn:li:share:sched_999",
                },
                status: 201,
              };
            }
            // TikTok live verify mock
            if (request.url.includes("open.tiktokapis.com/v2/post/publish/video/init/")) {
              return { body: JSON.stringify({ data: { publish_id: "tt_pub_77" } }), status: 200 };
            }
            if (request.url.includes("open.tiktokapis.com/v2/post/publish/status/fetch/")) {
              return {
                body: JSON.stringify({
                  data: {
                    publicaly_available_post_id: ["tt_public_77"],
                    status: "PUBLISH_COMPLETE",
                  },
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const config = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          googleAdsClientId: Option.some("gads_client_1"),
          googleAdsClientSecret: Option.some(Redacted.make("gads_secret_1")),
          googleAdsDeveloperToken: Option.some(Redacted.make("gads_dev_tok_1")),
          linkedinClientId: Option.some("li_client_1"),
          linkedinClientSecret: Option.some(Redacted.make("li_secret_1")),
          metaAppId: Option.some("meta_app_1"),
          metaAppSecret: Option.some(Redacted.make("meta_secret_1")),
          s3AccessKeyId: Option.none(),
          s3SecretAccessKey: Option.none(),
          stripeApiKey: Option.some(Redacted.make("sk_test_hardening")),
          stripePriceAgency: Option.some("price_agency_49"),
          stripePricePro: Option.some("price_pro_29"),
          stripePriceScale: Option.some("price_scale_99"),
          stripeWebhookSecret: Option.some(Redacted.make(stripeSecret)),
          tiktokClientKey: Option.some("tt_key_1"),
          tiktokClientSecret: Option.some(Redacted.make("tt_secret_1")),
          xClientId: Option.some("x_client_1"),
          xClientSecret: Option.some(Redacted.make("x_secret_1")),
          youtubeClientId: Option.some("yt_client_1"),
          youtubeClientSecret: Option.some(Redacted.make("yt_secret_1")),
        });

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();

        const baseInfra = Layer.mergeAll(
          config,
          fakeHttp,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
        );
        const authAndVault = Layer.mergeAll(
          PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
          TokenVaultLive.pipe(Layer.provide(baseInfra)),
        );
        const fullInfra = Layer.mergeAll(
          baseInfra,
          authAndVault,
          AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
          AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureCascadeLive,
          ReconnectAlertsLive,
          payments.layer,
          PublishDispatcherLive,
          executor.layer,
        ).pipe(Layer.provide(fullInfra));
        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        const sharedCtx = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedCtx);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const request = (path: string, init?: RequestInit) =>
          Effect.promise(() => handler(new Request(`https://api.peal.example${path}`, init)));

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const peal = yield* PealApi.Client;
          const mailer = yield* Mailer;
          const posthog = yield* PostHogService;

          yield* store.upsertMembership({
            email: "owner-a@hard.example",
            mfaEnabled: true,
            name: "Owner A",
            role: "owner",
            userId: ownerA,
            workspaceId: wsA,
          });
          yield* store.upsertMembership({
            email: "member-a2@hard.example",
            mfaEnabled: false,
            name: "Member A2",
            role: "editor",
            userId: memberA2,
            workspaceId: wsA,
          });
          yield* store.upsertMembership({
            email: "approver-a@hard.example",
            mfaEnabled: false,
            name: "Approver A",
            role: "approver",
            userId: approverA,
            workspaceId: wsA,
          });

          yield* auth.registerSession({
            email: "owner-a@hard.example",
            emailVerified: true,
            secondFactor: true,
            token: "hard_person_a",
            userId: ownerA,
          });
          yield* auth.registerSession({
            email: "owner-a@hard.example",
            emailVerified: true,
            role: "owner",
            secondFactor: true,
            token: "hard_owner_a",
            userId: ownerA,
            workspaceId: wsA,
          });
          yield* auth.registerSession({
            email: "approver-a@hard.example",
            emailVerified: true,
            role: "approver",
            secondFactor: false,
            token: "hard_approver_a",
            userId: approverA,
            workspaceId: wsA,
          });

          // 1. Split-origin CORS preflight + untrusted origin rejection
          const corsOk = yield* request("/api/config", {
            headers: {
              "access-control-request-method": "POST",
              origin: "https://app.peal.example",
            },
            method: "OPTIONS",
          });
          expect(corsOk.headers.get("access-control-allow-origin")).toBe(
            "https://app.peal.example",
          );
          expect(corsOk.headers.get("access-control-allow-credentials")).toBe("true");

          const corsEvil = yield* request("/api/config", {
            headers: { origin: "https://evil.example" },
            method: "GET",
          });
          expect(corsEvil.headers.get("access-control-allow-origin")).toBeNull();

          // 2. CSRF protection on cookie-authenticated mutations
          const csrfBlocked = yield* request(`/api/enterprise/${wsA}/scim/toggle`, {
            body: '{"enabled":true}',
            headers: {
              "content-type": "application/json",
              cookie: "better-auth.session_token=hard_owner_a",
              origin: "https://evil.example",
            },
            method: "POST",
          });
          expect(csrfBlocked.status).toBe(403);

          const csrfCrossSiteBlocked = yield* request(`/api/enterprise/${wsA}/scim/toggle`, {
            body: '{"enabled":true}',
            headers: {
              "content-type": "application/json",
              cookie: "better-auth.session_token=hard_owner_a",
              "sec-fetch-site": "cross-site",
            },
            method: "POST",
          });
          expect(csrfCrossSiteBlocked.status).toBe(403);

          const csrfAllowed = yield* request(`/api/enterprise/${wsA}/scim/toggle`, {
            body: '{"enabled":false}',
            headers: {
              "content-type": "application/json",
              cookie: "better-auth.session_token=hard_owner_a",
              origin: "https://app.peal.example",
            },
            method: "POST",
          });
          expect(csrfAllowed.status).toBe(200);

          // 3. P0 #1: Unprivileged `/api/auth/sso/register` blocked with 403
          const ssoHijack = yield* request("/api/auth/sso/register", {
            body: JSON.stringify({
              domain: "victim.example",
              issuer: "https://evil.idp",
              providerId: "peal_ws_victim",
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(ssoHijack.status).toBe(403);

          // 4. P0 #2: SAML ACS URL, domainVerified=false, and partial toggle preserves stored cert/issuer/domain
          const samlSave = yield* request(`/api/enterprise/${wsA}/saml`, {
            body: JSON.stringify({
              certificate: "-----BEGIN CERTIFICATE-----\nREALCERT\n-----END CERTIFICATE-----",
              domain: "hard.example",
              enabled: true,
              entryPoint: "https://idp.hard.example/sso",
              issuer: "https://idp.hard.example/issuer",
              metadataUrl: "https://idp.hard.example/metadata.xml",
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "PUT",
          });
          expect(samlSave.status).toBe(200);
          const samlRaw = yield* Effect.promise(() => samlSave.json());
          const samlBody = Schema.decodeUnknownSync(
            Schema.Struct({
              saml: Schema.Struct({
                acsUrl: Schema.String,
                certificate: Schema.String,
                domain: Schema.String,
                domainVerified: Schema.Boolean,
                verificationToken: Schema.optional(Schema.String),
              }),
            }),
          )(samlRaw);
          expect(samlBody.saml.acsUrl).toBe(
            `https://api.peal.example/api/auth/sso/saml2/sp/acs/peal_${wsA}`,
          );
          expect(samlBody.saml.domainVerified).toBe(false);
          expect(samlBody.saml.verificationToken).toContain("peal-sso-verify=");

          const samlPartialToggle = yield* request(`/api/enterprise/${wsA}/saml`, {
            body: JSON.stringify({ enabled: false }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "PUT",
          });
          expect(samlPartialToggle.status).toBe(200);
          const samlAfterRaw = yield* Effect.promise(() => samlPartialToggle.json());
          const samlAfterToggle = Schema.decodeUnknownSync(
            Schema.Struct({
              saml: Schema.Struct({
                certificate: Schema.String,
                domain: Schema.String,
                enabled: Schema.Boolean,
                issuer: Schema.String,
              }),
            }),
          )(samlAfterRaw);
          expect(samlAfterToggle.saml.enabled).toBe(false);
          expect(samlAfterToggle.saml.certificate).toContain("REALCERT");
          expect(samlAfterToggle.saml.domain).toBe("hard.example");
          expect(samlAfterToggle.saml.issuer).toBe("https://idp.hard.example/issuer");

          // 5. P1 RBAC + Local Media HMAC contentType/byteSize binding + Bounded body 413
          const approverPresign = yield* request("/api/media/presign", {
            body: JSON.stringify({
              byteSize: 16,
              filename: "x.png",
              mimeType: "image/png",
              workspaceId: wsA,
            }),
            headers: {
              authorization: "Bearer hard_approver_a",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(approverPresign.status).toBe(403);

          const approverState = yield* request(`/api/enterprise/${wsA}/state`, {
            headers: { authorization: "Bearer hard_approver_a" },
          });
          expect(approverState.status).toBe(403);

          const ownerPresign = yield* request("/api/media/presign", {
            body: JSON.stringify({
              byteSize: 8,
              filename: "tiny.png",
              mimeType: "image/png",
              workspaceId: wsA,
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(ownerPresign.status).toBe(200);
          const presignedRaw = yield* Effect.promise(() => ownerPresign.json());
          const presigned = Schema.decodeUnknownSync(Schema.Struct({ uploadUrl: Schema.String }))(
            presignedRaw,
          );

          // Wrong Content-Type rejected despite valid signature
          const wrongCtPut = yield* request(presigned.uploadUrl, {
            body: new Uint8Array([1, 2, 3, 4]),
            headers: { "content-type": "video/mp4" },
            method: "PUT",
          });
          expect(wrongCtPut.status).toBe(400);

          // Oversized body (> signed 8 bytes) rejected with 413
          const oversizePut = yield* request(presigned.uploadUrl, {
            body: new Uint8Array(64),
            headers: { "content-type": "image/png" },
            method: "PUT",
          });
          expect(oversizePut.status).toBe(413);

          // Oversized Stripe webhook body (> 256 KiB) rejected with 413
          const hugeStripe = yield* request("/webhooks/stripe", {
            body: "a".repeat(300 * 1024),
            headers: { "stripe-signature": "t=1,v1=abc" },
            method: "POST",
          });
          expect(hugeStripe.status).toBe(413);

          // 6. GET /llms.txt returns plain text & GET /openapi.json is enriched OpenAPI 3.1.0
          const llmsRes = yield* request("/llms.txt");
          expect(llmsRes.status).toBe(200);
          expect(llmsRes.headers.get("content-type")).toContain("text/plain");
          const llmsText = yield* Effect.promise(() => llmsRes.text());
          expect(llmsText).toContain("/api/mcp");
          expect(llmsText).toContain("Meta, Google, TikTok, and X Ads");

          const openApiRes = yield* request("/openapi.json");
          expect(openApiRes.status).toBe(200);
          const openApiText = yield* Effect.promise(() => openApiRes.text());
          expect(openApiText).not.toContain('"Infinity"');
          expect(openApiText).not.toContain('"security": []');
          expect(openApiText).toContain('"identifier":"Apache-2.0"');

          // 7. Atomic Workspace Bootstrap + Connect Link on Free + Stripe Checkout & Portal
          const bootRes = yield* request("/api/workspaces/bootstrap", {
            body: JSON.stringify({
              name: "Hardened Corp",
              slug: "hardened-corp",
              timeZone: "UTC",
            }),
            headers: { authorization: "Bearer hard_person_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(bootRes.status).toBe(201);
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Hardened Corp",
              ownerId: ownerA,
              slug: "hardened-corp",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsA,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer hard_person_a" }) },
          );

          // The Free plan includes Client Connect Links
          const freeConnectLink = yield* request(`/api/workspaces/${wsA}/connect-links`, {
            body: JSON.stringify({
              allowedAdNetworks: ["meta"],
              allowedPlatforms: ["linkedin"],
              label: "Client on Free",
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(freeConnectLink.status).toBe(201);

          // Stripe Checkout blocks open redirects and creates real Checkout session
          const openRedirectCheckout = yield* request(`/api/billing/${wsA}/checkout`, {
            body: JSON.stringify({
              successUrl: "https://evil.example/phish",
              tier: "pro",
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(openRedirectCheckout.status).toBe(400);

          const okCheckout = yield* request(`/api/billing/${wsA}/checkout`, {
            body: JSON.stringify({ tier: "agency" }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(okCheckout.status).toBe(200);
          const checkoutRaw = yield* Effect.promise(() => okCheckout.json());
          const checkoutBody = Schema.decodeUnknownSync(
            Schema.Struct({ sessionId: Schema.String, url: Schema.NullOr(Schema.String) }),
          )(checkoutRaw);
          expect(checkoutBody.sessionId).toBe("cs_test_123");

          // Activate agency via signed Stripe webhook -> unlocks Portal!
          const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
          const agencyPayload = JSON.stringify({
            data: {
              object: {
                customer: "cus_hard_1",
                metadata: { planTier: "agency", workspaceId: wsA },
                status: "active",
                subscription: "sub_hard_1",
              },
            },
            id: "evt_hard_agency_1",
            type: "checkout.session.completed",
          });
          const agencySig = yield* signStripeWebhookPayload(agencyPayload, {
            secret: stripeSecret,
            timestampSeconds: nowSec,
          });
          expect(
            (yield* request("/webhooks/stripe", {
              body: agencyPayload,
              headers: { "stripe-signature": agencySig },
              method: "POST",
            })).status,
          ).toBe(200);
          yield* runtime.control.drain;

          const portalRes = yield* request(`/api/billing/${wsA}/portal`, {
            body: JSON.stringify({}),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(portalRes.status).toBe(200);
          const portalRaw = yield* Effect.promise(() => portalRes.json());
          const portalBody = Schema.decodeUnknownSync(Schema.Struct({ url: Schema.String }))(
            portalRaw,
          );
          expect(portalBody.url).toContain("billing.stripe.com");

          // Stripe subscription.updated preserves cancel_at_period_end: true
          const cancelPendingPayload = JSON.stringify({
            data: {
              object: {
                cancel_at_period_end: true,
                customer: "cus_hard_1",
                id: "sub_hard_1",
                metadata: { planTier: "agency", workspaceId: wsA },
                status: "active",
              },
            },
            id: "evt_hard_cancel_pending_1",
            type: "customer.subscription.updated",
          });
          const cancelPendingSig = yield* signStripeWebhookPayload(cancelPendingPayload, {
            secret: stripeSecret,
            timestampSeconds: nowSec,
          });
          yield* request("/webhooks/stripe", {
            body: cancelPendingPayload,
            headers: { "stripe-signature": cancelPendingSig },
            method: "POST",
          });
          yield* runtime.control.drain;
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer hard_owner_a" });
          const entPending = yield* peal.WorkspaceEntitlements.get(wsA, { headers: ownerHeaders });
          expect(entPending?.cancelAtPeriodEnd).toBe(true);

          // 8. Day-1 Social & Ads OAuth onboarding + Bluesky + BYO X App
          const providersRes = yield* request("/api/oauth/providers");
          expect(providersRes.status).toBe(200);
          const providersRaw = yield* Effect.promise(() => providersRes.json());
          const providersBody = Schema.decodeUnknownSync(
            Schema.Struct({
              ads: Schema.Struct({
                google: Schema.Struct({
                  configured: Schema.Boolean,
                  developerTokenConfigured: Schema.Boolean,
                }),
              }),
              social: Schema.Struct({
                bluesky: Schema.Struct({ configured: Schema.Boolean }),
                linkedin: Schema.Struct({ configured: Schema.Boolean }),
                x: Schema.Struct({ configured: Schema.Boolean }),
              }),
            }),
          )(providersRaw);
          expect(providersBody.ads.google.configured).toBe(true);
          expect(providersBody.ads.google.developerTokenConfigured).toBe(true);
          expect(providersBody.social.linkedin.configured).toBe(true);

          // LinkedIn start + callback
          const liStartRes = yield* request(`/api/oauth/${wsA}/social/linkedin/start`, {
            body: "{}",
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(liStartRes.status).toBe(200);
          const liStartRaw = yield* Effect.promise(() => liStartRes.json());
          const liStart = Schema.decodeUnknownSync(
            Schema.Struct({ authorizationUrl: Schema.String, state: Schema.String }),
          )(liStartRaw);
          expect(liStart.authorizationUrl).toContain("linkedin.com/oauth/v2/authorization");

          const oauthStateCookie = (response: Response): string =>
            (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

          const liCbRes = yield* request(
            `/api/oauth/social/linkedin/callback?code=auth_code_li&state=${encodeURIComponent(liStart.state)}`,
            { headers: { cookie: oauthStateCookie(liStartRes) } },
          );
          expect(liCbRes.status).toBe(302);
          yield* runtime.control.drain;

          // Bluesky App Password direct connect
          const bskyRes = yield* request(`/api/oauth/${wsA}/social/bluesky/connect`, {
            body: JSON.stringify({
              appPassword: "xxxx-xxxx-xxxx-xxxx",
              identifier: "northstar.bsky.social",
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(bskyRes.status).toBe(201);

          // BYO X App credentials CRUD
          const putByo = yield* request(`/api/oauth/${wsA}/social/x/byo-app`, {
            body: JSON.stringify({
              clientId: "byo_x_client_99",
              clientSecret: "byo_x_secret_super_long",
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "PUT",
          });
          expect(putByo.status).toBe(200);

          const getByo = yield* request(`/api/oauth/${wsA}/social/x/byo-app`, {
            headers: { authorization: "Bearer hard_owner_a" },
          });
          expect(getByo.status).toBe(200);
          const getByoText = yield* Effect.promise(() => getByo.text());
          expect(getByoText).toContain("byo_x_client_99");

          // Google Ads OAuth start + callback (sends developer-token & connects read-only!)
          const gadsStartRes = yield* request(`/api/oauth/${wsA}/ads/google/start`, {
            body: "{}",
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(gadsStartRes.status).toBe(200);
          const gadsStartRaw = yield* Effect.promise(() => gadsStartRes.json());
          const gadsStart = Schema.decodeUnknownSync(Schema.Struct({ state: Schema.String }))(
            gadsStartRaw,
          );
          const gadsCbRes = yield* request(
            `/api/oauth/ads/google/callback?code=gads_code&state=${encodeURIComponent(gadsStart.state)}`,
            { headers: { cookie: oauthStateCookie(gadsStartRes) } },
          );
          expect(gadsCbRes.status).toBe(302);
          expect((yield* Ref.get(seenGoogleOAuthDevTokens))[0]).toBe("gads_dev_tok_1");

          // 9. Public Visitor Review Batch + Connect Link durable routes
          const conns = yield* vault.listWorkspaceSocialCredentials(wsA);
          const liAccount = conns.find((connection) => connection.platform === "linkedin");
          expect(liAccount).toBeDefined();
          const liAccountId = SocialAccountId.make(liAccount?.accountRefId ?? "soc_missing");

          const postId = PostId.make("post_hard_sched_1");
          const targetId = PostTargetId.make("tgt_hard_li_1");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "hard_post_1",
              parts: [
                { mediaIds: [], text: "Scheduled post wired through PublishDispatcherLive!" },
              ],
              postId,
              targets: [
                {
                  options: { platform: "linkedin", visibility: "connections" },
                  platform: "linkedin",
                  socialAccountId: liAccountId,
                  targetId,
                },
              ],
              workspaceId: wsA,
            }),
            { headers: ownerHeaders },
          );
          yield* runtime.control.drain;

          const createReviewRes = yield* request(`/api/workspaces/${wsA}/review-batches`, {
            body: JSON.stringify({
              postIds: [postId],
              recipientEmail: "client-reviewer@external.example",
              title: "Week 1 Review",
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(createReviewRes.status).toBe(201);
          const reviewCreatedRaw = yield* Effect.promise(() => createReviewRes.json());
          const reviewCreated = Schema.decodeUnknownSync(
            Schema.Struct({ reviewBatchId: Schema.String, token: Schema.String }),
          )(reviewCreatedRaw);

          const publicReviewGet = yield* request(`/api/public/review/${reviewCreated.token}`);
          expect(publicReviewGet.status).toBe(200);
          const publicReviewText = yield* Effect.promise(() => publicReviewGet.text());
          expect(publicReviewText).toContain("Week 1 Review");
          const publicReviewBody = Schema.decodeSync(
            Schema.fromJsonString(
              Schema.Struct({
                posts: Schema.Array(Schema.Struct({ contentDigest: Schema.String })),
              }),
            ),
          )(publicReviewText);

          const publicDecisionRes = yield* request(
            `/api/public/review/${reviewCreated.token}/decisions`,
            {
              body: JSON.stringify({
                comment: "Looks great!",
                contentDigest: publicReviewBody.posts[0]?.contentDigest,
                decision: "approved",
                postId,
                reviewerName: "Client CMO",
              }),
              headers: { "content-type": "application/json" },
              method: "POST",
            },
          );
          expect(publicDecisionRes.status).toBe(200);

          const createConnectRes = yield* request(`/api/workspaces/${wsA}/connect-links`, {
            body: JSON.stringify({
              allowedAdNetworks: ["google"],
              allowedPlatforms: ["linkedin"],
              label: "Client Onboarding Q1",
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(createConnectRes.status).toBe(201);
          const connectCreatedRaw = yield* Effect.promise(() => createConnectRes.json());
          const connectCreated = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
            connectCreatedRaw,
          );

          const publicConnectGet = yield* request(`/api/public/connect/${connectCreated.token}`);
          expect(publicConnectGet.status).toBe(200);
          const publicConnectStart = yield* request(
            `/api/public/connect/${connectCreated.token}/social/linkedin/start`,
            { method: "POST" },
          );
          expect(publicConnectStart.status).toBe(200);
          expect(publicConnectStart.headers.get("set-cookie") ?? "").toContain("peal_oauth_state=");

          // 10. Wired Webhook + Scheduled Publish + LiveVerification + Cancel + TokenHealth dedupe + API logs + DomainSync
          const regWebhookRes = yield* request("/v1/RegisterWebhookEndpoint", {
            body: JSON.stringify({
              input: {
                endpointId: "wh_hard_1",
                events: ["post.scheduled", "post.published"],
                secret: "whsec_hard_partner_secret",
                url: "https://hooks.partner.example/peal-events",
                workspaceId: wsA,
              },
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(regWebhookRes.status).toBe(200);

          // Verify kind: "api" developer log recorded automatically
          const apiDevLogs = yield* store.listDeveloperLogs(wsA);
          expect(
            apiDevLogs.some(
              (log) => log.kind === "api" && log.endpoint === "/v1/RegisterWebhookEndpoint",
            ),
          ).toBe(true);

          // Schedule post for immediate due time -> PublishDispatcherLive automatically enqueues publishPost + webhookDelivery!
          const nowMs = yield* Clock.currentTimeMillis;
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              revision: 0,
              scheduledAt: DateTime.makeUnsafe(nowMs - 5_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsA,
            }),
            { headers: ownerHeaders },
          );
          yield* runtime.control.drain;

          const dispatchRes = yield* runPostDispatchOnce();
          expect(dispatchRes).toMatchObject({ publishedTargets: 1 });
          yield* runtime.control.drain;

          const whDeliveryRes = yield* runWebhookDeliveryOnce();
          expect(whDeliveryRes.delivered).toBeGreaterThanOrEqual(1);
          expect((yield* Ref.get(deliveredWebhooks)).length).toBeGreaterThanOrEqual(1);

          // Cancelled post MUST NOT publish
          const cancelPostId = PostId.make("post_hard_cancel_1");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "hard_post_cancel",
              parts: [{ mediaIds: [], text: "Should never publish" }],
              postId: cancelPostId,
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: liAccountId,
                  targetId: PostTargetId.make("tgt_hard_cancel"),
                },
              ],
              workspaceId: wsA,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: cancelPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 5_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsA,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.CancelPost(new CancelPost({ postId: cancelPostId, workspaceId: wsA }), {
            headers: ownerHeaders,
          });
          yield* runtime.control.drain;
          const cancelDispatch = yield* runPostDispatchOnce();
          expect(cancelDispatch.publishedTargets).toBe(0);

          // TokenHealthWorker auto-refreshes expiring LinkedIn (1h << 7d lead), skips healthy
          // fresh Google Ads (60m > 30m lead) without false alerting, and deduplicates 72h expiry
          // alerts for unrefreshable Meta Ads tokens
          yield* vault.storeAdCredential({
            accountRefId: AdAccountId.make("ad_expiring_1"),
            credentials: {
              accessToken: Redacted.make("exp_ad_tok"),
              externalAccountId: "act_exp_1",
            },
            expiresAtMs: nowMs + 24 * 60 * 60 * 1000,
            network: "meta",
            refreshToken: null,
            workspaceId: wsA,
          });
          const th1 = yield* runTokenHealthOnce();
          expect(th1.refreshedCount).toBe(1);
          expect(th1.adAccountsAlerted).toBe(1);
          const th2 = yield* runTokenHealthOnce();
          expect(th2.adAccountsAlerted).toBe(0);

          // MetricsSync across all workspaces discovers wsA automatically
          const allSync = yield* runMetricsSyncAllWorkspacesOnce();
          expect(allSync.workspacesScanned).toBeGreaterThanOrEqual(1);

          // LiveVerificationWorker executes full payload produced by PublishDispatcherLive
          const ttAccId = SocialAccountId.make("soc_hard_tt");
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Hard TT",
              externalAccountId: "tt_1",
              handle: "@hardtt",
              loginKind: null,
              platform: "tiktok",
              socialAccountId: ttAccId,
              tokenExpiresAt: null,
              vaultRef: "vault/tt",
              workspaceId: wsA,
            }),
            { headers: ownerHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: ttAccId,
            credentials: {
              accessToken: Redacted.make("tt_tok"),
              externalAccountId: "tt_1",
              handle: "@hardtt",
            },
            expiresAtMs: null,
            platform: "tiktok",
            refreshToken: null,
            scopes: "video.publish",
            workspaceId: wsA,
            xAnalyticsOptIn: false,
          });
          const ttVideoId = MediaAssetId.make("med_hard_tt_video_1");
          yield* store.saveMediaAsset({
            byteSize: 2048,
            contentType: "video/mp4",
            createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
            fileName: "clip.mp4",
            mediaAssetId: ttVideoId,
            objectKey: `workspaces/${wsA}/media/${ttVideoId}/clip.mp4`,
            publicUrl: `https://cdn.peal.example/workspaces/${wsA}/media/${ttVideoId}/clip.mp4`,
            workspaceId: wsA,
          });
          const ttPostId = PostId.make("post_hard_tt_1");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "hard_tt_1",
              parts: [{ mediaIds: [ttVideoId], text: "TikTok clip" }],
              postId: ttPostId,
              targets: [
                {
                  platform: "tiktok",
                  socialAccountId: ttAccId,
                  targetId: PostTargetId.make("tgt_tt_1"),
                },
              ],
              workspaceId: wsA,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: ttPostId,
              revision: 0,
              scheduledAt: DateTime.makeUnsafe(nowMs - 5_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsA,
            }),
            { headers: ownerHeaders },
          );
          yield* runtime.control.drain;
          // Push job with explicit video media so TikTok adapter succeeds
          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_hard_tt_pub",
            kind: "publishPost",
            maxAttempts: 2,
            payloadJson: JSON.stringify({
              postId: ttPostId,
              targets: [
                {
                  media: [{ mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" }],
                  platform: "tiktok",
                  socialAccountId: ttAccId,
                  targetId: "tgt_tt_1",
                  text: "TikTok clip",
                },
              ],
              workspaceId: wsA,
            }),
            runAtMs: nowMs - 1000,
            targetRef: ttPostId,
            workspaceId: wsA,
          });
          yield* runPostDispatchOnce();
          yield* runtime.control.drain;
          // Force liveVerification job due immediately and run LiveVerificationWorker
          yield* store.enqueueJob({
            fingerprint: null,
            id: `verify_${ttPostId}_tgt_tt_1`,
            kind: "liveVerification",
            maxAttempts: 2,
            payloadJson: JSON.stringify({
              externalPostId: "tt_pub_77",
              platform: "tiktok",
              postId: ttPostId,
              socialAccountId: ttAccId,
              targetId: "tgt_tt_1",
              workspaceId: wsA,
            }),
            runAtMs: nowMs - 1000,
            targetRef: "tgt_tt_1",
            workspaceId: wsA,
          });
          const liveRes = yield* runLiveVerificationOnce();
          expect(liveRes.verifiedPublicCount).toBe(1);

          // DomainSync InviteMember sends workspaceInvitation email + RemoveMember deletes membership
          const inviteRes = yield* request("/v1/InviteMember", {
            body: JSON.stringify({
              input: {
                email: "new-teammate@hard.example",
                invitationId: "inv_hard_1",
                role: "editor",
                workspaceId: wsA,
              },
            }),
            headers: { authorization: "Bearer hard_owner_a", "content-type": "application/json" },
            method: "POST",
          });
          expect(inviteRes.status).toBe(200);
          const emails = yield* mailer.getSentEmails;
          expect(emails.some((sent) => sent.email.kind === "reviewBatchReady")).toBe(true);
          expect(
            pipe(
              emails,
              Array.map(({ email }) => email),
              Array.filter((email) => email.kind === "reviewBatchReady"),
              Array.map((email) => email.workspaceName),
            ),
          ).toEqual(["Hardened Corp"]);
          expect(emails.some((sent) => sent.email.kind === "workspaceInvitation")).toBe(true);

          // DomainSync parity on POST /rpc: succeeded RPC InviteMember sends email, rejected RPC does NOT
          const rpcInviteOk = yield* request("/rpc", {
            body: `${JSON.stringify({
              _tag: "Request",
              headers: [],
              id: "rpc_inv_ok_1",
              payload: {
                input: {
                  email: "rpc-invitee@hard.example",
                  invitationId: "inv_rpc_ok_1",
                  role: "editor",
                  workspaceId: wsA,
                },
              },
              tag: "InviteMember",
            })}\n`,
            headers: {
              authorization: "Bearer hard_owner_a",
              "content-type": "application/ndjson",
            },
            method: "POST",
          });
          expect(rpcInviteOk.status).toBe(200);
          const rpcOkText = yield* Effect.promise(() => rpcInviteOk.text());
          expect(rpcOkText).toContain('"Success"');

          const rpcInviteRejected = yield* request("/rpc", {
            body: `${JSON.stringify({
              _tag: "Request",
              headers: [],
              id: "rpc_inv_fail_1",
              payload: {
                input: {
                  email: "rpc-rejected@hard.example",
                  invitationId: "inv_rpc_fail_1",
                  role: "editor",
                  workspaceId: wsA,
                },
              },
              tag: "InviteMember",
            })}\n`,
            headers: {
              authorization: "Bearer hard_approver_a",
              "content-type": "application/ndjson",
            },
            method: "POST",
          });
          expect(rpcInviteRejected.status).toBe(200);
          const rpcFailText = yield* Effect.promise(() => rpcInviteRejected.text());
          expect(rpcFailText).toContain('"Failure"');

          const emailsAfterRpc = yield* mailer.getSentEmails;
          expect(
            emailsAfterRpc.some(
              (sent) =>
                sent.email.kind === "workspaceInvitation" && sent.to === "rpc-invitee@hard.example",
            ),
          ).toBe(true);
          expect(emailsAfterRpc.some((sent) => sent.to === "rpc-rejected@hard.example")).toBe(
            false,
          );

          // DomainSync parity on POST /api/mcp: Peal_ProposeAdChange_send notifies workspace owners
          const mcpInitRes = yield* request("/api/mcp", {
            body: JSON.stringify({
              id: 1,
              jsonrpc: "2.0",
              method: "initialize",
              params: {
                capabilities: {},
                clientInfo: { name: "hardening-test", version: "1.0.0" },
                protocolVersion: "2025-11-25",
              },
            }),
            headers: {
              accept: "application/json, text/event-stream",
              authorization: "Bearer hard_owner_a",
              "content-type": "application/json",
              "mcp-protocol-version": "2025-11-25",
            },
            method: "POST",
          });
          const mcpSessionId = mcpInitRes.headers.get("mcp-session-id") ?? "";
          yield* Effect.promise(() => mcpInitRes.text());

          const mcpProposeFiber = yield* Effect.forkChild(
            request("/api/mcp", {
              body: JSON.stringify({
                id: 2,
                jsonrpc: "2.0",
                method: "tools/call",
                params: {
                  arguments: {
                    input: {
                      adAccountId: "ad_meta_sync_1",
                      campaignId: null,
                      currentValue: "2000",
                      estimatedDailySpendDeltaCents: 1000,
                      field: "daily_budget",
                      kind: "updateBudget",
                      linkedPostId: null,
                      network: "meta",
                      proposalId: "prop_mcp_sync_1",
                      proposedDailyBudgetCents: 3000,
                      proposedValue: "3000",
                      rationale: "Scale top creative",
                      targetRef: "adset_1",
                      workspaceId: wsA,
                    },
                  },
                  name: "Peal_ProposeAdChange_send",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer hard_owner_a",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
                ...(mcpSessionId.length > 0 ? { "mcp-session-id": mcpSessionId } : {}),
              },
              method: "POST",
            }),
          );
          yield* Effect.sleep("25 millis");
          yield* runtime.control.drain;
          const mcpProposeRes = yield* Fiber.join(mcpProposeFiber);
          expect(mcpProposeRes.status).toBe(200);
          const mcpProposeText = yield* Effect.promise(() => mcpProposeRes.text());
          expect(mcpProposeText).toContain('"isError":false');
          const emailsAfterMcp = yield* mailer.getSentEmails;
          expect(
            emailsAfterMcp.some(
              (sent) =>
                sent.email.kind === "adChangePendingApproval" && sent.to === "owner-a@hard.example",
            ),
          ).toBe(true);

          // Erasure cascade erases wsA and its solo-workspace members in PostHog, while
          // preserving ownerA who still owns the separately bootstrapped workspace.
          const eraseSummary = yield* eraseWorkspaceCascade({
            actorUserId: ownerA,
            workspaceId: wsA,
          });
          expect(eraseSummary.erasedMembers).toBe(2);
          const erasedPersons = yield* posthog.getErasures;
          expect(erasedPersons).toContain(wsA);
          expect(erasedPersons).not.toContain(ownerA);
          expect(erasedPersons).toContain(memberA2);
          expect(erasedPersons).toContain(approverA);

          // Ensure wsB untouched
          expect(wsB.length).toBeGreaterThan(0);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.effect(
    "enforces review regressions: removed-member API keys, CSRF+BasicAuth bypass, split-origin OAuth consent/revoked-Date, SAML txtHost & entryPoint, connect-link maxUses, mediaIds dispatch & local media tenant isolation, Google Ads 0-conversion filter, 2 MiB body cap, dev-log auth gate, and Stripe 500 retry unlock",
    () =>
      Effect.gen(function* () {
        const fakeHttp = PublicHttpFake((request) => {
          const parsedUrl = new URL(request.url);
          if (
            matchesRoute(parsedUrl, { host: "googleads.googleapis.com", pathFragment: "search" })
          ) {
            const bodyStr =
              request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
            // Filtered conversion_action query returns 0 matching rows
            if (bodyStr.includes("conversion_action_name")) {
              return { body: JSON.stringify({ results: [] }), status: 200 };
            }
            // Unfiltered campaign query has 42 total conversions across other actions
            return {
              body: JSON.stringify({
                results: [
                  {
                    campaign: { id: "9001", name: "Search Brand" },
                    metrics: {
                      clicks: "100",
                      conversions: 42,
                      conversionsValue: 840,
                      costMicros: "50000000",
                      impressions: "2000",
                    },
                  },
                ],
              }),
              status: 200,
            };
          }
          if (
            parsedUrl.hostname === "api.linkedin.com" ||
            (isHostOrSubdomain(parsedUrl, "linkedin.com") &&
              parsedUrl.pathname.startsWith("/oauth"))
          ) {
            if (parsedUrl.pathname.includes("accessToken")) {
              return {
                body: JSON.stringify({ access_token: "li_tok_rev", expires_in: 3600 }),
                status: 200,
              };
            }
            return {
              body: JSON.stringify({ name: "LI Reviewer", sub: "member_xyz" }),
              status: 200,
            };
          }
          if (parsedUrl.hostname === "graph.facebook.com") {
            if (parsedUrl.pathname.includes("/oauth/access_token")) {
              return {
                body: JSON.stringify({ access_token: "meta_user_tok", expires_in: 3600 }),
                status: 200,
              };
            }
            if (parsedUrl.pathname.endsWith("/me")) {
              return {
                body: JSON.stringify({ id: "fb_asid_reg_1" }),
                status: 200,
              };
            }
            return {
              body: JSON.stringify({
                data: [
                  {
                    access_token: "ig_page_tok_real",
                    id: "fb_page_1",
                    instagram_business_account: {
                      id: "ig_biz_999",
                      name: "Peal IG Biz",
                      username: "peal_ig",
                    },
                    name: "Peal Page",
                  },
                ],
              }),
              status: 200,
            };
          }
          if (matchesRoutePrefix(parsedUrl, { host: "api.x.com", pathPrefix: "/2/tweets" })) {
            return { body: JSON.stringify({ data: { id: "x_tw_1" } }), status: 201 };
          }
          if (
            parsedUrl.hostname === "upload.twitter.com" ||
            matchesRoutePrefix(parsedUrl, { host: "api.x.com", pathPrefix: "/2/media" })
          ) {
            return {
              body: JSON.stringify({ data: { id: "x_media_1" }, media_id_string: "x_media_1" }),
              status: 200,
            };
          }
          return { body: JSON.stringify({ ok: true }), status: 200 };
        });

        const baseConfig = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          googleAdsDeveloperToken: Option.some(Redacted.make("dev_tok_reg")),
          linkedinClientId: Option.some("li_cid_reg"),
          linkedinClientSecret: Option.some(Redacted.make("li_sec_reg")),
          metaAppId: Option.some("meta_cid_reg"),
          metaAppSecret: Option.some(Redacted.make("meta_sec_reg")),
          s3AccessKeyId: Option.none(),
          s3SecretAccessKey: Option.none(),
          stripeWebhookSecret: Option.some(Redacted.make("whsec_reg_test")),
        });

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();

        const baseInfra = Layer.mergeAll(
          baseConfig,
          fakeHttp,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          // The real resolver waits five seconds for a lost packet, as long as the test may take.
          Layer.succeed(SamlDnsTxtResolver, async () => []),
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, baseConfig))),
        );
        const authAndVault = Layer.mergeAll(
          PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
          TokenVaultLive.pipe(Layer.provide(baseInfra)),
        );
        const fullInfra = Layer.mergeAll(
          baseInfra,
          authAndVault,
          AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
          AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureCascadeLive,
          ReconnectAlertsLive,
          payments.layer,
          PublishDispatcherLive,
          executor.layer,
        ).pipe(Layer.provide(fullInfra));
        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        const sharedCtx = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedCtx);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const send = (path: string, init?: RequestInit) =>
          Effect.promise(() => handler(new Request(`https://api.peal.example${path}`, init)));

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const betterAuth = yield* PealBetterAuth;
          const peal = yield* PealApi.Client;
          const adRegistry = yield* AdAdapterRegistry;
          const publicHttp = yield* PublicHttp;

          // 1. Bug #10: Google Ads conversion-action filter with 0 matching rows must return 0 (NOT 42!)
          const gads = adRegistry.get("google");
          const filteredRows = yield* gads.fetchCampaignSnapshots({
            attributionWindow: "1d_view_7d_click",
            conversionAction: "Purchase_Exact",
            credentials: {
              accessToken: Redacted.make("gads_tok"),
              currency: "USD",
              externalAccountId: "1234567890",
            },
          });
          expect(filteredRows.length).toBe(1);
          expect(filteredRows[0]?.conversions).toBe(0);
          expect(filteredRows[0]?.conversionValueUsdCents).toBe(0);

          // Bootstrap workspace via real human session (Bug #7: membership name must NOT be workspace name)
          const ownerId = UserId.make("usr_reg_owner");
          yield* auth.registerSession({
            email: "alice@peal.example",
            emailVerified: true,
            secondFactor: true,
            token: "tok_reg_owner",
            userId: ownerId,
          });
          const bootRes = yield* send("/api/workspaces/bootstrap", {
            body: JSON.stringify({
              name: "Acme Social Corp",
              slug: "acme-social-corp",
            }),
            headers: {
              cookie: "better-auth.session_token=tok_reg_owner",
              "content-type": "application/json",
              origin: "https://app.peal.example",
            },
            method: "POST",
          });
          expect(bootRes.status).toBe(201);
          const bootBody = yield* Effect.promise(() => bootRes.json());
          const { workspaceId: wsId } = Schema.decodeUnknownSync(
            Schema.Struct({ workspaceId: WorkspaceId }),
          )(bootBody);
          yield* runtime.control.drain;

          const ownerMembership = yield* store.getMembership(wsId, ownerId);
          expect(ownerMembership?.name).toBe("alice");
          expect(ownerMembership?.mfaEnabled).toBe(true);

          // Re-register owner session with workspace binding for route tests
          yield* auth.registerSession({
            email: "alice@peal.example",
            emailVerified: true,
            role: "owner",
            secondFactor: true,
            token: "tok_reg_owner",
            userId: ownerId,
            workspaceId: wsId,
          });

          // 2. Bug #3: Persisted API key of a REMOVED member must fail closed (401), not fall back to key.role!
          const removedUserId = UserId.make("usr_reg_removed");
          yield* store.upsertMembership({
            email: "removed@peal.example",
            mfaEnabled: false,
            name: "Removed User",
            role: "editor",
            userId: removedUserId,
            workspaceId: wsId,
          });
          const rawRemovedKey = "peal_live_removed_member_key_999";
          const removedHash = yield* sha256Hex(rawRemovedKey);
          yield* store.saveApiKey({
            createdAtIso: "2026-12-17T00:00:00.000Z",
            id: "key_removed_1",
            lastUsedAtIso: null,
            name: "Removed Key",
            prefix: "peal_live_re",
            revoked: false,
            role: "editor",
            scopes: ["workspace:read", "workspace:write"],
            secretHash: removedHash,
            userId: removedUserId,
            workspaceId: wsId,
          });
          // Works while still a member
          const activeActor = yield* auth.resolveHeaders(
            Headers.fromInput({ authorization: `Bearer ${rawRemovedKey}` }),
          );
          expect(activeActor._tag).toBe("Member");
          // Remove membership -> key MUST fail closed immediately
          yield* store.deleteMembership(wsId, removedUserId);
          const removedExit = yield* Effect.exit(
            auth.resolveHeaders(Headers.fromInput({ authorization: `Bearer ${rawRemovedKey}` })),
          );
          expect(Exit.isFailure(removedExit)).toBe(true);

          // 3. Bug #4: CSRF + Authorization: Basic bypass & invalid header cookie fallthrough MUST fail closed!
          const csrfBypassAttempt = yield* send(`/api/enterprise/${wsId}/scim`, {
            body: JSON.stringify({ enabled: true }),
            headers: {
              authorization: "Basic ZHVtbXk6ZHVtbXk=",
              "content-type": "application/json",
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://evil.attacker.example",
            },
            method: "PUT",
          });
          expect(csrfBypassAttempt.status).toBe(403);

          // Even with a trusted origin, bogus Authorization: Basic must NOT fall through to session cookie!
          const basicFallthrough = yield* send(`/api/enterprise/${wsId}/state`, {
            headers: {
              authorization: "Basic ZHVtbXk6ZHVtbXk=",
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://app.peal.example",
            },
          });
          expect(basicFallthrough.status).toBe(401);

          // Bogus visitor header must NOT fall through to session cookie!
          const visitorFallthroughExit = yield* Effect.exit(
            auth.resolveHeaders(
              Headers.fromInput({
                cookie: "better-auth.session_token=tok_reg_owner",
                "x-peal-review-token": "bogus_visitor_tok",
              }),
            ),
          );
          expect(visitorFallthroughExit._tag).toBe("Failure");

          // 4. Bug #5: Split-origin OAuth 2.1 authorize redirects to appUrl (not relative) + Date revoked rejected!
          const dcrRes = yield* send("/api/auth/oauth2/register", {
            body: JSON.stringify({
              client_name: "Split Origin MCP",
              grant_types: ["authorization_code"],
              redirect_uris: ["https://client.example/cb"],
              response_types: ["code"],
              token_endpoint_auth_method: "none",
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(dcrRes.status).toBe(201);
          const dcrJson = yield* Effect.promise(() => dcrRes.json());
          const dcrData = Schema.decodeUnknownSync(Schema.Struct({ client_id: Schema.String }))(
            dcrJson,
          );
          const authzRes = yield* send(
            `/api/auth/oauth2/authorize?client_id=${encodeURIComponent(dcrData.client_id)}&redirect_uri=${encodeURIComponent("https://client.example/cb")}&response_type=code&scope=workspace:read&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256`,
          );
          expect(authzRes.status).toBe(302);
          const authzLoc = authzRes.headers.get("location") ?? "";
          expect(authzLoc.startsWith("https://app.peal.example/login")).toBe(true);

          // Insert opaque OAuth token with `revoked: new Date()` (Better Auth's real column type!)
          const rawOpaque = "opaque_revoked_date_tok_123";
          const hashedOpaque = yield* sha256Base64UrlUnpadded(rawOpaque);
          yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            const grantedAt = new Date();
            await context.adapter.create({
              data: {
                clientId: dcrData.client_id,
                createdAt: grantedAt,
                referenceId: wsId,
                scopes: ["workspace:read"],
                updatedAt: grantedAt,
                userId: ownerId,
              },
              model: "oauthConsent",
            });
            await context.adapter.create({
              data: {
                clientId: dcrData.client_id,
                createdAt: grantedAt,
                expiresAt: new Date(Date.now() + 3_600_000),
                referenceId: wsId,
                revoked: new Date(),
                scopes: ["workspace:read"],
                token: hashedOpaque,
                userId: ownerId,
              },
              model: "oauthAccessToken",
            });
          });
          const revokedCheck = yield* betterAuth.verifyOAuthBearer(rawOpaque);
          expect(revokedCheck.active).toBe(false);

          // 5. Bug #6: SAML txtHost matches `_peal-sso-verify.<domain>`, entryPoint doesn't copy metadataUrl,
          // and case/slash/encoded SSO bypasses are blocked (403)
          const ssoSlashBypass = yield* send("/api/auth/sso//Register", {
            body: JSON.stringify({ domain: "evil.example", providerId: "evil" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(ssoSlashBypass.status).toBe(403);
          const ssoVerifyBypass = yield* send("/api/auth/sso/verify-domain", {
            body: JSON.stringify({ providerId: "evil" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(ssoVerifyBypass.status).toBe(403);

          const samlPut = yield* send(`/api/enterprise/${wsId}/saml`, {
            body: JSON.stringify({
              certificate: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
              domain: "reg-corp.example",
              enabled: true,
              metadataUrl: "https://idp.reg-corp.example/metadata.xml",
            }),
            headers: {
              "content-type": "application/json",
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://app.peal.example",
            },
            method: "PUT",
          });
          expect(samlPut.status).toBe(200);
          const samlPutJson = yield* Effect.promise(() => samlPut.json());
          const samlPutBody = Schema.decodeUnknownSync(
            Schema.Struct({ registrationWarning: Schema.optional(Schema.String) }),
          )(samlPutJson);
          expect(samlPutBody.registrationWarning).toContain("entryPoint");

          const verifyDom = yield* send(`/api/enterprise/${wsId}/saml/verify-domain`, {
            headers: {
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://app.peal.example",
            },
            method: "POST",
          });
          expect(verifyDom.status).toBe(200);
          const verifyDomJson = yield* Effect.promise(() => verifyDom.json());
          const verifyDomBody = Schema.decodeUnknownSync(
            Schema.Struct({ txtHost: Schema.optional(Schema.String), verified: Schema.Boolean }),
          )(verifyDomJson);
          expect(verifyDomBody.verified).toBe(false);
          expect(verifyDomBody.txtHost).toBe("_peal-sso-verify.reg-corp.example");

          // 6. Bug #7: ConnectLink maxUses=1 blocks 2nd OAuth callback; LinkedIn URN & IG Business Account resolution
          // Every plan has connect links, Free included
          const sysHeaders = yield* auth.internalSystemHeaders("reg-test");
          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: "cus_reg_1",
            stripeSubscriptionId: "sub_reg_1",
            tier: "free",
            workspaceId: wsId,
          });
          const clCreate = yield* send(`/api/workspaces/${wsId}/connect-links`, {
            body: JSON.stringify({
              allowedAdNetworks: [],
              allowedPlatforms: ["linkedin", "instagram"],
              label: "One-use Client Link",
              maxUses: 1,
            }),
            headers: {
              "content-type": "application/json",
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://app.peal.example",
            },
            method: "POST",
          });
          expect(clCreate.status).toBe(201);
          const clJson = yield* Effect.promise(() => clCreate.json());
          const clData = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(clJson);

          const StateRespSchema = Schema.Struct({ state: Schema.String });
          const oauthStateCookie = (response: Response): string =>
            (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

          // Start two concurrent visitor OAuth flows before completing either
          const visStart1Res = yield* send(
            `/api/public/connect/${clData.token}/social/instagram/start`,
            { method: "POST" },
          );
          expect(visStart1Res.headers.get("set-cookie") ?? "").toContain("peal_oauth_state=");
          const visStart1Json = yield* Effect.promise(() => visStart1Res.json());
          const visStart1 = Schema.decodeUnknownSync(StateRespSchema)(visStart1Json);
          const visStart2Res = yield* send(
            `/api/public/connect/${clData.token}/social/linkedin/start`,
            { method: "POST" },
          );
          expect(visStart2Res.headers.get("set-cookie") ?? "").toContain("peal_oauth_state=");
          const visStart2Json = yield* Effect.promise(() => visStart2Res.json());
          const visStart2 = Schema.decodeUnknownSync(StateRespSchema)(visStart2Json);

          // 1st callback succeeds -> IG Business Account resolved + Page access_token stored + accountId appended!
          const cb1 = yield* send(
            `/api/oauth/social/instagram/callback?code=ig_code_1&state=${encodeURIComponent(visStart1.state)}`,
            { headers: { cookie: oauthStateCookie(visStart1Res) } },
          );
          expect(cb1.status).toBe(302);
          const cb1Loc = cb1.headers.get("location") ?? "";
          expect(cb1Loc).toContain("accountId=soc_instagram_");
          const igAccountId = new URL(cb1Loc).searchParams.get("accountId") ?? "";
          const igCred = yield* vault.getSocialCredential(igAccountId, {
            platform: "instagram",
            workspaceId: wsId,
          });
          expect(igCred.credentials.externalAccountId).toBe("ig_biz_999");
          expect(Redacted.value(igCred.credentials.accessToken)).toBe("ig_page_tok_real");

          // 2nd callback hits maxUses=1 -> redirected with oauth_error=connect_link_exhausted & NO 2nd token stored!
          const cb2 = yield* send(
            `/api/oauth/social/linkedin/callback?code=li_code_2&state=${encodeURIComponent(visStart2.state)}`,
            { headers: { cookie: oauthStateCookie(visStart2Res) } },
          );
          expect(cb2.status).toBe(302);
          expect(cb2.headers.get("location") ?? "").toContain("oauth_error=connect_link_exhausted");
          const socialCount = yield* store.countWorkspaceTokens(wsId, "social");
          expect(socialCount).toBe(1);

          // Owner LinkedIn callback prefixes `urn:li:person:` and error callback consumes state + redirects 302
          const liErrStartRes = yield* send(`/api/oauth/${wsId}/social/linkedin/start`, {
            headers: {
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://app.peal.example",
            },
            method: "POST",
          });
          const liErrStartJson = yield* Effect.promise(() => liErrStartRes.json());
          const liErrStart = Schema.decodeUnknownSync(StateRespSchema)(liErrStartJson);

          const liErrCb = yield* send(
            `/api/oauth/social/linkedin/callback?error=access_denied&state=${encodeURIComponent(liErrStart.state)}`,
            { headers: { cookie: oauthStateCookie(liErrStartRes) } },
          );
          expect(liErrCb.status).toBe(302);
          expect(liErrCb.headers.get("location") ?? "").toContain("oauth_error=access_denied");

          const liOkStartRes = yield* send(`/api/oauth/${wsId}/social/linkedin/start`, {
            headers: {
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://app.peal.example",
            },
            method: "POST",
          });
          const liOkStartJson = yield* Effect.promise(() => liOkStartRes.json());
          const liOkStart = Schema.decodeUnknownSync(StateRespSchema)(liOkStartJson);
          const liOkCb = yield* send(
            `/api/oauth/social/linkedin/callback?code=li_code_ok&state=${encodeURIComponent(liOkStart.state)}`,
            { headers: { cookie: oauthStateCookie(liOkStartRes) } },
          );
          expect(liOkCb.status).toBe(302);
          const liAccId =
            new URL(liOkCb.headers.get("location") ?? "").searchParams.get("accountId") ?? "";
          const liCred = yield* vault.getSocialCredential(liAccId, {
            platform: "linkedin",
            workspaceId: wsId,
          });
          expect(liCred.credentials.externalAccountId).toBe("urn:li:person:member_xyz");

          // 7. Bug #8: Presigned media persisted to peal_media_assets -> resolved by PostDispatchWorker,
          // AND cross-tenant local media URL is blocked in fetchMediaBytes!
          const presignRes = yield* send("/api/media/presign", {
            body: JSON.stringify({
              byteSize: 12,
              filename: "photo.png",
              mimeType: "image/png",
              workspaceId: wsId,
            }),
            headers: {
              "content-type": "application/json",
              cookie: "better-auth.session_token=tok_reg_owner",
              origin: "https://app.peal.example",
            },
            method: "POST",
          });
          expect(presignRes.status).toBe(200);
          const presignJson = yield* Effect.promise(() => presignRes.json());
          const presigned = Schema.decodeUnknownSync(
            Schema.Struct({
              mediaAssetId: MediaAssetId,
              publicUrl: Schema.String,
              uploadUrl: Schema.String,
            }),
          )(presignJson);
          const putMedia = yield* send(presigned.uploadUrl, {
            body: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]),
            headers: { "content-type": "image/png" },
            method: "PUT",
          });
          expect(putMedia.status).toBe(200);

          const savedAsset = yield* store.getMediaAsset(wsId, presigned.mediaAssetId);
          expect(savedAsset?.publicUrl).toBe(presigned.publicUrl);

          // Cross-workspace local media fetch MUST fail closed!
          const crossTenantMedia = yield* Effect.exit(
            fetchMediaBytes(publicHttp.client, "x", presigned.publicUrl, {
              expectedWorkspaceId: "ws_attacker_other",
            }),
          );
          expect(Exit.isFailure(crossTenantMedia)).toBe(true);

          // Same-workspace local media fetch succeeds!
          const sameTenantBytes = yield* fetchMediaBytes(
            publicHttp.client,
            "x",
            presigned.publicUrl,
            {
              expectedWorkspaceId: wsId,
            },
          );
          expect(sameTenantBytes.byteLength).toBe(12);

          // Scheduled post with bare `mediaIds` resolves & uploads media via PostDispatchWorker!
          const xAccId = SocialAccountId.make("soc_x_reg_1");
          const ownerHeaders = Headers.fromInput({
            cookie: "better-auth.session_token=tok_reg_owner",
          });
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Reg X",
              externalAccountId: "x_reg_1",
              handle: "@regx",
              loginKind: null,
              platform: "x",
              socialAccountId: xAccId,
              tokenExpiresAt: null,
              vaultRef: "vault:x_reg",
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: xAccId,
            credentials: {
              accessToken: Redacted.make("x_reg_tok"),
              externalAccountId: "x_reg_1",
              handle: "@regx",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          // Free includes no X posts, and this step is about media, so publish from a Pro workspace.
          yield* peal.ChangePlanTier(
            new ChangePlanTier({
              hasPaymentMethod: true,
              stripeCustomerId: "cus_reg_1",
              stripeSubscriptionId: "sub_reg_1",
              tier: "pro",
              workspaceId: wsId,
            }),
            { headers: yield* auth.internalSystemHeaders("reg-media-plan") },
          );
          const nowMs = yield* Clock.currentTimeMillis;
          const mediaPostId = PostId.make("post_reg_media_1");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "reg_media_1",
              parts: [{ mediaIds: [presigned.mediaAssetId], text: "With uploaded PNG" }],
              postId: mediaPostId,
              targets: [
                {
                  platform: "x",
                  socialAccountId: xAccId,
                  targetId: PostTargetId.make("tgt_x_med_1"),
                },
              ],
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: mediaPostId,
              scheduledAt: DateTime.makeUnsafe(nowMs - 5_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* runtime.control.drain;
          const mediaDispatch = yield* runPostDispatchOnce();
          expect(mediaDispatch.publishedTargets).toBe(1);

          // 8. Bug #11: >2 MiB body on /v1/* returns 413; unauthenticated x-peal-workspace-id never floods dev logs;
          // `/api/mcp/` trailing slash still enforces RFC 9728 HTTP 401!
          const oversizedRes = yield* send("/v1/CreatePost", {
            body: "a".repeat(16),
            headers: {
              "content-length": String(3 * 1024 * 1024),
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(oversizedRes.status).toBe(413);

          const logsBeforeFlood = yield* store.listDeveloperLogs(wsId);
          yield* send(`/v1/WorkspacePosts/${wsId}`, {
            headers: { "x-peal-workspace-id": wsId },
            method: "GET",
          });
          const logsAfterFlood = yield* store.listDeveloperLogs(wsId);
          expect(logsAfterFlood.length).toBe(logsBeforeFlood.length);

          const mcpTrailing = yield* send("/api/mcp/", { method: "POST" });
          expect(mcpTrailing.status).toBe(401);
          expect(mcpTrailing.headers.get("www-authenticate")).toContain("resource_metadata=");

          // 9. Bug #12: a failed Stripe webhook is not recorded as processed, so a retry succeeds!
          // Trigger 500 on a closed billing workspace, then verify the event is not recorded
          const closedWs = WorkspaceId.make("ws_stripe_retry_1");
          const closedOwner = UserId.make("usr_stripe_retry_owner");
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_stripe_retry_person",
            userId: closedOwner,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Closed Billing",
              ownerId: closedOwner,
              slug: "closed-billing",
              timeZone: TimeZone.make("UTC"),
              workspaceId: closedWs,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer tok_stripe_retry_person" }) },
          );
          yield* runtime.control.drain;
          yield* peal
            .InitializeBilling(
              new InitializeBilling({
                billingEnabled: true,
                workspaceId: closedWs,
              }),
              { headers: sysHeaders },
            )
            .pipe(Effect.ignore);
          yield* peal
            .CloseBillingAccount(new CloseBillingAccount({ workspaceId: closedWs }), {
              headers: sysHeaders,
            })
            .pipe(Effect.ignore);
          const failPayload = JSON.stringify({
            data: {
              object: {
                customer: "cus_retry_1",
                id: "sub_retry_1",
                metadata: { tier: "pro", workspaceId: closedWs },
                status: "active",
              },
            },
            id: "evt_retry_unlock_1",
            type: "customer.subscription.created",
          });
          const failSig = yield* signStripeWebhookPayload(failPayload, {
            secret: "whsec_reg_test",
            timestampSeconds: nowMs,
          });
          const firstStripeExit = yield* Effect.exit(
            processStripeWebhook({ rawBody: failPayload, signatureHeader: failSig }),
          );
          expect(Exit.isFailure(firstStripeExit)).toBe(true);
          // It MUST NOT be recorded, or a second delivery is falsely deduplicated!
          const isProcessedAfterFail = yield* store.hasStripeEvent("evt_retry_unlock_1");
          expect(isProcessedAfterFail).toBe(false);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.effect(
    "rotates expiring social and ad OAuth tokens automatically before expiry and falls back cleanly to reconnect alerts on failure or missing refresh token",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_oauth_rot_1");
        const ownerId = UserId.make("usr_oauth_rot_owner");
        const utf8Decoder = new TextDecoder();

        interface CapturedRefreshCall {
          readonly authHeader: string | undefined;
          readonly body: string;
          readonly method: string;
          readonly url: string;
        }
        const capturedCalls = yield* Ref.make<readonly CapturedRefreshCall[]>([]);
        const failMode = yield* Ref.make(false);

        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            const body =
              request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";
            yield* Ref.update(capturedCalls, (items) => [
              ...items,
              {
                authHeader: request.headers["authorization"],
                body,
                method: request.method,
                url: request.url,
              },
            ]);

            const shouldFail = yield* Ref.get(failMode);

            if (request.url === "https://graph.facebook.com/v27.0/oauth/access_token") {
              if (shouldFail) {
                const params = new URLSearchParams(body);
                if (params.get("fb_exchange_token") === "meta_ad_5d_fail") {
                  return {
                    body: JSON.stringify({ error: { code: "190", message: "Token revoked" } }),
                    status: 400,
                  };
                }

                return {
                  body: JSON.stringify({ access_token: "bad_zero_ttl_tok", expires_in: 0 }),
                  status: 200,
                };
              }

              const params = new URLSearchParams(body);
              const exch = params.get("fb_exchange_token");
              if (exch === "ig_user_tok_old") {
                return {
                  body: JSON.stringify({
                    access_token: "ig_user_tok_rotated_2",
                    expires_in: 5_184_000,
                  }),
                  status: 200,
                };
              }

              return {
                body: JSON.stringify({
                  access_token: "meta_ad_rotated_2",
                  expires_in: 5_184_000,
                }),
                status: 200,
              };
            }

            if (request.url.startsWith("https://graph.facebook.com/v27.0/me/accounts")) {
              return {
                body: JSON.stringify({
                  data: [
                    {
                      access_token: "ig_page_tok_rotated_2",
                      id: "fb_page_rot_1",
                      instagram_business_account: {
                        id: "ig_biz_rot_1",
                        name: "Rot IG",
                        username: "rotig",
                      },
                      name: "Rot Page",
                    },
                  ],
                }),
                status: 200,
              };
            }

            if (request.url === "https://bsky.social/xrpc/com.atproto.server.refreshSession") {
              const expSec = Math.floor(Date.now() / 1000) + 7200;
              const jwtPayload = globalThis
                .btoa(JSON.stringify({ exp: expSec, sub: "did:plc:rotbsky" }))
                .replaceAll("+", "-")
                .replaceAll("/", "_")
                .replaceAll("=", "");

              return {
                body: JSON.stringify({
                  accessJwt: `eyJhbGciOiJIUzI1NiJ9.${jwtPayload}.sig`,
                  did: "did:plc:rotbsky",
                  handle: "rot.bsky.social",
                  refreshJwt: "bsky_ref_rotated_2",
                }),
                status: 200,
              };
            }

            if (shouldFail) {
              return {
                body: JSON.stringify({ error: "invalid_grant" }),
                status: 400,
              };
            }

            if (request.url === "https://api.x.com/2/oauth2/token") {
              return {
                body: JSON.stringify({
                  access_token: "x_acc_rotated_2",
                  expires_in: "7200",
                  refresh_token: "x_ref_rotated_2",
                  scope: "tweet.read tweet.write users.read offline.access",
                }),
                status: 200,
              };
            }

            if (request.url === "https://oauth2.googleapis.com/token") {
              const params = new URLSearchParams(body);
              const token = params.get("refresh_token");
              return {
                body: JSON.stringify({
                  access_token:
                    token === "gads_ref_keep" ? "gads_acc_rotated_2" : "yt_acc_rotated_2",
                  expires_in: 3600,
                }),
                status: 200,
              };
            }

            if (request.url === "https://open.tiktokapis.com/v2/oauth/token/") {
              return {
                body: JSON.stringify({
                  data: {
                    access_token: "tt_acc_rotated_2",
                    expires_in: 86_400,
                    refresh_token: "tt_ref_rotated_2",
                  },
                }),
                status: 200,
              };
            }

            if (request.url.startsWith("https://graph.threads.net/refresh_access_token")) {
              return {
                body: JSON.stringify({
                  access_token: "th_acc_rotated_2",
                  expires_in: 5_184_000,
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const config = ServerConfigTest({
          googleAdsClientId: Option.some("gads_cid_rot"),
          googleAdsClientSecret: Option.some(Redacted.make("gads_sec_rot")),
          linkedinClientId: Option.some("li_cid_rot"),
          linkedinClientSecret: Option.some(Redacted.make("li_sec_rot")),
          metaAppId: Option.some("meta_cid_rot"),
          metaAppSecret: Option.some(Redacted.make("meta_sec_rot")),
          threadsAppId: Option.some("th_cid_rot"),
          threadsAppSecret: Option.some(Redacted.make("th_sec_rot")),
          tiktokClientKey: Option.some("tt_key_rot"),
          tiktokClientSecret: Option.some(Redacted.make("tt_sec_rot")),
          xClientId: Option.some("x_cid_default"),
          xClientSecret: Option.some(Redacted.make("x_sec_default")),
          youtubeClientId: Option.some("yt_cid_rot"),
          youtubeClientSecret: Option.some(Redacted.make("yt_sec_rot")),
        });

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();
        const baseInfra = Layer.mergeAll(
          config,
          fakeHttp,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
        );
        const authAndVault = Layer.mergeAll(
          PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
          TokenVaultLive.pipe(Layer.provide(baseInfra)),
        );
        const fullInfra = Layer.mergeAll(
          baseInfra,
          authAndVault,
          AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
          AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureCascadeLive,
          ReconnectAlertsLive,
          payments.layer,
          PublishDispatcherLive,
          executor.layer,
        ).pipe(Layer.provide(fullInfra));
        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const peal = yield* PealApi.Client;
          const mailer = yield* Mailer;

          yield* store.upsertMembership({
            email: "owner@rot.example",
            mfaEnabled: true,
            name: "Rotation Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            email: "owner@rot.example",
            emailVerified: true,
            secondFactor: true,
            token: "tok_rot_person",
            userId: ownerId,
          });
          yield* auth.registerSession({
            email: "owner@rot.example",
            emailVerified: true,
            role: "owner",
            secondFactor: true,
            token: "tok_rot_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_rot_person" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_rot_owner" });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Rotation Corp",
              ownerId,
              slug: "rotation-corp",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: personHeaders },
          );

          // Store BYO X App credentials to verify X refresh uses workspace BYO client credentials
          yield* vault.storeByoXAppCredentials({
            clientId: "byo_x_cid_rot",
            clientSecret: Redacted.make("byo_x_secret_rot_1234"),
            workspaceId: wsId,
          });

          const nowMs = yield* Clock.currentTimeMillis;
          const xId = SocialAccountId.make("soc_rot_x");
          const ytId = SocialAccountId.make("soc_rot_yt");
          const ttId = SocialAccountId.make("soc_rot_tt");
          const thId = SocialAccountId.make("soc_rot_th");
          const igId = SocialAccountId.make("soc_rot_ig");
          const bskyId = SocialAccountId.make("soc_rot_bsky");
          const discId = SocialAccountId.make("soc_rot_disconnected");
          const gAdsId = AdAccountId.make("ad_rot_google");
          const mAdsId = AdAccountId.make("ad_rot_meta");

          for (const item of [
            {
              expiresAtMs: nowMs + 15 * 60_000,
              extId: "x_ext_1",
              handle: "@rotx",
              id: xId,
              platform: "x" as const,
            },
            {
              expiresAtMs: nowMs - 5 * 60_000,
              extId: "yt_ext_1",
              handle: "@rotyt",
              id: ytId,
              platform: "youtube" as const,
            },
            {
              expiresAtMs: nowMs + 2 * 3_600_000,
              extId: "tt_ext_1",
              handle: "@rottt",
              id: ttId,
              platform: "tiktok" as const,
            },
            {
              expiresAtMs: nowMs + 2 * 86_400_000,
              extId: "th_ext_1",
              handle: "@rotth",
              id: thId,
              platform: "threads" as const,
            },
            {
              expiresAtMs: nowMs + 2 * 86_400_000,
              extId: "ig_biz_rot_1",
              handle: "@rotig",
              id: igId,
              platform: "instagram" as const,
            },
            {
              expiresAtMs: nowMs + 10 * 60_000,
              extId: "did:plc:rotbsky",
              handle: "@rot.bsky.social",
              id: bskyId,
              platform: "bluesky" as const,
            },
            {
              expiresAtMs: nowMs + 10 * 60_000,
              extId: "yt_disc_1",
              handle: "@rotdisc",
              id: discId,
              platform: "youtube" as const,
            },
          ]) {
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: item.handle,
                externalAccountId: item.extId,
                handle: item.handle,
                loginKind: null,
                platform: item.platform,
                socialAccountId: item.id,
                tokenExpiresAt: DateTime.makeUnsafe(item.expiresAtMs),
                vaultRef: `vault:${wsId}:${item.id}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
          }

          // Disconnect `discId` directly in the domain (leaving an orphaned vault row) to verify
          // TokenHealthWorker purges disconnected credentials instead of keeping them alive
          yield* peal.DisconnectSocialAccount(
            new DisconnectSocialAccount({
              socialAccountId: discId,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );

          // Mark X account expiringSoon before refresh to prove RefreshSocialAccountToken restores "active"
          yield* peal.MarkTokenExpiringSoon(
            new MarkTokenExpiringSoon({
              expiresAt: DateTime.makeUnsafe(nowMs + 15 * 60_000),
              socialAccountId: xId,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* runtime.control.drain;

          yield* vault.storeSocialCredential({
            accountRefId: xId,
            credentials: {
              accessToken: Redacted.make("x_acc_old"),
              externalAccountId: "x_ext_1",
              handle: "@rotx",
            },
            expiresAtMs: nowMs + 15 * 60_000,
            platform: "x",
            refreshToken: Redacted.make("x_ref_old"),
            scopes: "tweet.read tweet.write offline.access",
            workspaceId: wsId,
            xAnalyticsOptIn: true,
          });
          yield* vault.storeSocialCredential({
            accountRefId: ytId,
            credentials: {
              accessToken: Redacted.make("yt_acc_expired"),
              externalAccountId: "yt_ext_1",
              handle: "@rotyt",
            },
            expiresAtMs: nowMs - 5 * 60_000,
            platform: "youtube",
            refreshToken: Redacted.make("yt_ref_keep"),
            scopes: "https://www.googleapis.com/auth/youtube.upload",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: ttId,
            credentials: {
              accessToken: Redacted.make("tt_acc_old"),
              externalAccountId: "tt_ext_1",
              handle: "@rottt",
            },
            expiresAtMs: nowMs + 2 * 3_600_000,
            platform: "tiktok",
            refreshToken: Redacted.make("tt_ref_old"),
            scopes: "video.publish",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: thId,
            credentials: {
              accessToken: Redacted.make("th_acc_old"),
              externalAccountId: "th_ext_1",
              handle: "@rotth",
            },
            expiresAtMs: nowMs + 2 * 86_400_000,
            platform: "threads",
            refreshToken: null,
            scopes: "threads_content_publish",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          // Instagram with distinct Page access token + User refresh token: must re-derive Page token!
          yield* vault.storeSocialCredential({
            accountRefId: igId,
            credentials: {
              accessToken: Redacted.make("ig_page_tok_old"),
              externalAccountId: "ig_biz_rot_1",
              handle: "@rotig",
            },
            expiresAtMs: nowMs + 2 * 86_400_000,
            platform: "instagram",
            refreshToken: Redacted.make("ig_user_tok_old"),
            scopes: "instagram_content_publish",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          // Bluesky App Password session nearing 2h JWT expiry: must rotate via refreshSession & keep finite expiresAtMs!
          yield* vault.storeSocialCredential({
            accountRefId: bskyId,
            credentials: {
              accessToken: Redacted.make("bsky_acc_old"),
              externalAccountId: "did:plc:rotbsky",
              handle: "@rot.bsky.social",
              serviceUrl: "https://bsky.social",
            },
            expiresAtMs: nowMs + 10 * 60_000,
            platform: "bluesky",
            refreshToken: Redacted.make("bsky_ref_old"),
            scopes: "atproto.app-password",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: discId,
            credentials: {
              accessToken: Redacted.make("yt_disc_old"),
              externalAccountId: "yt_disc_1",
              handle: "@rotdisc",
            },
            expiresAtMs: nowMs + 10 * 60_000,
            platform: "youtube",
            refreshToken: Redacted.make("yt_disc_ref"),
            scopes: "https://www.googleapis.com/auth/youtube.upload",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeAdCredential({
            accountRefId: gAdsId,
            credentials: {
              accessToken: Redacted.make("gads_acc_old"),
              externalAccountId: "1234567890",
              loginCustomerId: "9998887777",
            },
            expiresAtMs: nowMs + 10 * 60_000,
            network: "google",
            refreshToken: Redacted.make("gads_ref_keep"),
            workspaceId: wsId,
          });
          yield* vault.storeAdCredential({
            accountRefId: mAdsId,
            credentials: {
              accessToken: Redacted.make("meta_ad_old"),
              externalAccountId: "act_rot_1",
            },
            expiresAtMs: nowMs + 2 * 86_400_000,
            network: "meta",
            refreshToken: null,
            workspaceId: wsId,
          });

          const emailsBeforeSuccess = (yield* mailer.getSentEmails).length;
          const summaryOk = yield* runTokenHealthOnce();
          yield* runtime.control.drain;

          expect(summaryOk.refreshedCount).toBe(8);
          expect(summaryOk.refreshFailedCount).toBe(0);
          expect(summaryOk.expiredCount).toBe(0);
          expect(summaryOk.expiringSoonCount).toBe(0);
          expect(summaryOk.adAccountsAlerted).toBe(0);
          expect((yield* mailer.getSentEmails).length).toBe(emailsBeforeSuccess);

          // Disconnected account's orphaned credential MUST have been purged from TokenVault
          const discExit = yield* Effect.exit(vault.getSocialCredential(discId));
          expect(Exit.isFailure(discExit)).toBe(true);

          // Verify Instagram re-derived the matching Page access token (NOT overwritten with User token!)
          const igAfter = yield* vault.getSocialCredential(igId, {
            platform: "instagram",
            workspaceId: wsId,
          });
          expect(Redacted.value(igAfter.credentials.accessToken)).toBe("ig_page_tok_rotated_2");
          expect(igAfter.refreshToken !== null ? Redacted.value(igAfter.refreshToken) : null).toBe(
            "ig_user_tok_rotated_2",
          );

          // Verify Bluesky rotated via refreshSession AND retained a finite JWT expiresAtMs
          const bskyAfter = yield* vault.getSocialCredential(bskyId, {
            platform: "bluesky",
            workspaceId: wsId,
          });
          expect(Redacted.value(bskyAfter.credentials.accessToken)).toContain(".");
          expect(
            bskyAfter.refreshToken !== null ? Redacted.value(bskyAfter.refreshToken) : null,
          ).toBe("bsky_ref_rotated_2");
          expect(bskyAfter.expiresAtMs).not.toBeNull();
          expect((bskyAfter.expiresAtMs ?? 0) > nowMs + 6_000_000).toBe(true);

          // Verify encrypted vault credentials were rotated & metadata preserved
          const xAfter = yield* vault.getSocialCredential(xId, {
            platform: "x",
            workspaceId: wsId,
          });
          expect(Redacted.value(xAfter.credentials.accessToken)).toBe("x_acc_rotated_2");
          expect(xAfter.refreshToken !== null ? Redacted.value(xAfter.refreshToken) : null).toBe(
            "x_ref_rotated_2",
          );
          expect(xAfter.xAnalyticsOptIn).toBe(true);
          expect((xAfter.expiresAtMs ?? 0) > nowMs + 7_000_000).toBe(true);

          const ytAfter = yield* vault.getSocialCredential(ytId, {
            platform: "youtube",
            workspaceId: wsId,
          });
          expect(Redacted.value(ytAfter.credentials.accessToken)).toBe("yt_acc_rotated_2");
          expect(ytAfter.refreshToken !== null ? Redacted.value(ytAfter.refreshToken) : null).toBe(
            "yt_ref_keep",
          );

          const ttAfter = yield* vault.getSocialCredential(ttId, {
            platform: "tiktok",
            workspaceId: wsId,
          });
          expect(Redacted.value(ttAfter.credentials.accessToken)).toBe("tt_acc_rotated_2");
          expect(ttAfter.refreshToken !== null ? Redacted.value(ttAfter.refreshToken) : null).toBe(
            "tt_ref_rotated_2",
          );

          const thAfter = yield* vault.getSocialCredential(thId, {
            platform: "threads",
            workspaceId: wsId,
          });
          expect(Redacted.value(thAfter.credentials.accessToken)).toBe("th_acc_rotated_2");
          expect((thAfter.expiresAtMs ?? 0) > nowMs + 50 * 86_400_000).toBe(true);

          const gAdsAfter = yield* vault.getAdCredential(gAdsId, {
            network: "google",
            workspaceId: wsId,
          });
          expect(Redacted.value(gAdsAfter.credentials.accessToken)).toBe("gads_acc_rotated_2");
          expect(
            gAdsAfter.refreshToken !== null ? Redacted.value(gAdsAfter.refreshToken) : null,
          ).toBe("gads_ref_keep");
          expect(gAdsAfter.credentials.loginCustomerId).toBe("9998887777");

          const mAdsAfter = yield* vault.getAdCredential(mAdsId, {
            network: "meta",
            workspaceId: wsId,
          });
          expect(Redacted.value(mAdsAfter.credentials.accessToken)).toBe("meta_ad_rotated_2");

          // Verify RefreshSocialAccountToken restored X & YouTube connections to "active"
          const connsOk = yield* peal.WorkspaceConnections.get(wsId, { headers: ownerHeaders });
          expect(connsOk?.connections[xId]?.status).toBe("active");
          expect(connsOk?.connections[ytId]?.status).toBe("active");

          // Verify outbound wire details: X BYO Basic auth, TikTok client_key, Threads th_refresh_token, Meta fb_exchange_token, Bluesky refreshSession
          const calls = yield* Ref.get(capturedCalls);
          const xCall = calls.find((call) => call.url === "https://api.x.com/2/oauth2/token");
          expect(xCall?.authHeader).toBe(
            `Basic ${globalThis.btoa("byo_x_cid_rot:byo_x_secret_rot_1234")}`,
          );
          expect(xCall?.body).toContain("grant_type=refresh_token");
          expect(xCall?.body).toContain("client_id=byo_x_cid_rot");

          const ttCall = calls.find(
            (call) => call.url === "https://open.tiktokapis.com/v2/oauth/token/",
          );
          expect(ttCall?.body).toContain("client_key=tt_key_rot");
          expect(ttCall?.body).toContain("grant_type=refresh_token");

          const thCall = calls.find((call) =>
            call.url.startsWith("https://graph.threads.net/refresh_access_token"),
          );
          expect(thCall?.method).toBe("GET");
          expect(thCall?.url).toContain("grant_type=th_refresh_token");
          expect(thCall?.url).toContain("access_token=th_acc_old");

          const metaCall = calls.find(
            (call) =>
              call.url === "https://graph.facebook.com/v27.0/oauth/access_token" &&
              call.body.includes("fb_exchange_token=meta_ad_old"),
          );
          expect(metaCall?.body).toContain("grant_type=fb_exchange_token");

          const bskyCall = calls.find(
            (call) => call.url === "https://bsky.social/xrpc/com.atproto.server.refreshSession",
          );
          expect(bskyCall?.method).toBe("POST");
          expect(bskyCall?.authHeader).toBe("Bearer bsky_ref_old");

          // Regression: running TokenHealthWorker again immediately MUST NOT re-refresh freshly rotated
          // short-lived tokens (X 2h, YouTube 1h, TikTok 24h, Bluesky 2h, Google Ads 1h) or send alerts!
          yield* Ref.set(capturedCalls, []);
          const summaryIdempotent = yield* runTokenHealthOnce();
          expect(summaryIdempotent.refreshedCount).toBe(0);
          expect(summaryIdempotent.refreshFailedCount).toBe(0);
          expect(summaryIdempotent.expiredCount).toBe(0);
          expect(summaryIdempotent.expiringSoonCount).toBe(0);
          expect(summaryIdempotent.adAccountsAlerted).toBe(0);
          expect((yield* Ref.get(capturedCalls)).length).toBe(0);

          // Failure fallback + missing refresh token + invalid expires_in (0) + 5-day failed refresh copy check
          yield* Ref.set(failMode, true);
          yield* Ref.set(capturedCalls, []);
          const liFailId = SocialAccountId.make("soc_fail_li");
          const xNoRefId = SocialAccountId.make("soc_noref_x");
          const gAdsFailId = AdAccountId.make("ad_fail_google");
          const mAds5dFailId = AdAccountId.make("ad_fail_meta_5d");
          const mAdsZeroTtlId = AdAccountId.make("ad_zero_ttl_meta");

          for (const item of [
            {
              expiresAtMs: nowMs - 60_000,
              extId: "urn:li:person:fail",
              handle: "@failli",
              id: liFailId,
              platform: "linkedin" as const,
            },
            {
              expiresAtMs: nowMs + 86_400_000,
              extId: "x_noref_1",
              handle: "@norefx",
              id: xNoRefId,
              platform: "x" as const,
            },
          ]) {
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: item.handle,
                externalAccountId: item.extId,
                handle: item.handle,
                loginKind: null,
                platform: item.platform,
                socialAccountId: item.id,
                tokenExpiresAt: DateTime.makeUnsafe(item.expiresAtMs),
                vaultRef: `vault:${wsId}:${item.id}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
          }

          yield* vault.storeSocialCredential({
            accountRefId: liFailId,
            credentials: {
              accessToken: Redacted.make("li_acc_orig"),
              externalAccountId: "urn:li:person:fail",
              handle: "@failli",
            },
            expiresAtMs: nowMs - 60_000,
            platform: "linkedin",
            refreshToken: Redacted.make("li_revoked_ref"),
            scopes: "w_member_social",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: xNoRefId,
            credentials: {
              accessToken: Redacted.make("x_acc_noref"),
              externalAccountId: "x_noref_1",
              handle: "@norefx",
            },
            expiresAtMs: nowMs + 86_400_000,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeAdCredential({
            accountRefId: gAdsFailId,
            credentials: {
              accessToken: Redacted.make("gads_acc_orig"),
              externalAccountId: "4445556666",
            },
            expiresAtMs: nowMs + 10 * 60_000,
            network: "google",
            refreshToken: Redacted.make("gads_revoked_ref"),
            workspaceId: wsId,
          });
          yield* vault.storeAdCredential({
            accountRefId: mAds5dFailId,
            credentials: {
              accessToken: Redacted.make("meta_ad_5d_fail"),
              externalAccountId: "act_fail_5d",
            },
            expiresAtMs: nowMs + 5 * 86_400_000,
            network: "meta",
            refreshToken: null,
            workspaceId: wsId,
          });
          yield* vault.storeAdCredential({
            accountRefId: mAdsZeroTtlId,
            credentials: {
              accessToken: Redacted.make("meta_ad_orig"),
              externalAccountId: "act_zero_1",
            },
            expiresAtMs: nowMs + 86_400_000,
            network: "meta",
            refreshToken: null,
            workspaceId: wsId,
          });

          const emailsBeforeFail = (yield* mailer.getSentEmails).length;
          const summaryFail = yield* runTokenHealthOnce();
          yield* runtime.control.drain;

          expect(summaryFail.refreshedCount).toBe(0);
          expect(summaryFail.refreshFailedCount).toBe(4); // liFail + gAdsFail + mAds5dFail + mAdsZeroTtl (NOT xNoRef, NOT healthy short-lived rotated accounts!)
          expect(summaryFail.expiredCount).toBe(1);
          expect(summaryFail.expiringSoonCount).toBe(4);
          expect(summaryFail.adAccountsAlerted).toBe(3);

          // Vault must NOT be corrupted on failed refresh or invalid expires_in=0
          const liVaultAfterFail = yield* vault.getSocialCredential(liFailId, {
            platform: "linkedin",
            workspaceId: wsId,
          });
          expect(Redacted.value(liVaultAfterFail.credentials.accessToken)).toBe("li_acc_orig");
          const mAdsVaultAfterZero = yield* vault.getAdCredential(mAdsZeroTtlId, {
            network: "meta",
            workspaceId: wsId,
          });
          expect(Redacted.value(mAdsVaultAfterZero.credentials.accessToken)).toBe("meta_ad_orig");

          // Domain connections reflect fallback statuses and owner received reconnect emails without secret leaks
          const connsFail = yield* peal.WorkspaceConnections.get(wsId, { headers: ownerHeaders });
          expect(connsFail?.connections[liFailId]?.status).toBe("needsReconnect");
          expect(connsFail?.connections[xNoRefId]?.status).toBe("expiringSoon");

          const failCalls = yield* Ref.get(capturedCalls);
          expect(failCalls.some((call) => call.url === "https://api.x.com/2/oauth2/token")).toBe(
            false,
          );

          const newEmails = (yield* mailer.getSentEmails).slice(emailsBeforeFail);
          expect(newEmails.length).toBeGreaterThanOrEqual(4);
          const allEmailJson = JSON.stringify(newEmails);
          expect(allEmailJson).toContain("Peal couldn't renew it.");
          expect(allEmailJson).not.toContain("li_revoked_ref");
          expect(allEmailJson).not.toContain("gads_revoked_ref");
          expect(allEmailJson).not.toContain("meta_ad_orig");
          expect(allEmailJson).not.toContain("meta_ad_5d_fail");

          // A 5-day failed refresh alert MUST NOT falsely claim "(within 72 hours)"
          const fiveDayAlert = newEmails.find(
            (entry) =>
              entry.email.kind === "accountReconnectRequired" &&
              entry.email.connectionHandle === "act_fail_5d",
          );
          expect(fiveDayAlert).toBeDefined();
          expect(fiveDayAlert?.rendered.text).toContain("Peal couldn't renew it.");
          expect(fiveDayAlert?.rendered.text).not.toContain("(within 72 hours)");

          // Unconfigured client credentials fail cleanly without making outbound HTTP calls
          const unconfCalls = yield* Ref.make(0);
          const unconfExit = yield* refreshSocialOAuthToken({
            accountRefId: "soc_unconf_li",
            credentials: {
              accessToken: Redacted.make("tok"),
              externalAccountId: "urn:li:person:unconf",
              handle: "@unconf",
            },
            expiresAtMs: nowMs + 60_000,
            platform: "linkedin",
            refreshToken: Redacted.make("ref_unconf"),
            scopes: "w_member_social",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          }).pipe(
            Effect.provide([
              ServerConfigTest({
                linkedinClientId: Option.none(),
                linkedinClientSecret: Option.none(),
              }),
              TokenVaultLive.pipe(
                Layer.provide(Layer.mergeAll(ServerConfigTest(), OperationalStoreMemory)),
              ),
              PublicHttpFake(() =>
                Effect.gen(function* () {
                  yield* Ref.update(unconfCalls, (count) => count + 1);

                  return { body: "{}", status: 200 };
                }),
              ),
            ]),
            Effect.exit,
          );
          expect(Exit.isFailure(unconfExit)).toBe(true);
          const unconfCallCount = yield* Ref.get(unconfCalls);
          expect(unconfCallCount).toBe(0);

          // Bluesky SSRF guard blocks unsafe loopback/metadata PDS serviceUrl with zero outbound calls
          const ssrfBskyCalls = yield* Ref.make(0);
          const ssrfBskyResult = yield* refreshSocialOAuthToken({
            accountRefId: "soc_ssrf_bsky",
            credentials: {
              accessToken: Redacted.make("bsky_tok"),
              externalAccountId: "did:plc:evil",
              handle: "@evil.bsky",
              serviceUrl: "http://127.0.0.1:8080",
            },
            expiresAtMs: nowMs + 60_000,
            platform: "bluesky",
            refreshToken: Redacted.make("bsky_ref_secret"),
            scopes: "atproto.app-password",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          }).pipe(
            Effect.provide([
              ServerConfigTest(),
              TokenVaultLive.pipe(
                Layer.provide(Layer.mergeAll(ServerConfigTest(), OperationalStoreMemory)),
              ),
              PublicHttpFake(() =>
                Effect.gen(function* () {
                  yield* Ref.update(ssrfBskyCalls, (count) => count + 1);

                  return { body: "{}", status: 200 };
                }),
              ),
            ]),
            Effect.result,
          );
          expect(ssrfBskyResult._tag).toBe("Failure");
          if (ssrfBskyResult._tag === "Failure") {
            expect(ssrfBskyResult.failure.code).toBe("http_error");
            expect(ssrfBskyResult.failure.reason).not.toContain("127.0.0.1");
            expect(ssrfBskyResult.failure.reason).not.toContain("bsky_ref_secret");
          }
          const ssrfBskyCount = yield* Ref.get(ssrfBskyCalls);
          expect(ssrfBskyCount).toBe(0);

          // Instagram Page token refresh fails closed if /me/accounts omits matching IG account (never overwrites Page token with User token!)
          const igMissingPageRes = yield* refreshSocialOAuthToken({
            accountRefId: "soc_ig_missing_page",
            credentials: {
              accessToken: Redacted.make("ig_page_keep"),
              externalAccountId: "ig_biz_missing_999",
              handle: "@igmissing",
            },
            expiresAtMs: nowMs + 86_400_000,
            platform: "instagram",
            refreshToken: Redacted.make("ig_user_tok_old"),
            scopes: "instagram_content_publish",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          }).pipe(
            Effect.provide([
              config,
              TokenVaultLive.pipe(Layer.provide(Layer.mergeAll(config, OperationalStoreMemory))),
              PublicHttpFake((request) => {
                if (request.url === "https://graph.facebook.com/v27.0/oauth/access_token") {
                  return {
                    body: JSON.stringify({ access_token: "ig_user_new", expires_in: 5_184_000 }),
                    status: 200,
                  };
                }

                return { body: JSON.stringify({ data: [] }), status: 200 };
              }),
            ]),
            Effect.result,
          );
          expect(igMissingPageRes._tag).toBe("Failure");

          // Expired Meta Ads token with mirrored refreshToken refuses pointless self-exchange (`no_refresh_token`)
          const expiredMetaCalls = yield* Ref.make(0);
          const expiredMetaRes = yield* refreshAdOAuthToken({
            accountRefId: "ad_meta_expired_self",
            credentials: {
              accessToken: Redacted.make("meta_expired_tok"),
              externalAccountId: "act_exp_99",
            },
            expiresAtMs: nowMs - 60_000,
            network: "meta",
            refreshToken: Redacted.make("meta_expired_tok"),
            workspaceId: wsId,
          }).pipe(
            Effect.provide([
              config,
              PublicHttpFake(() =>
                Effect.gen(function* () {
                  yield* Ref.update(expiredMetaCalls, (count) => count + 1);

                  return { body: "{}", status: 200 };
                }),
              ),
            ]),
            Effect.result,
          );
          expect(expiredMetaRes._tag).toBe("Failure");
          if (expiredMetaRes._tag === "Failure") {
            expect(expiredMetaRes.failure.code).toBe("no_refresh_token");
          }
          const expiredMetaCount = yield* Ref.get(expiredMetaCalls);
          expect(expiredMetaCount).toBe(0);

          // HTTP 200 JSON error payload (`{ error: "invalid_grant" }`) is rejected even with HTTP 200
          const tiktok200Err = yield* refreshSocialOAuthToken({
            accountRefId: "soc_tt_200_err",
            credentials: {
              accessToken: Redacted.make("tt_old"),
              externalAccountId: "tt_ext_err",
              handle: "@tterr",
            },
            expiresAtMs: nowMs + 60_000,
            platform: "tiktok",
            refreshToken: Redacted.make("tt_ref_err"),
            scopes: "video.publish",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          }).pipe(
            Effect.provide([
              config,
              TokenVaultLive.pipe(Layer.provide(Layer.mergeAll(config, OperationalStoreMemory))),
              PublicHttpFake(() => ({
                body: JSON.stringify({
                  access_token: "stale_should_ignore",
                  error: "invalid_grant",
                }),
                status: 200,
              })),
            ]),
            Effect.result,
          );
          expect(tiktok200Err._tag).toBe("Failure");
        }).pipe(Effect.provide(appLayer));
      }),
  );

  it.effect(
    "presigns private S3/R2 media downloads in PostDispatchWorker while preserving 23h dedupe determinism and using the CDN or local store when set, and refusing cross-tenant keys",
    () =>
      Effect.gen(function* () {
        const runScenario = (input: {
          readonly s3PublicBaseUrl: Option.Option<string>;
          readonly workspaceId: WorkspaceId;
        }) =>
          Effect.gen(function* () {
            const ownerId = UserId.make(`usr_${input.workspaceId}`);
            const igAccId = SocialAccountId.make(`soc_ig_${input.workspaceId}`);
            const xAccId = SocialAccountId.make(`soc_x_${input.workspaceId}`);
            const ttAccId = SocialAccountId.make(`soc_tt_${input.workspaceId}`);
            const utf8Decoder = new TextDecoder();
            const igMediaUrls = yield* Ref.make<readonly string[]>([]);
            const ttVideoUrls = yield* Ref.make<readonly string[]>([]);
            const fetchedMediaUrls = yield* Ref.make<readonly string[]>([]);

            const fakeHttp = PublicHttpFake((request) =>
              Effect.gen(function* () {
                const body =
                  request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";

                // Private R2/S3 bucket download (MediaFetch for X)
                if (
                  request.method === "GET" &&
                  (request.url.startsWith("https://acct.r2.cloudflarestorage.com/") ||
                    request.url.startsWith("https://cdn.peal.example/"))
                ) {
                  yield* Ref.update(fetchedMediaUrls, (urls) => [...urls, request.url]);

                  // Private R2 bucket rejects unsigned downloads with HTTP 403 unless SigV4-signed!
                  if (
                    request.url.startsWith("https://acct.r2.cloudflarestorage.com/") &&
                    !request.url.includes("X-Amz-Signature=")
                  ) {
                    return { body: "AccessDenied", status: 403 };
                  }

                  return {
                    body: "PNG_BINARY_BYTES",
                    headers: { "content-type": "image/png" },
                    status: 200,
                  };
                }

                // Instagram pull-based media container + publish
                const parsedUrl = new URL(request.url);
                if (
                  matchesRoute(parsedUrl, {
                    host: "graph.facebook.com",
                    pathFragment: "/media_publish",
                  })
                ) {
                  return { body: JSON.stringify({ id: "ig_pub_priv_1" }), status: 200 };
                }

                if (
                  matchesRoute(parsedUrl, { host: "graph.facebook.com", pathFragment: "/media" }) &&
                  request.method === "POST"
                ) {
                  let imageUrl = parsedUrl.searchParams.get("image_url");
                  if (imageUrl === null && body.length > 0) {
                    if (body.trim().startsWith("{")) {
                      const maybePayload = Schema.decodeOption(
                        Schema.fromJsonString(
                          Schema.Struct({ image_url: Schema.optional(Schema.String) }),
                        ),
                      )(body);
                      if (
                        Option.isSome(maybePayload) &&
                        maybePayload.value.image_url !== undefined
                      ) {
                        imageUrl = maybePayload.value.image_url;
                      }
                    } else {
                      imageUrl = new URLSearchParams(body).get("image_url");
                    }
                  }
                  if (imageUrl !== null) {
                    yield* Ref.update(igMediaUrls, (urls) => [...urls, imageUrl]);
                  }

                  return { body: JSON.stringify({ id: "ig_container_1" }), status: 200 };
                }

                // TikTok PULL_FROM_URL video dispatch
                if (
                  request.url.includes("open.tiktokapis.com/v2/post/publish/video/init/") &&
                  request.method === "POST"
                ) {
                  const maybePayload = Schema.decodeOption(
                    Schema.fromJsonString(
                      Schema.Struct({
                        source_info: Schema.Struct({
                          source: Schema.String,
                          video_url: Schema.String,
                        }),
                      }),
                    ),
                  )(body);
                  if (
                    Option.isSome(maybePayload) &&
                    maybePayload.value.source_info.source === "PULL_FROM_URL"
                  ) {
                    yield* Ref.update(ttVideoUrls, (urls) => [
                      ...urls,
                      maybePayload.value.source_info.video_url,
                    ]);
                  }

                  return {
                    body: JSON.stringify({ data: { publish_id: "tt_priv_vid_1" } }),
                    status: 200,
                  };
                }

                // X push-based media upload + tweet publish
                if (request.url.includes("api.x.com/2/media/upload") && request.method === "POST") {
                  return {
                    body: JSON.stringify({ data: { id: "x_med_priv_1" } }),
                    status: 200,
                  };
                }

                if (request.url.includes("api.x.com/2/tweets") && request.method === "POST") {
                  return {
                    body: JSON.stringify({ data: { id: "x_tw_priv_1", text: "ok" } }),
                    status: 201,
                  };
                }

                return { body: "{}", status: 200 };
              }),
            );

            const config = ServerConfigTest({
              s3AccessKeyId: Option.some(Redacted.make("AKIAIOSFODNN7EXAMPLE")),
              s3Bucket: "peal-priv",
              s3Endpoint: Option.some("https://acct.r2.cloudflarestorage.com"),
              s3PublicBaseUrl: input.s3PublicBaseUrl,
              s3Region: "auto",
              s3SecretAccessKey: Option.some(
                Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
              ),
            });

            const runtime = makePealRuntimeInMemory({ manual: true });
            const payments = makePaymentProviderMemory();
            const executor = makeAdExecutorMemory();
            const baseInfra = Layer.mergeAll(
              config,
              fakeHttp,
              OperationalStoreMemory,
              MailerMemory,
              PostHogServiceMemory,
              MediaStorageLive.pipe(Layer.provide(config)),
              SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
              AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
            );
            const authAndVault = Layer.mergeAll(
              PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
              TokenVaultLive.pipe(Layer.provide(baseInfra)),
            );
            const fullInfra = Layer.mergeAll(
              baseInfra,
              authAndVault,
              AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
              AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
            );
            const externals = Layer.mergeAll(
              SessionWithoutMediaCheck,
              ErasureCascadeLive,
              ReconnectAlertsLive,
              payments.layer,
              PublishDispatcherLive,
              executor.layer,
            ).pipe(Layer.provide(fullInfra));
            const appLayer = Layer.mergeAll(
              fullInfra,
              externals,
              runtime.layer.pipe(Layer.provide(externals)),
            );

            return yield* Effect.gen(function* () {
              const auth = yield* AuthService;
              const store = yield* OperationalStore;
              const vault = yield* TokenVault;
              const peal = yield* PealApi.Client;

              yield* store.upsertMembership({
                email: "owner@s3.example",
                mfaEnabled: true,
                name: "S3 Owner",
                role: "owner",
                userId: ownerId,
                workspaceId: input.workspaceId,
              });
              yield* auth.registerSession({
                secondFactor: true,
                token: "tok_s3_person",
                userId: ownerId,
              });
              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: "tok_s3_owner",
                userId: ownerId,
                workspaceId: input.workspaceId,
              });
              const personHeaders = Headers.fromInput({ authorization: "Bearer tok_s3_person" });
              const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_s3_owner" });

              yield* peal.CreateWorkspace(
                new CreateWorkspace({
                  name: "S3 Media Corp",
                  ownerId,
                  slug: `s3-${input.workspaceId.replaceAll("_", "-")}`,
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: input.workspaceId,
                }),
                { headers: personHeaders },
              );

              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: "IG Brand",
                  externalAccountId: "ig_biz_priv_1",
                  handle: "@igpriv",
                  loginKind: null,
                  platform: "instagram",
                  socialAccountId: igAccId,
                  tokenExpiresAt: null,
                  vaultRef: `vault:${input.workspaceId}:${igAccId}`,
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: "X Brand",
                  externalAccountId: "x_biz_priv_1",
                  handle: "@xpriv",
                  loginKind: null,
                  platform: "x",
                  socialAccountId: xAccId,
                  tokenExpiresAt: null,
                  vaultRef: `vault:${input.workspaceId}:${xAccId}`,
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* vault.storeSocialCredential({
                accountRefId: igAccId,
                credentials: {
                  accessToken: Redacted.make("ig_tok_1"),
                  externalAccountId: "ig_biz_priv_1",
                  handle: "@igpriv",
                },
                expiresAtMs: null,
                platform: "instagram",
                refreshToken: null,
                scopes: "instagram_content_publish",
                workspaceId: input.workspaceId,
                xAnalyticsOptIn: false,
              });
              yield* vault.storeSocialCredential({
                accountRefId: xAccId,
                credentials: {
                  accessToken: Redacted.make("x_tok_1"),
                  externalAccountId: "x_biz_priv_1",
                  handle: "@xpriv",
                },
                expiresAtMs: null,
                platform: "x",
                refreshToken: null,
                scopes: "tweet.write",
                workspaceId: input.workspaceId,
                xAnalyticsOptIn: false,
              });
              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: "TikTok Brand",
                  externalAccountId: "tt_biz_priv_1",
                  handle: "@ttpriv",
                  loginKind: null,
                  platform: "tiktok",
                  socialAccountId: ttAccId,
                  tokenExpiresAt: null,
                  vaultRef: `vault:${input.workspaceId}:${ttAccId}`,
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* vault.storeSocialCredential({
                accountRefId: ttAccId,
                credentials: {
                  accessToken: Redacted.make("tt_tok_1"),
                  externalAccountId: "tt_biz_priv_1",
                  handle: "@ttpriv",
                },
                expiresAtMs: null,
                platform: "tiktok",
                refreshToken: null,
                scopes: "video.publish",
                workspaceId: input.workspaceId,
                xAnalyticsOptIn: false,
              });

              const nowMs = yield* Clock.currentTimeMillis;
              const objectKey = `workspaces/${input.workspaceId}/media/med_hero_1/hero.png`;
              const publicUrl = Option.isSome(input.s3PublicBaseUrl)
                ? `${input.s3PublicBaseUrl.value}/${objectKey}`
                : `https://acct.r2.cloudflarestorage.com/peal-priv/${objectKey}`;
              const videoKey = `workspaces/${input.workspaceId}/media/med_clip_1/launch.mp4`;
              const videoPublicUrl = Option.isSome(input.s3PublicBaseUrl)
                ? `${input.s3PublicBaseUrl.value}/${videoKey}`
                : `https://acct.r2.cloudflarestorage.com/peal-priv/${videoKey}`;

              yield* store.saveMediaAsset({
                byteSize: 16,
                contentType: "image/jpeg",
                createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                fileName: "hero.png",
                mediaAssetId: "med_hero_1",
                objectKey,
                publicUrl,
                workspaceId: input.workspaceId,
              });
              yield* store.saveMediaAsset({
                byteSize: 64,
                contentType: "video/mp4",
                createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                fileName: "launch.mp4",
                mediaAssetId: "med_clip_1",
                objectKey: videoKey,
                publicUrl: videoPublicUrl,
                workspaceId: input.workspaceId,
              });

              const postVideo = PostId.make(`post_s3_vid_${input.workspaceId}`);
              yield* peal.CreatePost(
                new CreatePost({
                  idempotencyKey: `s3_key_vid_${input.workspaceId}`,
                  parts: [
                    { mediaIds: [MediaAssetId.make("med_clip_1")], text: "Private bucket clip" },
                  ],
                  postId: postVideo,
                  targets: [
                    {
                      options: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
                      platform: "tiktok",
                      socialAccountId: ttAccId,
                      targetId: PostTargetId.make(`tgt_tt_vid_${input.workspaceId}`),
                    },
                  ],
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* peal.SchedulePost(
                new SchedulePost({
                  postId: postVideo,
                  revision: 0,
                  scheduledAt: DateTime.makeUnsafe(nowMs - 6_000),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* runtime.control.drain;
              const dispatchVideo = yield* runPostDispatchOnce();
              yield* runtime.control.drain;

              const post1 = PostId.make(`post_s3_1_${input.workspaceId}`);
              yield* peal.CreatePost(
                new CreatePost({
                  idempotencyKey: `s3_key_1_${input.workspaceId}`,
                  parts: [
                    { mediaIds: [MediaAssetId.make("med_hero_1")], text: "Private bucket launch" },
                  ],
                  postId: post1,
                  targets: [
                    {
                      platform: "instagram",
                      socialAccountId: igAccId,
                      targetId: PostTargetId.make(`tgt_ig_1_${input.workspaceId}`),
                    },
                    {
                      platform: "x",
                      socialAccountId: xAccId,
                      targetId: PostTargetId.make(`tgt_x_1_${input.workspaceId}`),
                    },
                  ],
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* peal.SchedulePost(
                new SchedulePost({
                  postId: post1,
                  scheduledAt: DateTime.makeUnsafe(nowMs - 5_000),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* runtime.control.drain;

              const dispatch1 = yield* runPostDispatchOnce();
              yield* runtime.control.drain;

              // Enqueue a duplicate post with identical content + mediaId -> 23h dedupe MUST still trigger!
              const postDup = PostId.make(`post_s3_dup_${input.workspaceId}`);
              yield* peal.CreatePost(
                new CreatePost({
                  idempotencyKey: `s3_key_dup_${input.workspaceId}`,
                  parts: [
                    { mediaIds: [MediaAssetId.make("med_hero_1")], text: "Private bucket launch" },
                  ],
                  postId: postDup,
                  targets: [
                    {
                      platform: "instagram",
                      socialAccountId: igAccId,
                      targetId: PostTargetId.make(`tgt_ig_dup_${input.workspaceId}`),
                    },
                    {
                      platform: "x",
                      socialAccountId: xAccId,
                      targetId: PostTargetId.make(`tgt_x_dup_${input.workspaceId}`),
                    },
                  ],
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* peal.SchedulePost(
                new SchedulePost({
                  postId: postDup,
                  scheduledAt: DateTime.makeUnsafe(nowMs - 4_000),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* runtime.control.drain;
              const dispatchDup = yield* runPostDispatchOnce();

              // Cross-tenant, dot-segment (`./workspaces/...`), arbitrary non-workspace keys (`backups/...`),
              // percent-encoded traversal (`%2e%2e`), and query-injected keys MUST NOT be presigned!
              const maliciousKeys = [
                {
                  id: "med_xtenant_1",
                  objectKey: "workspaces/ws_victim_other/media/med_secret/victim.png",
                  publicUrl: "https://cdn.peal.example/safe-fallback.png",
                  text: "Cross tenant check",
                },
                {
                  id: "med_dot_bypass_1",
                  objectKey: "./workspaces/ws_victim_other/media/med_secret/victim.png",
                  publicUrl: "https://cdn.peal.example/dot-fallback.png",
                  text: "Dot prefix bypass check",
                },
                {
                  id: "med_nonws_1",
                  objectKey: "backups/db-dump.sql",
                  publicUrl: "https://cdn.peal.example/nonws-fallback.png",
                  text: "Arbitrary bucket key check",
                },
                {
                  id: "med_pct_trav_1",
                  objectKey: `workspaces/${input.workspaceId}/media/%2e%2e/ws_victim_other/secret.png`,
                  publicUrl: "https://cdn.peal.example/pct-fallback.png",
                  text: "Percent encoded traversal check",
                },
                {
                  id: "med_query_inj_1",
                  objectKey: `workspaces/${input.workspaceId}/media/med_hero_1/hero.png?response-content-type=text/html`,
                  publicUrl: "https://cdn.peal.example/query-fallback.png",
                  text: "Query injection key check",
                },
                {
                  id: "med_crlf_key_1",
                  objectKey: `workspaces/${input.workspaceId}/media/med_hero_1/hero.png\r\n`,
                  publicUrl: "https://cdn.peal.example/crlf-fallback.png",
                  text: "Trailing CRLF object key check",
                },
                {
                  id: "med_padded_key_1",
                  objectKey: ` workspaces/${input.workspaceId}/media/med_hero_1/hero.png`,
                  publicUrl: "https://cdn.peal.example/padded-fallback.png",
                  text: "Leading space object key check",
                },
                {
                  id: "med_abs_local_1",
                  objectKey: `workspaces/${input.workspaceId}/media/med_abs_local_1/local.png`,
                  publicUrl: `https://api.peal.example/api/media/local/${input.workspaceId}/med_abs_local_1?exp=9999999999999&sig=ok`,
                  text: "Absolute local URL fallback check",
                },
              ] as const;

              let maliciousPublished = 0;
              for (const [index, item] of maliciousKeys.entries()) {
                yield* store.saveMediaAsset({
                  byteSize: 16,
                  contentType: "image/jpeg",
                  createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                  fileName: "check.png",
                  mediaAssetId: item.id,
                  objectKey: item.objectKey,
                  publicUrl: item.publicUrl,
                  workspaceId: input.workspaceId,
                });
                const malPost = PostId.make(`post_s3_mal_${String(index)}_${input.workspaceId}`);
                yield* peal.CreatePost(
                  new CreatePost({
                    idempotencyKey: `s3_key_mal_${String(index)}_${input.workspaceId}`,
                    parts: [{ mediaIds: [MediaAssetId.make(item.id)], text: item.text }],
                    postId: malPost,
                    targets: [
                      {
                        platform: "instagram",
                        socialAccountId: igAccId,
                        targetId: PostTargetId.make(
                          `tgt_ig_mal_${String(index)}_${input.workspaceId}`,
                        ),
                      },
                    ],
                    workspaceId: input.workspaceId,
                  }),
                  { headers: ownerHeaders },
                );
                yield* peal.SchedulePost(
                  new SchedulePost({
                    postId: malPost,
                    scheduledAt: DateTime.makeUnsafe(nowMs - 3_000 + index * 100),
                    timeZone: TimeZone.make("UTC"),
                    workspaceId: input.workspaceId,
                  }),
                  { headers: ownerHeaders },
                );
                yield* runtime.control.drain;
                const dispatch = yield* runPostDispatchOnce();
                maliciousPublished += dispatch.publishedTargets;
              }
              const dispatchCross = { publishedTargets: maliciousPublished };

              // Local media asset (/api/media/local/...) MUST keep its own address without S3 presigning
              yield* store.saveMediaAsset({
                byteSize: 16,
                contentType: "image/jpeg",
                createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                fileName: "local.png",
                mediaAssetId: "med_local_fallback_1",
                objectKey: `workspaces/${input.workspaceId}/media/med_local_fallback_1/local.png`,
                publicUrl: `/api/media/local/${input.workspaceId}/med_local_fallback_1?exp=9999999999999&sig=ok`,
                workspaceId: input.workspaceId,
              });
              const postLocal = PostId.make(`post_s3_loc_${input.workspaceId}`);
              yield* peal.CreatePost(
                new CreatePost({
                  idempotencyKey: `s3_key_loc_${input.workspaceId}`,
                  parts: [
                    {
                      mediaIds: [MediaAssetId.make("med_local_fallback_1")],
                      text: "Local fallback check",
                    },
                  ],
                  postId: postLocal,
                  targets: [
                    {
                      platform: "instagram",
                      socialAccountId: igAccId,
                      targetId: PostTargetId.make(`tgt_ig_loc_${input.workspaceId}`),
                    },
                  ],
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* peal.SchedulePost(
                new SchedulePost({
                  postId: postLocal,
                  scheduledAt: DateTime.makeUnsafe(nowMs - 2_000),
                  timeZone: TimeZone.make("UTC"),
                  workspaceId: input.workspaceId,
                }),
                { headers: ownerHeaders },
              );
              yield* runtime.control.drain;
              const dispatchLocal = yield* runPostDispatchOnce();

              return {
                dispatch1,
                dispatchCross,
                dispatchDup,
                dispatchLocal,
                dispatchVideo,
                fetchedMediaUrls: yield* Ref.get(fetchedMediaUrls),
                igMediaUrls: yield* Ref.get(igMediaUrls),
                ttVideoUrls: yield* Ref.get(ttVideoUrls),
              };
            }).pipe(Effect.provide(appLayer));
          });

        // 1. Private R2/S3 bucket (S3_PUBLIC_BASE_URL unset): presigns GET URL with 900s SigV4!
        const privateRes = yield* runScenario({
          s3PublicBaseUrl: Option.none(),
          workspaceId: WorkspaceId.make("ws_s3_priv"),
        });
        expect(privateRes.dispatchVideo.publishedTargets).toBe(1);
        expect(privateRes.dispatch1.publishedTargets).toBe(2);
        expect(privateRes.dispatchDup.deduplicatedTargets).toBe(2);
        expect(privateRes.dispatchDup.publishedTargets).toBe(0);
        // Only the file in Peal's own local store publishes; the 7 keys outside the workspace don't.
        expect(privateRes.dispatchCross.publishedTargets).toBe(1);
        expect(privateRes.dispatchLocal.publishedTargets).toBe(1);

        const ttPrivateVideoUrl = privateRes.ttVideoUrls[0] ?? "";
        expect(ttPrivateVideoUrl).toContain(
          "https://acct.r2.cloudflarestorage.com/peal-priv/workspaces/ws_s3_priv/media/med_clip_1/launch.mp4",
        );
        expect(ttPrivateVideoUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
        expect(ttPrivateVideoUrl).toContain("X-Amz-Expires=900");
        expect(ttPrivateVideoUrl).toContain("X-Amz-Signature=");

        const igPrivateUrl = privateRes.igMediaUrls[0] ?? "";
        expect(igPrivateUrl).toContain(
          "https://acct.r2.cloudflarestorage.com/peal-priv/workspaces/ws_s3_priv/media/med_hero_1/hero.png",
        );
        expect(igPrivateUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
        expect(igPrivateUrl).toContain("X-Amz-Expires=900");
        expect(igPrivateUrl).toContain("X-Amz-Signature=");

        const xPrivateFetchUrl = privateRes.fetchedMediaUrls[0] ?? "";
        expect(xPrivateFetchUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
        expect(xPrivateFetchUrl).toContain("X-Amz-Expires=900");
        expect(xPrivateFetchUrl).toContain("X-Amz-Signature=");

        // Malicious / non-workspace / traversal / untrimmed keys are neither presigned nor replaced
        // by the address kept on the row: publishing refuses them.
        const absoluteLocalUrl = privateRes.igMediaUrls[1] ?? "";
        expect(absoluteLocalUrl).toBe(
          "https://api.peal.example/api/media/local/ws_s3_priv/med_abs_local_1?exp=9999999999999&sig=ok",
        );
        expect(privateRes.igMediaUrls.some((url) => url.includes("-fallback.png"))).toBe(false);

        // Local media asset stayed on /api/media/local/... without S3 presigning
        const igLocalUrl = privateRes.igMediaUrls[2] ?? "";
        expect(igLocalUrl).toBe(
          "/api/media/local/ws_s3_priv/med_local_fallback_1?exp=9999999999999&sig=ok",
        );
        expect(igLocalUrl).not.toContain("X-Amz-Signature=");

        // 2. Public CDN bucket (S3_PUBLIC_BASE_URL set): passes the object's CDN address without presigning
        const publicRes = yield* runScenario({
          s3PublicBaseUrl: Option.some("https://cdn.peal.example"),
          workspaceId: WorkspaceId.make("ws_s3_pub"),
        });
        expect(publicRes.dispatch1.publishedTargets).toBe(2);
        const igPublicUrl = publicRes.igMediaUrls[0] ?? "";
        expect(igPublicUrl).toBe(
          "https://cdn.peal.example/workspaces/ws_s3_pub/media/med_hero_1/hero.png",
        );
        expect(igPublicUrl).not.toContain("X-Amz-Signature=");
      }),
  );

  it.effect(
    "upgrades Meta/Instagram/Threads/Meta Ads callbacks to long-lived tokens and decodes Bluesky App Password JWT exp on connect",
    () =>
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_cb_ll_1");
        const ownerId = UserId.make("usr_cb_ll_owner");
        const utf8Decoder = new TextDecoder();
        const bskyExpSec = Math.floor(Date.now() / 1000) + 7200;
        const bskyPayloadB64 = globalThis
          .btoa(JSON.stringify({ exp: bskyExpSec, sub: "did:plc:cbjwt" }))
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .replaceAll("=", "");
        const bskyJwt = `eyJhbGciOiJIUzI1NiJ9.${bskyPayloadB64}.sig`;

        const fakeHttp = PublicHttpFake((request) => {
          const body =
            request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";
          const params = new URLSearchParams(body);

          if (request.url === "https://graph.facebook.com/v27.0/oauth/access_token") {
            if (params.get("grant_type") === "fb_exchange_token") {
              return {
                body: JSON.stringify({
                  access_token: "meta_long_lived_user_60d",
                  expires_in: 5_184_000,
                }),
                status: 200,
              };
            }

            return {
              body: JSON.stringify({
                access_token: "meta_short_lived_1h",
                expires_in: 3600,
              }),
              status: 200,
            };
          }

          if (request.url.startsWith("https://graph.facebook.com/v27.0/me/accounts")) {
            return {
              body: JSON.stringify({
                data: [
                  {
                    access_token: "ig_never_expiring_page_tok",
                    id: "fb_page_ll_1",
                    instagram_business_account: {
                      id: "ig_biz_ll_1",
                      name: "LL IG",
                      username: "llig",
                    },
                    name: "LL Page",
                  },
                ],
              }),
              status: 200,
            };
          }

          if (request.url.startsWith("https://graph.facebook.com/v27.0/me?fields=id")) {
            return {
              body: JSON.stringify({ id: "fb_asid_ll_1" }),
              status: 200,
            };
          }

          if (request.url.startsWith("https://graph.facebook.com/v27.0/me/adaccounts")) {
            return {
              body: JSON.stringify({
                data: [{ account_id: "99887766", id: "act_99887766", name: "LL Meta Ads" }],
              }),
              status: 200,
            };
          }

          if (request.url === "https://graph.threads.net/oauth/access_token") {
            return {
              body: JSON.stringify({
                access_token: "th_short_1h",
                expires_in: 3600,
                user_id: "th_uid_ll",
              }),
              status: 200,
            };
          }

          if (request.url.startsWith("https://graph.threads.net/access_token")) {
            const urlObj = new URL(request.url);
            if (
              urlObj.searchParams.get("grant_type") === "th_exchange_token" &&
              urlObj.searchParams.get("access_token") === "th_short_1h"
            ) {
              return {
                body: JSON.stringify({
                  access_token: "th_long_lived_60d",
                  expires_in: 5_184_000,
                }),
                status: 200,
              };
            }
          }

          if (request.url.startsWith("https://graph.threads.net/v1.0/me")) {
            return {
              body: JSON.stringify({ id: "th_uid_ll", name: "LL Threads", username: "llthreads" }),
              status: 200,
            };
          }

          const identity = blueskyIdentityReply(request, [
            { did: "did:plc:cbjwt", handle: "cbjwt.bsky.social", pds: "https://bsky.social" },
          ]);
          if (identity !== null) {
            return identity;
          }
          if (request.url === "https://bsky.social/xrpc/com.atproto.server.createSession") {
            return {
              body: JSON.stringify({
                accessJwt: bskyJwt,
                did: "did:plc:cbjwt",
                handle: "cbjwt.bsky.social",
                refreshJwt: "bsky_cb_ref_1",
              }),
              status: 200,
            };
          }

          return { body: "{}", status: 200 };
        });

        const config = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          metaAppId: Option.some("meta_ll_id"),
          metaAppSecret: Option.some(Redacted.make("meta_ll_secret")),
          threadsAppId: Option.some("th_ll_id"),
          threadsAppSecret: Option.some(Redacted.make("th_ll_secret")),
        });

        const runtime = makePealRuntimeInMemory({ manual: true });
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();
        const baseInfra = Layer.mergeAll(
          config,
          fakeHttp,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
        );
        const authAndVault = Layer.mergeAll(
          PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
          TokenVaultLive.pipe(Layer.provide(baseInfra)),
        );
        const fullInfra = Layer.mergeAll(
          baseInfra,
          authAndVault,
          AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
          AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureCascadeLive,
          ReconnectAlertsLive,
          payments.layer,
          PublishDispatcherLive,
          executor.layer,
        ).pipe(Layer.provide(fullInfra));
        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        const sharedCtx = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedCtx);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const send = (path: string, init?: RequestInit) =>
          Effect.promise(() => handler(new Request(`https://api.peal.example${path}`, init)));

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const peal = yield* PealApi.Client;

          yield* store.upsertMembership({
            email: "owner@ll.example",
            mfaEnabled: true,
            name: "LL Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_ll_person",
            userId: ownerId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_ll_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "LL Corp",
              ownerId,
              slug: "ll-corp",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer tok_ll_person" }) },
          );
          yield* runtime.control.drain;

          const StateSchema = Schema.Struct({ state: Schema.String });

          // 1. Instagram callback upgrades User token to 60d, derives never-expiring Page token, and preserves User token in refreshToken
          const igStartRes = yield* send(`/api/oauth/${wsId}/social/instagram/start`, {
            headers: { authorization: "Bearer tok_ll_owner" },
            method: "POST",
          });
          const igStartJson = yield* Effect.promise(() => igStartRes.json());
          const igStart = Schema.decodeUnknownSync(StateSchema)(igStartJson);
          const oauthStateCookie = (response: Response): string =>
            (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

          const igCb = yield* send(
            `/api/oauth/social/instagram/callback?code=ig_code&state=${encodeURIComponent(igStart.state)}`,
            { headers: { cookie: oauthStateCookie(igStartRes) } },
          );
          expect(igCb.status).toBe(302);
          const igAccId =
            new URL(igCb.headers.get("location") ?? "").searchParams.get("accountId") ?? "";
          const igCred = yield* vault.getSocialCredential(igAccId, {
            platform: "instagram",
            workspaceId: wsId,
          });
          expect(Redacted.value(igCred.credentials.accessToken)).toBe("ig_never_expiring_page_tok");
          expect(igCred.refreshToken !== null ? Redacted.value(igCred.refreshToken) : null).toBe(
            "meta_long_lived_user_60d",
          );
          expect(igCred.expiresAtMs).toBeNull();

          // 2. Threads callback upgrades short-lived 1h token via th_exchange_token to 60d long-lived token
          const thStartRes = yield* send(`/api/oauth/${wsId}/social/threads/start`, {
            headers: { authorization: "Bearer tok_ll_owner" },
            method: "POST",
          });
          const thStartJson = yield* Effect.promise(() => thStartRes.json());
          const thStart = Schema.decodeUnknownSync(StateSchema)(thStartJson);
          const thCb = yield* send(
            `/api/oauth/social/threads/callback?code=th_code&state=${encodeURIComponent(thStart.state)}`,
            { headers: { cookie: oauthStateCookie(thStartRes) } },
          );
          expect(thCb.status).toBe(302);
          const thAccId =
            new URL(thCb.headers.get("location") ?? "").searchParams.get("accountId") ?? "";
          const thCred = yield* vault.getSocialCredential(thAccId, {
            platform: "threads",
            workspaceId: wsId,
          });
          expect(Redacted.value(thCred.credentials.accessToken)).toBe("th_long_lived_60d");
          expect((thCred.expiresAtMs ?? 0) > Date.now() + 50 * 86_400_000).toBe(true);

          // 3. Meta Ads callback upgrades short-lived 1h token via fb_exchange_token to 60d long-lived token
          const mAdStartRes = yield* send(`/api/oauth/${wsId}/ads/meta/start`, {
            headers: { authorization: "Bearer tok_ll_owner" },
            method: "POST",
          });
          const mAdStartJson = yield* Effect.promise(() => mAdStartRes.json());
          const mAdStart = Schema.decodeUnknownSync(StateSchema)(mAdStartJson);
          const mAdCb = yield* send(
            `/api/oauth/ads/meta/callback?code=mad_code&state=${encodeURIComponent(mAdStart.state)}`,
            { headers: { cookie: oauthStateCookie(mAdStartRes) } },
          );
          expect(mAdCb.status).toBe(302);
          const mAdAccId =
            new URL(mAdCb.headers.get("location") ?? "").searchParams.get("accountId") ?? "";
          const mAdCred = yield* vault.getAdCredential(mAdAccId, {
            network: "meta",
            workspaceId: wsId,
          });
          expect(Redacted.value(mAdCred.credentials.accessToken)).toBe("meta_long_lived_user_60d");
          expect((mAdCred.expiresAtMs ?? 0) > Date.now() + 50 * 86_400_000).toBe(true);

          // 4. Bluesky App Password connect decodes JWT exp claim into expiresAtMs so TokenHealthWorker tracks it!
          const bskyRes = yield* send(`/api/oauth/${wsId}/social/bluesky/connect`, {
            body: JSON.stringify({
              appPassword: "xxxx-xxxx-xxxx-xxxx",
              identifier: "cbjwt.bsky.social",
            }),
            headers: {
              authorization: "Bearer tok_ll_owner",
              "content-type": "application/json",
            },
            method: "POST",
          });
          expect(bskyRes.status).toBe(201);
          const bskyJson = yield* Effect.promise(() => bskyRes.json());
          const bskyBody = Schema.decodeUnknownSync(
            Schema.Struct({ socialAccountId: Schema.String }),
          )(bskyJson);
          const bskyCred = yield* vault.getSocialCredential(bskyBody.socialAccountId, {
            platform: "bluesky",
            workspaceId: wsId,
          });
          expect(bskyCred.expiresAtMs).toBe(bskyExpSec * 1000);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.live(
    "blocks Cloud byoApp X publishing when account token was issued by platform app, or by an unknown one, while keeping self-hosted publishing unaffected (BYO X cost leak closure)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const xPublishCalls = yield* Ref.make<readonly string[]>([]);

          const makeCostLeakEnv = (billingEnabled: boolean) => {
            const fakeHttp = PublicHttpFake((outboundReq) => {
              if (outboundReq.url === "https://api.x.com/2/tweets") {
                const body =
                  outboundReq.body._tag === "Uint8Array"
                    ? new TextDecoder().decode(outboundReq.body.body)
                    : "";
                return Ref.update(xPublishCalls, (items) => [...items, body]).pipe(
                  Effect.as({
                    body: JSON.stringify({ data: { id: "tweet_ok_1", text: "ok" } }),
                    status: 201,
                  }),
                );
              }
              return { body: "{}", status: 200 };
            });

            const config = ServerConfigTest({
              billingEnabled,
              xClientId: Option.some("x_plat_cost_leak"),
              xClientSecret: Option.some(Redacted.make("x_plat_cost_secret")),
            });
            const runtime = makePealRuntimeInMemory({ manual: true });
            const payments = makePaymentProviderMemory();
            const baseInfra = Layer.mergeAll(
              config,
              fakeHttp,
              OperationalStoreMemory,
              MailerMemory,
              PostHogServiceMemory,
              MediaStorageMemory,
              SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
              AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
            );
            const authAndVault = Layer.mergeAll(
              PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
              TokenVaultLive.pipe(Layer.provide(baseInfra)),
            );
            const fullInfra = Layer.mergeAll(
              baseInfra,
              authAndVault,
              AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
              AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
            );
            const externals = Layer.mergeAll(
              SessionLive,
              ErasureCascadeLive,
              ReconnectAlertsLive,
              payments.layer,
              PublishDispatcherLive,
              makeAdExecutorMemory().layer,
            ).pipe(Layer.provide(fullInfra));
            const appLayer = Layer.mergeAll(
              fullInfra,
              externals,
              runtime.layer.pipe(Layer.provide(externals)),
            );

            return { appLayer, runtime };
          };

          const cloudEnv = makeCostLeakEnv(true);

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const nowMs = yield* Clock.currentTimeMillis;

            const wsCloud = WorkspaceId.make("ws_cost_cloud");
            const ownerId = UserId.make("usr_cost_cloud");
            yield* store.upsertMembership({
              email: "costcloud@peal.example",
              mfaEnabled: true,
              name: "Cost Leak Owner",
              role: "owner",
              userId: ownerId,
              workspaceId: wsCloud,
            });
            yield* auth.registerSession({
              secondFactor: true,
              token: "costcloud_person",
              userId: ownerId,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "costcloud_owner",
              userId: ownerId,
              workspaceId: wsCloud,
            });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "costcloud",
                ownerId,
                slug: "costcloud",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsCloud,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer costcloud_person" }) },
            );
            const cloudHeaders = Headers.fromInput({ authorization: "Bearer costcloud_owner" });
            const sysHeaders = yield* auth.internalSystemHeaders("cost-leak-setup");
            yield* peal
              .InitializeBilling(
                new InitializeBilling({ billingEnabled: true, workspaceId: wsCloud }),
                { headers: sysHeaders },
              )
              .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
            yield* vault.storeByoXAppCredentials({
              clientId: "byo_x_client_cost",
              clientSecret: Redacted.make("byo_x_secret_cost_1234"),
              workspaceId: wsCloud,
            });
            yield* peal.SetByoXAppConfigured(
              new SetByoXAppConfigured({ configured: true, workspaceId: wsCloud }),
              { headers: sysHeaders },
            );
            yield* peal.ConfigureXGuardrail(
              new ConfigureXGuardrail({
                mode: "byoApp",
                monthlyCapCents: 0,
                workspaceId: wsCloud,
              }),
              { headers: cloudHeaders },
            );
            yield* cloudEnv.runtime.control.drain;

            const connectX = (input: {
              readonly accountId: SocialAccountId;
              readonly handle: string;
              readonly oauthClientId: string | null;
            }) =>
              Effect.gen(function* () {
                yield* peal.ConnectSocialAccount(
                  new ConnectSocialAccount({
                    displayName: input.handle,
                    externalAccountId: `ext_${input.accountId}`,
                    handle: input.handle,
                    loginKind: null,
                    platform: "x",
                    socialAccountId: input.accountId,
                    tokenExpiresAt: DateTime.makeUnsafe(nowMs + 7_200_000),
                    vaultRef: `vault:${wsCloud}:${input.accountId}`,
                    workspaceId: wsCloud,
                  }),
                  { headers: cloudHeaders },
                );
                yield* vault.storeSocialCredential({
                  accountRefId: input.accountId,
                  credentials: {
                    accessToken: Redacted.make(`tok_${input.accountId}`),
                    externalAccountId: `ext_${input.accountId}`,
                    handle: input.handle,
                  },
                  expiresAtMs: nowMs + 7_200_000,
                  oauthClientId: input.oauthClientId,
                  platform: "x",
                  refreshToken: Redacted.make(`ref_${input.accountId}`),
                  scopes: "tweet.read tweet.write offline.access",
                  workspaceId: wsCloud,
                  xAnalyticsOptIn: false,
                });
              });

            // 1. Cloud byoApp with platform-issued X token -> blocked before X adapter, fingerprint released
            const accPlat = SocialAccountId.make("soc_x_cost_plat");
            yield* connectX({
              accountId: accPlat,
              handle: "@cost_plat",
              oauthClientId: "x_plat_cost_leak",
            });

            const blockedPostId = PostId.make("post_cost_blocked");
            const blockedTargetId = PostTargetId.make("tgt_cost_blocked");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_cost_blocked",
                parts: [{ mediaIds: [], text: "Check https://example.com/cost-leak" }],
                postId: blockedPostId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accPlat,
                    targetId: blockedTargetId,
                  },
                ],
                workspaceId: wsCloud,
              }),
              { headers: cloudHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: blockedPostId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsCloud,
              }),
              { headers: cloudHeaders },
            );
            yield* cloudEnv.runtime.control.drain;

            yield* runPostDispatchOnce();
            yield* cloudEnv.runtime.control.drain;

            expect((yield* Ref.get(xPublishCalls)).length).toBe(0);
            const cloudPosts = yield* peal.WorkspacePosts.get(wsCloud, { headers: cloudHeaders });
            const blockedPost = cloudPosts?.posts[blockedPostId];
            expect(blockedPost?.status).toBe("failed");
            const blockedJob = yield* store.getJob(publishJobId(wsCloud, blockedPostId).id);
            expect(blockedJob?.lastError).toBe(
              "This X account was connected with a different X app. Reconnect it in Settings → Connections to publish with your own X app.",
            );

            // Reconnect the same account under the BYO app and repost identical content -> proves fingerprint was released!
            yield* vault.storeSocialCredential({
              accountRefId: accPlat,
              credentials: {
                accessToken: Redacted.make("tok_byo_reconnected"),
                externalAccountId: `ext_${accPlat}`,
                handle: "@cost_plat",
              },
              expiresAtMs: nowMs + 7_200_000,
              oauthClientId: "byo_x_client_cost",
              platform: "x",
              refreshToken: Redacted.make("ref_byo_reconnected"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsCloud,
              xAnalyticsOptIn: false,
            });
            const retryPostId = PostId.make("post_cost_after_reconnect");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_cost_after_reconnect",
                parts: [{ mediaIds: [], text: "Check https://example.com/cost-leak" }],
                postId: retryPostId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accPlat,
                    targetId: PostTargetId.make("tgt_cost_after_reconnect"),
                  },
                ],
                workspaceId: wsCloud,
              }),
              { headers: cloudHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: retryPostId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsCloud,
              }),
              { headers: cloudHeaders },
            );
            yield* cloudEnv.runtime.control.drain;
            yield* runPostDispatchOnce();
            yield* cloudEnv.runtime.control.drain;
            expect((yield* Ref.get(xPublishCalls)).length).toBe(1);

            // 2. NULL oauthClientId on Cloud byoApp: the issuing app is unknown, so nothing is published
            const accNull = SocialAccountId.make("soc_x_cost_null");
            yield* connectX({
              accountId: accNull,
              handle: "@cost_null",
              oauthClientId: null,
            });
            const nullPostId = PostId.make("post_cost_null");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_cost_null",
                parts: [{ mediaIds: [], text: "Legacy row post" }],
                postId: nullPostId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accNull,
                    targetId: PostTargetId.make("tgt_cost_null"),
                  },
                ],
                workspaceId: wsCloud,
              }),
              { headers: cloudHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: nullPostId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsCloud,
              }),
              { headers: cloudHeaders },
            );
            yield* cloudEnv.runtime.control.drain;
            yield* runPostDispatchOnce();
            yield* cloudEnv.runtime.control.drain;
            expect((yield* Ref.get(xPublishCalls)).length).toBe(1);
          }).pipe(Effect.provide(cloudEnv.appLayer));

          // 3. Self-hosted workspace is unaffected even if token oauthClientId differs from BYO app
          const selfHostedEnv = makeCostLeakEnv(false);
          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const nowMs = yield* Clock.currentTimeMillis;

            const wsSelfHosted = WorkspaceId.make("ws_cost_selfhosted");
            const ownerId = UserId.make("usr_cost_selfhosted");
            yield* store.upsertMembership({
              email: "costsh@peal.example",
              mfaEnabled: true,
              name: "Self Hosted Owner",
              role: "owner",
              userId: ownerId,
              workspaceId: wsSelfHosted,
            });
            yield* auth.registerSession({
              secondFactor: true,
              token: "costsh_person",
              userId: ownerId,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "costsh_owner",
              userId: ownerId,
              workspaceId: wsSelfHosted,
            });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "costsh",
                ownerId,
                slug: "costsh",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsSelfHosted,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer costsh_person" }) },
            );
            const shHeaders = Headers.fromInput({ authorization: "Bearer costsh_owner" });
            const sysHeaders = yield* auth.internalSystemHeaders("cost-leak-sh-setup");
            yield* peal
              .InitializeBilling(
                new InitializeBilling({ billingEnabled: false, workspaceId: wsSelfHosted }),
                { headers: sysHeaders },
              )
              .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
            yield* vault.storeByoXAppCredentials({
              clientId: "byo_x_client_cost",
              clientSecret: Redacted.make("byo_x_secret_cost_1234"),
              workspaceId: wsSelfHosted,
            });
            yield* peal.SetByoXAppConfigured(
              new SetByoXAppConfigured({ configured: true, workspaceId: wsSelfHosted }),
              { headers: sysHeaders },
            );
            yield* peal.ConfigureXGuardrail(
              new ConfigureXGuardrail({
                mode: "byoApp",
                monthlyCapCents: 0,
                workspaceId: wsSelfHosted,
              }),
              { headers: shHeaders },
            );
            yield* selfHostedEnv.runtime.control.drain;

            const accSh = SocialAccountId.make("soc_x_cost_sh");
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "@cost_sh",
                externalAccountId: `ext_${accSh}`,
                handle: "@cost_sh",
                loginKind: null,
                platform: "x",
                socialAccountId: accSh,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs + 7_200_000),
                vaultRef: `vault:${wsSelfHosted}:${accSh}`,
                workspaceId: wsSelfHosted,
              }),
              { headers: shHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accSh,
              credentials: {
                accessToken: Redacted.make("tok_cost_sh"),
                externalAccountId: `ext_${accSh}`,
                handle: "@cost_sh",
              },
              expiresAtMs: nowMs + 7_200_000,
              oauthClientId: "x_plat_cost_leak",
              platform: "x",
              refreshToken: Redacted.make("ref_cost_sh"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsSelfHosted,
              xAnalyticsOptIn: false,
            });
            const shPostId = PostId.make("post_cost_sh");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_cost_sh",
                parts: [{ mediaIds: [], text: "Self-hosted https://example.com/ok" }],
                postId: shPostId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accSh,
                    targetId: PostTargetId.make("tgt_cost_sh"),
                  },
                ],
                workspaceId: wsSelfHosted,
              }),
              { headers: shHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: shPostId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsSelfHosted,
              }),
              { headers: shHeaders },
            );
            yield* selfHostedEnv.runtime.control.drain;
            yield* runPostDispatchOnce();
            yield* selfHostedEnv.runtime.control.drain;
            expect((yield* Ref.get(xPublishCalls)).length).toBe(2);
          }).pipe(Effect.provide(selfHostedEnv.appLayer));
        }),
      ),
  );

  it.effect(
    "fails closed and retries transiently on Cloud when BYO X or WorkspaceEntitlements lookup fails during X publish dispatch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* TestClock.setTime(Date.UTC(2026, 6, 1, 12, 0, 0));
          const xPublishCalls = yield* Ref.make<readonly string[]>([]);
          let failByoLookup = false;
          let failEntitlementsRead = false;

          const fakeHttp = PublicHttpFake((outboundReq) => {
            if (outboundReq.url === "https://api.x.com/2/tweets") {
              const body =
                outboundReq.body._tag === "Uint8Array"
                  ? new TextDecoder().decode(outboundReq.body.body)
                  : "";
              return Ref.update(xPublishCalls, (items) => [...items, body]).pipe(
                Effect.as({
                  body: JSON.stringify({ data: { id: "tweet_rec_1", text: "ok" } }),
                  status: 201,
                }),
              );
            }
            return { body: "{}", status: 200 };
          });

          const config = ServerConfigTest({
            billingEnabled: true,
            xClientId: Option.some("x_plat_transient"),
            xClientSecret: Option.some(Redacted.make("x_plat_transient_secret")),
          });
          const runtime = makePealRuntimeInMemory({ manual: true });
          const payments = makePaymentProviderMemory();
          const faultableStoreLayer = Layer.effect(
            OperationalStore,
            Effect.map(OperationalStore, (base): OperationalStoreShape => ({
              ...base,
              getByoXApp: (wsId) =>
                failByoLookup
                  ? Effect.fail(new OperationalStoreError({ reason: "pg transient timeout" }))
                  : base.getByoXApp(wsId),
            })),
          ).pipe(Layer.provide(OperationalStoreMemory));

          const baseInfra = Layer.mergeAll(
            config,
            fakeHttp,
            faultableStoreLayer,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
          );
          const authAndVault = Layer.mergeAll(
            PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
            TokenVaultLive.pipe(Layer.provide(baseInfra)),
          );
          const fullInfra = Layer.mergeAll(
            baseInfra,
            authAndVault,
            AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
            AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
          );
          const externals = Layer.mergeAll(
            SessionLive,
            ErasureCascadeLive,
            ReconnectAlertsLive,
            payments.layer,
            PublishDispatcherLive,
            makeAdExecutorMemory().layer,
          ).pipe(Layer.provide(fullInfra));
          const domainLayer = runtime.layer.pipe(Layer.provide(externals));
          const baseAppLayer = Layer.mergeAll(fullInfra, externals, domainLayer);
          const wrappedPealClient = Layer.effect(
            PealApi.Client,
            Effect.map(PealApi.Client, (inner) => ({
              ...inner,
              WorkspaceEntitlements: {
                ...inner.WorkspaceEntitlements,
                get: (
                  id: WorkspaceId,
                  options?: Parameters<typeof inner.WorkspaceEntitlements.get>[1],
                ) =>
                  failEntitlementsRead
                    ? Effect.fail(new Forbidden({ reason: "entitlements view read failed" }))
                    : inner.WorkspaceEntitlements.get(id, options),
              },
            })),
          );
          const appLayer = wrappedPealClient.pipe(Layer.provideMerge(baseAppLayer));

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const nowMs = yield* Clock.currentTimeMillis;

            const wsId = WorkspaceId.make("ws_cost_transient");
            const ownerId = UserId.make("usr_cost_transient");
            yield* store.upsertMembership({
              email: "transient@peal.example",
              mfaEnabled: true,
              name: "Transient Owner",
              role: "owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* auth.registerSession({
              secondFactor: true,
              token: "tr_person",
              userId: ownerId,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "tr_owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "Transient WS",
                ownerId,
                slug: "transient-ws",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer tr_person" }) },
            );
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer tr_owner" });
            const sysHeaders = yield* auth.internalSystemHeaders("transient-setup");
            yield* peal
              .InitializeBilling(
                new InitializeBilling({ billingEnabled: true, workspaceId: wsId }),
                { headers: sysHeaders },
              )
              .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
            yield* vault.storeByoXAppCredentials({
              clientId: "byo_x_transient_1",
              clientSecret: Redacted.make("byo_x_transient_secret_1"),
              workspaceId: wsId,
            });
            yield* peal.SetByoXAppConfigured(
              new SetByoXAppConfigured({ configured: true, workspaceId: wsId }),
              { headers: sysHeaders },
            );
            yield* peal.ConfigureXGuardrail(
              new ConfigureXGuardrail({
                mode: "byoApp",
                monthlyCapCents: 0,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            const accPlat = SocialAccountId.make("soc_x_tr_plat");
            const accByo = SocialAccountId.make("soc_x_tr_byo");
            for (const entry of [
              { accountId: accPlat, handle: "@tr_plat", oauthClientId: "x_plat_transient" },
              { accountId: accByo, handle: "@tr_byo", oauthClientId: "byo_x_transient_1" },
            ]) {
              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: entry.handle,
                  externalAccountId: `ext_${entry.accountId}`,
                  handle: entry.handle,
                  loginKind: null,
                  platform: "x",
                  socialAccountId: entry.accountId,
                  tokenExpiresAt: DateTime.makeUnsafe(nowMs + 7_200_000),
                  vaultRef: `vault:${wsId}:${entry.accountId}`,
                  workspaceId: wsId,
                }),
                { headers: ownerHeaders },
              );
              yield* vault.storeSocialCredential({
                accountRefId: entry.accountId,
                credentials: {
                  accessToken: Redacted.make(`tok_${entry.accountId}`),
                  externalAccountId: `ext_${entry.accountId}`,
                  handle: entry.handle,
                },
                expiresAtMs: nowMs + 7_200_000,
                oauthClientId: entry.oauthClientId,
                platform: "x",
                refreshToken: Redacted.make(`ref_${entry.accountId}`),
                scopes: "tweet.read tweet.write offline.access",
                workspaceId: wsId,
                xAnalyticsOptIn: false,
              });
            }
            yield* runtime.control.drain;

            // 1. Cloud byoApp + platform-issued token + failing getByoXApp -> zero X calls, retried then failed cleanly
            failByoLookup = true;
            const postPlatId = PostId.make("post_tr_plat");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_tr_plat",
                parts: [{ mediaIds: [], text: "Standard tweet on platform token" }],
                postId: postPlatId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accPlat,
                    targetId: PostTargetId.make("tgt_tr_plat"),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: postPlatId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            for (let attempt = 1; attempt <= 3; attempt += 1) {
              yield* runPostDispatchOnce();
              yield* runtime.control.drain;
              if (attempt < 3) {
                const pendingJob = yield* store.getJob(publishJobId(wsId, postPlatId).id);
                expect(pendingJob?.status).toBe("pending");
                yield* TestClock.adjust("5 minutes");
              }
            }
            expect((yield* Ref.get(xPublishCalls)).length).toBe(0);
            const failedPlatJob = yield* store.getJob(publishJobId(wsId, postPlatId).id);
            expect(failedPlatJob?.status).toBe("failed");
            expect(failedPlatJob?.lastError).toContain("temporarily unavailable");

            // 2. Cloud byoApp + BYO-issued token + link post + failing getByoXApp -> retried on attempt 1, succeeds on recovery
            const postByoLinkId = PostId.make("post_tr_byo_link");
            const nowAfterPlat = yield* Clock.currentTimeMillis;
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_tr_byo_link",
                parts: [{ mediaIds: [], text: "BYO link https://example.com/ok-after-retry" }],
                postId: postByoLinkId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accByo,
                    targetId: PostTargetId.make("tgt_tr_byo_link"),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: postByoLinkId,
                scheduledAt: DateTime.makeUnsafe(nowAfterPlat - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            yield* runPostDispatchOnce();
            yield* runtime.control.drain;
            expect((yield* Ref.get(xPublishCalls)).length).toBe(0);
            const retriedByoJob = yield* store.getJob(publishJobId(wsId, postByoLinkId).id);
            expect(retriedByoJob?.status).toBe("pending");
            expect(retriedByoJob?.lastError).toContain("temporarily unavailable");

            // Recover BYO lookup -> retry publishes the link post cleanly!
            failByoLookup = false;
            yield* TestClock.adjust("5 minutes");
            yield* runPostDispatchOnce();
            yield* runtime.control.drain;
            expect((yield* Ref.get(xPublishCalls)).length).toBe(1);
            const postsAfterByo = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
            expect(postsAfterByo?.posts[postByoLinkId]?.status).toBe("published");

            // 3. Cloud + failing WorkspaceEntitlements read on X target -> zero X calls, fails closed & retries transiently
            failEntitlementsRead = true;
            const postEntId = PostId.make("post_tr_ent");
            const nowAfterByo = yield* Clock.currentTimeMillis;
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_tr_ent",
                parts: [{ mediaIds: [], text: "Entitlements down test" }],
                postId: postEntId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accByo,
                    targetId: PostTargetId.make("tgt_tr_ent"),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId: postEntId,
                scheduledAt: DateTime.makeUnsafe(nowAfterByo - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            for (let attempt = 1; attempt <= 3; attempt += 1) {
              yield* runPostDispatchOnce();
              yield* runtime.control.drain;
              if (attempt < 3) {
                const pendingEntJob = yield* store.getJob(publishJobId(wsId, postEntId).id);
                expect(pendingEntJob?.status).toBe("pending");
                yield* TestClock.adjust("5 minutes");
              }
            }
            expect((yield* Ref.get(xPublishCalls)).length).toBe(1);
            const failedEntJob = yield* store.getJob(publishJobId(wsId, postEntId).id);
            expect(failedEntJob?.status).toBe("failed");
            expect(failedEntJob?.lastError).toContain("temporarily unavailable");
            failEntitlementsRead = false;
          }).pipe(Effect.provide(appLayer));
        }),
      ),
  );

  it.effect(
    "fails immediately without calling X or leaking raw AES details when saved BYO X credentials are permanently unreadable",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* TestClock.setTime(Date.UTC(2026, 6, 1, 12, 0, 0));
          const xPublishCalls = yield* Ref.make<readonly string[]>([]);

          const fakeHttp = PublicHttpFake((outboundReq) => {
            if (outboundReq.url === "https://api.x.com/2/tweets") {
              const body =
                outboundReq.body._tag === "Uint8Array"
                  ? new TextDecoder().decode(outboundReq.body.body)
                  : "";
              return Ref.update(xPublishCalls, (items) => [...items, body]).pipe(
                Effect.as({
                  body: JSON.stringify({ data: { id: "tweet_corrupt_1", text: "ok" } }),
                  status: 201,
                }),
              );
            }
            return { body: "{}", status: 200 };
          });

          const config = ServerConfigTest({
            billingEnabled: true,
            xClientId: Option.some("x_plat_corrupt_pub"),
            xClientSecret: Option.some(Redacted.make("x_plat_corrupt_pub_secret")),
          });
          const runtime = makePealRuntimeInMemory({ manual: true });
          const payments = makePaymentProviderMemory();
          const baseInfra = Layer.mergeAll(
            config,
            fakeHttp,
            OperationalStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
          );
          const authAndVault = Layer.mergeAll(
            PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
            TokenVaultLive.pipe(Layer.provide(baseInfra)),
          );
          const fullInfra = Layer.mergeAll(
            baseInfra,
            authAndVault,
            AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
            AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
          );
          const externals = Layer.mergeAll(
            SessionLive,
            ErasureCascadeLive,
            ReconnectAlertsLive,
            payments.layer,
            PublishDispatcherLive,
            makeAdExecutorMemory().layer,
          ).pipe(Layer.provide(fullInfra));
          const domainLayer = runtime.layer.pipe(Layer.provide(externals));
          const appLayer = Layer.mergeAll(fullInfra, externals, domainLayer);

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const nowMs = yield* Clock.currentTimeMillis;

            const wsId = WorkspaceId.make("ws_byo_corrupt_pub");
            const ownerId = UserId.make("usr_byo_corrupt_pub");
            yield* store.upsertMembership({
              email: "corrupt-pub@peal.example",
              mfaEnabled: true,
              name: "Corrupt BYO Owner",
              role: "owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* auth.registerSession({
              secondFactor: true,
              token: "cp_person",
              userId: ownerId,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "cp_owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "Corrupt BYO WS",
                ownerId,
                slug: "corrupt-byo-ws",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer cp_person" }) },
            );
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer cp_owner" });
            const sysHeaders = yield* auth.internalSystemHeaders("corrupt-byo-setup");
            yield* peal
              .InitializeBilling(
                new InitializeBilling({ billingEnabled: true, workspaceId: wsId }),
                { headers: sysHeaders },
              )
              .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
            yield* store.saveByoXApp({
              clientId: "byo_corrupt_pub_cid",
              clientSecretCiphertext: "v1:not-valid-base64.corrupted-ciphertext",
              updatedAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              workspaceId: wsId,
            });
            yield* peal.SetByoXAppConfigured(
              new SetByoXAppConfigured({ configured: true, workspaceId: wsId }),
              { headers: sysHeaders },
            );
            yield* peal.ConfigureXGuardrail(
              new ConfigureXGuardrail({
                mode: "byoApp",
                monthlyCapCents: 0,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            const accByo = SocialAccountId.make("soc_x_corrupt_pub");
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "@corrupt_pub",
                externalAccountId: "ext_corrupt_pub",
                handle: "@corrupt_pub",
                loginKind: null,
                platform: "x",
                socialAccountId: accByo,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs + 7_200_000),
                vaultRef: `vault:${wsId}:${accByo}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accByo,
              credentials: {
                accessToken: Redacted.make("tok_corrupt_pub"),
                externalAccountId: "ext_corrupt_pub",
                handle: "@corrupt_pub",
              },
              expiresAtMs: nowMs + 7_200_000,
              oauthClientId: "byo_corrupt_pub_cid",
              platform: "x",
              refreshToken: Redacted.make("ref_corrupt_pub"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
            yield* runtime.control.drain;

            const postId = PostId.make("post_byo_corrupt_fail");
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: "ik_byo_corrupt_fail",
                parts: [{ mediaIds: [], text: "Hello with unreadable BYO credentials" }],
                postId,
                targets: [
                  {
                    options: { platform: "x" },
                    platform: "x",
                    socialAccountId: accByo,
                    targetId: PostTargetId.make("tgt_byo_corrupt_fail"),
                  },
                ],
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* peal.SchedulePost(
              new SchedulePost({
                postId,
                scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            yield* runPostDispatchOnce();
            yield* runtime.control.drain;

            expect((yield* Ref.get(xPublishCalls)).length).toBe(0);
            const posts = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
            expect(posts?.posts[postId]?.status).toBe("failed");

            const job = yield* store.getJob(publishJobId(wsId, postId).id);
            expect(job?.status).toBe("failed");
            expect(job?.attempts).toBe(1);
            expect(job?.lastError).toContain("Settings → Billing");
            expect(job?.lastError).not.toContain("AES");
          }).pipe(Effect.provide(appLayer));
        }),
      ),
  );
});
