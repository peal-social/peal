import { describe, expect, it } from "@effect/vitest";
import {
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  SchedulePost,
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
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import {
  AdCredentialStoreVaultLive,
  TokenVault,
  TokenVaultLive,
  decryptSecret,
  encryptSecret,
} from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogService, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive, runErasureOnce } from "../src/workers/ErasureWorker.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { matchesRoute, matchesRoutePrefix } from "./mock-url.ts";

describe("AES-256-GCM TokenVault", () => {
  it.effect("encrypts with random IVs, decrypts cleanly, and fails closed on tampering", () =>
    Effect.gen(function* () {
      const secret = "test-master-encryption-secret-32bytes";
      const enc1 = yield* encryptSecret(secret, "oauth_access_token_xyz");
      const enc2 = yield* encryptSecret(secret, "oauth_access_token_xyz");

      expect(enc1.startsWith("v1:")).toBe(true);
      expect(enc1).not.toBe(enc2);
      const decrypted = yield* decryptSecret(secret, enc1);
      expect(decrypted).toBe("oauth_access_token_xyz");

      const tampered = `${enc1.slice(0, -4)}AAAA`;
      const exit = yield* Effect.exit(decryptSecret(secret, tampered));
      expect(Exit.isFailure(exit)).toBe(true);

      const wrongKeyExit = yield* Effect.exit(
        decryptSecret("wrong-key-value-32-characters-xx", enc1),
      );
      expect(Exit.isFailure(wrongKeyExit)).toBe(true);
    }),
  );
});

describe("Better Auth Enterprise, Stripe Webhooks & Full Background Workers", () => {
  it.live(
    "backs SAML, SCIM, OAuth 2.1 Apps, Audit/Developer Logs, Stripe webhooks, and all 6 workers end to end",
    () =>
      Effect.gen(function* () {
        const stripeSecret = "whsec_peal_test_stripe_secret_123";
        const workspaceId = WorkspaceId.make("ws_ent_1");
        const ownerId = UserId.make("usr_ent_owner");
        const postId = PostId.make("post_ent_1");
        const targetId = PostTargetId.make("tgt_ent_tt");
        const socialAccountId = SocialAccountId.make("soc_ent_tt");
        const xAccountId = SocialAccountId.make("soc_ent_x");
        const adAccountId = AdAccountId.make("ad_ent_meta");

        const metaInsightsShouldFail = { current: false };
        const fakeHttp = PublicHttpFake((request) => {
          const parsedUrl = new URL(request.url);
          if (
            matchesRoutePrefix(parsedUrl, {
              host: "open.tiktokapis.com",
              pathPrefix: "/v2/post/publish/video/init/",
            })
          ) {
            return { body: JSON.stringify({ data: { publish_id: "tt_live_1" } }), status: 200 };
          }
          if (
            matchesRoutePrefix(parsedUrl, {
              host: "open.tiktokapis.com",
              pathPrefix: "/v2/post/publish/status/fetch/",
            })
          ) {
            return {
              body: JSON.stringify({
                data: { publicaly_available_post_id: [], status: "PUBLISH_COMPLETE" },
              }),
              status: 200,
            };
          }
          if (
            matchesRoutePrefix(parsedUrl, {
              host: "api.linkedin.com",
              pathPrefix: "/rest/posts",
            }) &&
            request.method === "GET"
          ) {
            return {
              body: JSON.stringify({
                elements: [{ id: "urn:li:share:native_ent_1", publishedAt: 1_765_700_000_000 }],
              }),
              status: 200,
            };
          }
          if (matchesRoute(parsedUrl, { host: "graph.facebook.com", pathFragment: "/insights" })) {
            if (metaInsightsShouldFail.current) {
              return { body: JSON.stringify({ error: { message: "Meta API 503" } }), status: 503 };
            }
            return {
              body: JSON.stringify({
                data: [
                  {
                    actions: [{ action_type: "purchase", value: "12" }],
                    campaign_id: "camp_meta_ent_1",
                    campaign_name: "Enterprise Launch",
                    clicks: "340",
                    impressions: "12000",
                    spend: "420.00",
                  },
                ],
              }),
              status: 200,
            };
          }
          if (request.url === "https://hooks.enterprise.example/peal") {
            return { body: '{"received":true}', status: 200 };
          }
          return { body: "{}", status: 200 };
        });

        const config = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          stripeWebhookSecret: Option.some(Redacted.make(stripeSecret)),
        });
        const runtimeHarness = makePealRuntimeInMemory();
        const payments = makePaymentProviderMemory();
        const adExec = makeAdExecutorMemory();

        const baseInfra = Layer.mergeAll(
          config,
          fakeHttp,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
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
          adExec.layer,
        ).pipe(Layer.provide(fullInfra));
        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          runtimeHarness.layer.pipe(Layer.provide(externals)),
        );

        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const peal = yield* PealApi.Client;
          const mailer = yield* Mailer;
          const posthog = yield* PostHogService;

          yield* store.upsertMembership({
            email: "owner@enterprise.example",
            mfaEnabled: true,
            name: "Enterprise Owner",
            role: "owner",
            userId: ownerId,
            workspaceId,
          });
          yield* auth.registerSession({
            secondFactor: true,
            token: "tok_person",
            userId: ownerId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_owner",
            userId: ownerId,
            workspaceId,
          });

          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner" });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Enterprise Corp",
              ownerId,
              slug: "enterprise-corp",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: personHeaders },
          );

          // 1. OAuth 2.1 Authorization Server + OIDC discovery + SCIM ServiceProviderConfig
          const asMetaRes = yield* Effect.promise(() =>
            handler(new Request("https://api.peal.example/.well-known/oauth-authorization-server")),
          );
          expect(asMetaRes.status).toBe(200);
          const asMetaRaw = yield* Effect.promise(() => asMetaRes.json());
          const asMeta = Schema.decodeUnknownSync(
            Schema.Struct({ registration_endpoint: Schema.String }),
          )(asMetaRaw);
          expect(asMeta.registration_endpoint).toBeDefined();

          const oidcRes = yield* Effect.promise(() =>
            handler(new Request("https://api.peal.example/.well-known/openid-configuration")),
          );
          expect(oidcRes.status).toBe(200);

          const scimSpcRes = yield* Effect.promise(() =>
            handler(new Request("https://api.peal.example/api/auth/scim/v2/ServiceProviderConfig")),
          );
          expect(scimSpcRes.status).toBe(200);

          // 2. Enterprise Settings HTTP API: SAML, SCIM token rotation, OAuth 2.1 App create
          const samlRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/enterprise/${workspaceId}/saml`, {
                body: JSON.stringify({
                  domain: "enterprise.example",
                  enabled: true,
                  metadataUrl: "https://idp.enterprise.example/metadata.xml",
                }),
                headers: {
                  authorization: "Bearer tok_owner",
                  "content-type": "application/json",
                },
                method: "PUT",
              }),
            ),
          );
          expect(samlRes.status).toBe(200);
          const savedSaml = yield* store.getSamlConfig(workspaceId);
          if (savedSaml !== null) {
            yield* store.upsertSamlConfig({ ...savedSaml, domainVerified: true });
          }

          const scimRotateRes = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://api.peal.example/api/enterprise/${workspaceId}/scim/rotate-token`,
                {
                  headers: { authorization: "Bearer tok_owner" },
                  method: "POST",
                },
              ),
            ),
          );
          expect(scimRotateRes.status).toBe(200);
          const scimRotateRaw = yield* Effect.promise(() => scimRotateRes.json());
          const scimRotateBody = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
            scimRotateRaw,
          );
          expect(scimRotateBody.token.startsWith("peal_scim_")).toBe(true);

          const scimUsersRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/api/auth/scim/v2/Users", {
                headers: { authorization: `Bearer ${scimRotateBody.token}` },
              }),
            ),
          );
          expect(scimUsersRes.status).toBe(200);

          const oauthAppRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/enterprise/${workspaceId}/oauth-apps`, {
                body: JSON.stringify({
                  name: "Enterprise MCP Client",
                  redirectUri: "https://mcp.enterprise.example/callback",
                  scopes: ["workspace:read", "workspace:publish"],
                }),
                headers: {
                  authorization: "Bearer tok_owner",
                  "content-type": "application/json",
                },
                method: "POST",
              }),
            ),
          );
          expect(oauthAppRes.status).toBe(201);
          const oauthAppRaw = yield* Effect.promise(() => oauthAppRes.json());
          const oauthAppBody = Schema.decodeUnknownSync(
            Schema.Struct({
              app: Schema.Struct({ clientId: Schema.String, id: Schema.String }),
              clientSecret: Schema.NullOr(Schema.String),
            }),
          )(oauthAppRaw);
          expect(oauthAppBody.app.clientId.length).toBeGreaterThan(5);
          expect(oauthAppBody.clientSecret).not.toBeNull();

          // 3. Stripe Webhook HMAC verification (tampered rejected, valid updates BillingAccount!)
          const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
          const stripePayload = JSON.stringify({
            data: {
              object: {
                customer: "cus_ent_99",
                metadata: { planTier: "agency", workspaceId },
                status: "active",
                subscription: "sub_ent_99",
              },
            },
            id: "evt_ent_1",
            type: "checkout.session.completed",
          });

          const badStripeRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/webhooks/stripe", {
                body: stripePayload,
                headers: { "stripe-signature": `t=${String(nowSec)},v1=deadbeef` },
                method: "POST",
              }),
            ),
          );
          expect(badStripeRes.status).toBe(400);

          const validSig = yield* signStripeWebhookPayload(stripePayload, {
            secret: stripeSecret,
            timestampSeconds: nowSec,
          });
          const okStripeRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/webhooks/stripe", {
                body: stripePayload,
                headers: { "stripe-signature": validSig },
                method: "POST",
              }),
            ),
          );
          expect(okStripeRes.status).toBe(200);
          yield* runtimeHarness.control.drain;

          const entitlements = yield* peal.WorkspaceEntitlements.get(workspaceId, {
            headers: ownerHeaders,
          });
          expect(entitlements?.tier).toBe("agency");

          // BUG-065 regression: detaching an expired card on a paid subscription MUST NOT downgrade tier to free
          const detachPayload = JSON.stringify({
            data: {
              object: {
                customer: "cus_ent_99",
                metadata: { workspaceId },
              },
            },
            id: "evt_ent_detach_1",
            type: "payment_method.detached",
          });
          const detachSig = yield* signStripeWebhookPayload(detachPayload, {
            secret: stripeSecret,
            timestampSeconds: nowSec,
          });
          const detachRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/webhooks/stripe", {
                body: detachPayload,
                headers: { "stripe-signature": detachSig },
                method: "POST",
              }),
            ),
          );
          expect(detachRes.status).toBe(200);
          yield* runtimeHarness.control.drain;
          const entitlementsAfterDetach = yield* peal.WorkspaceEntitlements.get(workspaceId, {
            headers: ownerHeaders,
          });
          expect(entitlementsAfterDetach?.tier).toBe("agency");

          // BUG-065 regression: incomplete subscription status MUST NOT grant paid tier
          const incompletePayload = JSON.stringify({
            data: {
              object: {
                customer: "cus_ent_99",
                id: "sub_ent_inc",
                metadata: { planTier: "scale", workspaceId },
                status: "incomplete",
              },
            },
            id: "evt_ent_inc_1",
            type: "customer.subscription.created",
          });
          const incSig = yield* signStripeWebhookPayload(incompletePayload, {
            secret: stripeSecret,
            timestampSeconds: nowSec,
          });
          const incRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/webhooks/stripe", {
                body: incompletePayload,
                headers: { "stripe-signature": incSig },
                method: "POST",
              }),
            ),
          );
          expect(incRes.status).toBe(200);
          yield* runtimeHarness.control.drain;
          const entitlementsAfterIncomplete = yield* peal.WorkspaceEntitlements.get(workspaceId, {
            headers: ownerHeaders,
          });
          expect(entitlementsAfterIncomplete?.tier).toBe("free");

          // Duplicate Stripe event.id MUST be deduplicated (never double-processed)
          const replaySig = yield* signStripeWebhookPayload(stripePayload, {
            secret: stripeSecret,
            timestampSeconds: nowSec,
          });
          const replayRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/webhooks/stripe", {
                body: stripePayload,
                headers: { "stripe-signature": replaySig },
                method: "POST",
              }),
            ),
          );
          expect(replayRes.status).toBe(200);
          const replayRaw = yield* Effect.promise(() => replayRes.json());
          const replayBody = Schema.decodeUnknownSync(
            Schema.Struct({ deduplicated: Schema.optional(Schema.Boolean) }),
          )(replayRaw);
          expect(replayBody.deduplicated).toBe(true);

          // Restore agency tier with a fresh Stripe event.id for the rest of the E2E scenario
          const restorePayload = JSON.stringify({
            data: {
              object: {
                customer: "cus_ent_99",
                metadata: { planTier: "agency", workspaceId },
                status: "active",
                subscription: "sub_ent_99",
              },
            },
            id: "evt_ent_restore_1",
            type: "checkout.session.completed",
          });
          const restoreSig = yield* signStripeWebhookPayload(restorePayload, {
            secret: stripeSecret,
            timestampSeconds: nowSec,
          });
          yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/webhooks/stripe", {
                body: restorePayload,
                headers: { "stripe-signature": restoreSig },
                method: "POST",
              }),
            ),
          );
          yield* runtimeHarness.control.drain;

          // 4. Local zero-recompression media presign
          const presignRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/api/media/presign", {
                body: JSON.stringify({
                  byteSize: 12,
                  filename: "clip.mp4",
                  mimeType: "video/mp4",
                  workspaceId,
                }),
                headers: {
                  authorization: "Bearer tok_owner",
                  "content-type": "application/json",
                },
                method: "POST",
              }),
            ),
          );
          expect(presignRes.status).toBe(200);

          // 5. Workers: PostDispatch + 23h Dedupe + LiveVerification + TokenHealth + MetricsSync + WebhookDelivery + Erasure
          const nowMs = yield* Clock.currentTimeMillis;

          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Enterprise TikTok",
              externalAccountId: "tt_biz_ent",
              handle: "@enterprise",
              loginKind: null,
              platform: "tiktok",
              socialAccountId,
              tokenExpiresAt: DateTime.makeUnsafe(nowMs + 2 * 24 * 60 * 60 * 1000),
              vaultRef: "vault/tt/1",
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Enterprise X",
              externalAccountId: "x_ent_1",
              handle: "@enterprise_x",
              loginKind: null,
              platform: "x",
              socialAccountId: xAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/x/1",
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId,
              currency: "USD",
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "Enterprise Meta Ads",
              externalAccountId: "act_ent_1",
              network: "meta",
              vaultRef: "vault/meta/1",
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.ConfigureAdAccountWrites(
            new ConfigureAdAccountWrites({
              adAccountId,
              dailyBudgetCapCents: 100_000,
              enableWrites: true,
              monthlySpendCeilingCents: 500_000,
              workspaceId,
            }),
            { headers: ownerHeaders },
          );

          yield* vault.storeSocialCredential({
            accountRefId: socialAccountId,
            credentials: {
              accessToken: Redacted.make("tt_tok_secret"),
              externalAccountId: "tt_biz_ent",
              handle: "@enterprise",
            },
            expiresAtMs: nowMs + 2 * 24 * 60 * 60 * 1000,
            platform: "tiktok",
            refreshToken: null,
            scopes: "video.publish",
            workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: xAccountId,
            credentials: {
              accessToken: Redacted.make("x_tok_secret"),
              externalAccountId: "x_ent_1",
              handle: "@enterprise_x",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeAdCredential({
            accountRefId: adAccountId,
            credentials: {
              accessToken: Redacted.make("meta_ads_secret"),
              currency: "USD",
              externalAccountId: "act_ent_1",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId,
          });

          const entVideoId = MediaAssetId.make("med_ent_tt_video_1");
          yield* store.saveMediaAsset({
            byteSize: 2048,
            contentType: "video/mp4",
            createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
            fileName: "launch.mp4",
            mediaAssetId: entVideoId,
            objectKey: `workspaces/${workspaceId}/media/${entVideoId}/launch.mp4`,
            publicUrl: `https://cdn.peal.example/workspaces/${workspaceId}/media/${entVideoId}/launch.mp4`,
            workspaceId,
          });

          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "ent_post_key_1",
              parts: [{ mediaIds: [entVideoId], text: "Enterprise TikTok launch clip" }],
              postId,
              targets: [
                {
                  options: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
                  platform: "tiktok",
                  socialAccountId,
                  targetId,
                },
              ],
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              revision: 0,
              scheduledAt: DateTime.makeUnsafe(nowMs + 60_000),
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: ownerHeaders },
          );

          const publishPayload = JSON.stringify({
            postId,
            targets: [
              {
                media: [{ mimeType: "video/mp4", url: "https://cdn.peal.example/launch.mp4" }],
                platform: "tiktok",
                socialAccountId,
                targetId,
                targetOptions: { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
                text: "Enterprise TikTok launch clip",
              },
            ],
            workspaceId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_pub_1",
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: publishPayload,
            runAtMs: nowMs - 1000,
            targetRef: postId,
            workspaceId,
          });
          const dispatch1 = yield* runPostDispatchOnce();
          expect(dispatch1.publishedTargets).toBe(1);

          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_pub_dup",
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: publishPayload,
            runAtMs: nowMs - 1000,
            targetRef: postId,
            workspaceId,
          });
          const dispatchDup = yield* runPostDispatchOnce();
          expect(dispatchDup.deduplicatedTargets).toBe(1);

          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_verify_now",
            kind: "liveVerification",
            maxAttempts: 2,
            payloadJson: JSON.stringify({
              externalPostId: "tt_live_1",
              platform: "tiktok",
              postId,
              socialAccountId,
              targetId,
              workspaceId,
            }),
            runAtMs: nowMs - 1000,
            targetRef: targetId,
            workspaceId,
          });
          const verifyRes = yield* runLiveVerificationOnce();
          expect(verifyRes.restrictedCount).toBe(1);

          const tokenHealth = yield* runTokenHealthOnce();
          expect(tokenHealth.expiringSoonCount).toBe(1);
          yield* runtimeHarness.control.drain;

          const connections = yield* peal.WorkspaceConnections.get(workspaceId, {
            headers: ownerHeaders,
          });
          expect(connections?.connections[socialAccountId]?.status).toBe("expiringSoon");

          const metricsRes = yield* syncWorkspaceMetricsOnce({ workspaceId });
          expect(metricsRes.xAccountsSkippedOptOut).toBe(1);
          expect(metricsRes.paidCampaignRowsSynced).toBe(1);
          expect(metricsRes.adAccountsSpendSynced).toBe(1);
          yield* runtimeHarness.control.drain;

          const adsView = yield* peal.WorkspaceAds.get(workspaceId, { headers: ownerHeaders });
          expect(adsView?.accounts[adAccountId]?.currentMonthSpendCents).toBe(42_000);

          // BUG-055 regression: transient Meta Ads 503 outage must NOT overwrite authoritative month spend with $0
          metaInsightsShouldFail.current = true;
          const outageMetricsRes = yield* syncWorkspaceMetricsOnce({ workspaceId });
          expect(outageMetricsRes.adAccountsSpendSynced).toBe(0);
          yield* runtimeHarness.control.drain;
          const adsViewAfterOutage = yield* peal.WorkspaceAds.get(workspaceId, {
            headers: ownerHeaders,
          });
          expect(adsViewAfterOutage?.accounts[adAccountId]?.currentMonthSpendCents).toBe(42_000);
          metaInsightsShouldFail.current = false;
          const analyticsView = yield* peal.WorkspaceAnalytics.get(workspaceId, {
            headers: ownerHeaders,
          });
          expect(Object.keys(analyticsView?.paidCampaigns ?? {}).length).toBe(1);
          const postsView = yield* peal.WorkspacePosts.get(workspaceId, {
            headers: ownerHeaders,
          });
          expect(postsView?.posts[postId]?.status).toBe("published");

          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_wh_ok",
            kind: "webhookDelivery",
            maxAttempts: 3,
            payloadJson: JSON.stringify({
              endpointUrl: "https://hooks.enterprise.example/peal",
              eventType: "post.published",
              payloadJson: JSON.stringify({ postId }),
              secret: "whsec_ent_1",
              workspaceId,
            }),
            runAtMs: nowMs - 1000,
            targetRef: "wh_1",
            workspaceId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_wh_ssrf",
            kind: "webhookDelivery",
            maxAttempts: 3,
            payloadJson: JSON.stringify({
              endpointUrl: "http://169.254.169.254/latest/meta-data",
              eventType: "post.published",
              payloadJson: JSON.stringify({ postId }),
              secret: "whsec_ent_1",
              workspaceId,
            }),
            runAtMs: nowMs - 1000,
            targetRef: "wh_ssrf",
            workspaceId,
          });
          const whRes = yield* runWebhookDeliveryOnce();
          expect(whRes.delivered).toBe(1);
          expect(whRes.failed).toBe(1);

          const devLogs = yield* store.listDeveloperLogs(workspaceId);
          expect(devLogs.some((log) => log.statusCode === 200)).toBe(true);
          expect(devLogs.some((log) => log.statusCode === 403)).toBe(true);

          const sentEmails = yield* mailer.getSentEmails;
          expect(sentEmails.some((sent) => sent.to === "owner@enterprise.example")).toBe(true);

          yield* store.enqueueJob({
            fingerprint: null,
            id: "job_erase_1",
            kind: "erasure",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ actorUserId: ownerId, workspaceId }),
            runAtMs: nowMs - 1000,
            targetRef: workspaceId,
            workspaceId,
          });
          const eraseRes = yield* runErasureOnce();
          const remainingAudit = yield* store.listAuditEvents(workspaceId);
          const remainingApps = yield* store.listOAuthApps(workspaceId);
          const erasures = yield* posthog.getErasures;
          expect(eraseRes.erasedWorkspaces).toBe(1);
          expect(remainingAudit.length).toBe(0);
          expect(remainingApps.length).toBe(0);
          expect(erasures).toContain(ownerId);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );
});
