import { describe, expect, it } from "@effect/vitest";
import {
  AccessApi,
  AccountsApi,
  AdsApi,
  ApproveAdChange,
  BillingApi,
  CancelSubscription,
  ChangePlanTier,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreateWorkspace,
  EraseWorkspace,
  InitializeBilling,
  MarkTokenExpiringSoon,
  ProposeAdChange,
  RemovePaymentMethod,
} from "@peal/domain";
import {
  AdAccountId,
  AdChangeProposalId,
  ApiKeyId,
  MediaAssetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import {
  StripePaymentProviderLive,
  makePaymentProviderMemory,
} from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { Mailer, MailerLive, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorage, MediaStorageLive } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake, validateOutboundUrl } from "../src/outbound/PublicHttp.ts";
import {
  handleHealthCheck,
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import {
  ErasureNotifierLive,
  PostHogService,
  PostHogServiceLive,
  PostHogServiceMemory,
} from "../src/telemetry/PostHogService.ts";

describe("PublicHttp SSRF & response guardrails", () => {
  it.effect(
    "blocks loopback, private RFC1918, cloud metadata, numeric shorthand, and non-HTTPS URLs",
    () =>
      Effect.gen(function* () {
        const blockedUrls = [
          "http://example.com/webhook",
          "https://localhost/internal",
          "https://127.0.0.1/admin",
          "https://[::1]/secret",
          "https://[::ffff:127.0.0.1]/secret",
          "https://[::ffff:7f00:1]/secret",
          "https://10.0.0.1/internal",
          "https://172.16.4.2/internal",
          "https://192.168.1.10/router",
          "https://169.254.169.254/latest/meta-data/",
          "https://metadata.google.internal/computeMetadata/v1/",
          "https://2130706433/loopback",
          "https://user:pass@api.example.com/resource",
        ];

        for (const candidate of blockedUrls) {
          const exit = yield* Effect.exit(validateOutboundUrl(candidate));
          expect(Exit.isFailure(exit)).toBe(true);
        }

        const ok = yield* validateOutboundUrl("https://api.linkedin.com/v2/ugcPosts");
        expect(ok.hostname).toBe("api.linkedin.com");
      }),
  );

  it.effect("blocks redirects targeting cloud metadata and rejects oversized responses", () =>
    Effect.gen(function* () {
      const http = yield* PublicHttp;

      const redirectExit = yield* Effect.exit(
        http.execute(HttpClientRequest.get("https://hooks.example.com/redirect-to-meta")),
      );
      expect(Exit.isFailure(redirectExit)).toBe(true);

      const largeExit = yield* Effect.exit(
        http.execute(HttpClientRequest.get("https://hooks.example.com/too-large")),
      );
      expect(Exit.isFailure(largeExit)).toBe(true);

      const ok = yield* http.execute(HttpClientRequest.get("https://hooks.example.com/ok"));
      expect(ok.status).toBe(200);
    }).pipe(
      Effect.provide(
        PublicHttpFake(
          (req) => {
            if (req.url.endsWith("/redirect-to-meta")) {
              return {
                headers: { location: "https://169.254.169.254/latest/meta-data/" },
                status: 302,
              };
            }

            if (req.url.endsWith("/too-large")) {
              return {
                headers: { "content-length": "999999" },
                status: 200,
              };
            }

            return { body: '{"ok":true}', status: 200 };
          },
          { maxBytes: 1024 },
        ),
      ),
    ),
  );
});

describe("MediaStorageLive (@distilled.cloud/s3/Presign)", () => {
  it.effect(
    "generates real SigV4 zero-recompression presigned URLs and rejects unsafe MIME types",
    () =>
      Effect.gen(function* () {
        const storage = yield* MediaStorage;
        const signed = yield* storage.presignUpload({
          byteSize: 2_400_000,
          filename: "launch hero 2026.png",
          mediaAssetId: MediaAssetId.make("med_1"),
          mimeType: "image/png",
          workspaceId: WorkspaceId.make("ws_media"),
        });

        expect(signed.zeroRecompression).toBe(true);
        expect(signed.uploadUrl).toContain("X-Amz-Signature=");
        expect(signed.uploadUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
        expect(signed.objectKey).toBe("workspaces/ws_media/media/med_1/launch-hero-2026.png");

        const rejected = yield* Effect.exit(
          storage.presignUpload({
            byteSize: 100,
            filename: "evil.html",
            mediaAssetId: MediaAssetId.make("med_bad"),
            mimeType: "text/html",
            workspaceId: WorkspaceId.make("ws_media"),
          }),
        );
        expect(Exit.isFailure(rejected)).toBe(true);
      }).pipe(Effect.provide(MediaStorageLive.pipe(Layer.provide(ServerConfigTest())))),
  );
});

describe("AuthService & Session resolution", () => {
  it.effect(
    "resolves sessions, API keys, MCP tokens, visitors, and fails closed on revoked/unknown credentials",
    () =>
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const wsId = WorkspaceId.make("ws_auth");
        const userId = UserId.make("usr_alice");
        const keyId = ApiKeyId.make("key_1");

        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "sess_tok_1",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerApiKey({
          apiKeyId: keyId,
          revoked: false,
          role: "editor",
          scopes: ["workspace:write"],
          secret: "peal_sk_test_1",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerMcpToken({
          clientId: "claude-desktop",
          revoked: false,
          role: "editor",
          scopes: ["workspace:read", "ads:propose"],
          token: "peal_mcp_test_1",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerVisitorToken({
          digest: "sha256_review_1",
          rawToken: "rev_capability_1",
        });

        const fromCookie = yield* auth.resolveHeaders(
          Headers.fromInput({ cookie: "better-auth.session_token=sess_tok_1" }),
        );
        expect(fromCookie._tag).toBe("Member");

        const fromApiKey = yield* auth.resolveHeaders(
          Headers.fromInput({ authorization: "Bearer peal_sk_test_1" }),
        );
        expect(fromApiKey._tag).toBe("Member");
        if (fromApiKey._tag === "Member") {
          expect(fromApiKey.via._tag).toBe("ApiKey");
        }

        const fromMcp = yield* auth.resolveHeaders(
          Headers.fromInput({ authorization: "Bearer peal_mcp_test_1" }),
        );
        expect(fromMcp._tag).toBe("Member");
        if (fromMcp._tag === "Member") {
          expect(fromMcp.via._tag).toBe("OAuthMcp");
        }

        const fromVisitor = yield* auth.resolveHeaders(
          Headers.fromInput({ "x-peal-review-token": "rev_capability_1" }),
        );
        expect(fromVisitor._tag).toBe("Visitor");

        // Revoking the API key immediately blocks subsequent requests
        yield* auth.revokeApiKey(keyId);
        const revokedExit = yield* Effect.exit(
          auth.resolveHeaders(Headers.fromInput({ authorization: "Bearer peal_sk_test_1" })),
        );
        expect(Exit.isFailure(revokedExit)).toBe(true);

        // Missing headers fail closed
        const unauthExit = yield* Effect.exit(auth.resolveHeaders(Headers.empty));
        expect(Exit.isFailure(unauthExit)).toBe(true);
      }).pipe(Effect.provide(AuthServiceMemory)),
  );
});

describe("Distilled Mailer (Resend), PostHog telemetry, and Stripe PaymentProvider", () => {
  it.effect(
    "delivers emails via @distilled.cloud/resend, erases PostHog persons, and executes Stripe cancel/detach via BillingApi",
    () =>
      Effect.gen(function* () {
        const callsRef = yield* Ref.make<readonly string[]>([]);

        const fakeHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            yield* Ref.update(callsRef, (items) => [...items, `${req.method} ${req.url}`]);

            if (req.url.includes("api.resend.com/emails")) {
              return { body: '{"id":"re_synthetic_1"}', status: 200 };
            }

            if (req.url.includes("/persons/bulk_delete")) {
              return { body: "{}", status: 200 };
            }

            if (req.url.includes("api.stripe.com/v1/subscriptions/sub_1")) {
              return {
                body: JSON.stringify({
                  cancel_at_period_end: true,
                  id: "sub_1",
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              };
            }

            if (req.url.includes("api.stripe.com/v1/customers/cus_1/payment_methods")) {
              return {
                body: JSON.stringify({
                  data: [{ id: "pm_1", object: "payment_method", type: "card" }],
                  has_more: false,
                  object: "list",
                  url: "/v1/customers/cus_1/payment_methods",
                }),
                status: 200,
              };
            }

            if (req.url.includes("api.stripe.com/v1/payment_methods/pm_1/detach")) {
              return {
                body: JSON.stringify({ id: "pm_1", object: "payment_method", type: "card" }),
                status: 200,
              };
            }

            return { body: '{"status":1}', status: 200 };
          }),
        );

        const cfg = ServerConfigTest({
          billingEnabled: true,
          posthogApiKey: Option.some(Redacted.make("phx_test_personal_key")),
          posthogProjectId: Option.some("12345"),
          posthogPublicKey: Option.some("phc_test_public_key"),
          resendApiKey: Option.some(Redacted.make("re_test_key")),
          stripeApiKey: Option.some(Redacted.make("sk_test_key")),
        });

        const baseInfra = Layer.mergeAll(AuthServiceMemory, cfg, fakeHttp);
        const liveServices = Layer.mergeAll(MailerLive, PostHogServiceLive).pipe(
          Layer.provide(baseInfra),
        );

        const publishMem = makePublishDispatcherMemory();
        const adExecMem = makeAdExecutorMemory();
        const runtime = makePealRuntimeInMemory({ manual: true });
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          StripePaymentProviderLive,
          publishMem.layer,
          adExecMem.layer,
        ).pipe(Layer.provide(Layer.mergeAll(baseInfra, liveServices)));

        const fullLayer = Layer.mergeAll(
          baseInfra,
          liveServices,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const mailer = yield* Mailer;
          const posthog = yield* PostHogService;
          const billing = yield* BillingApi.Client;

          const wsId = WorkspaceId.make("ws_stripe_1");
          const ownerId = UserId.make("usr_alice");

          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "stripe_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer stripe_owner" });

          const sent = yield* mailer.send({
            email: {
              batchTitle: "Week of Dec 16",
              kind: "reviewBatchReady",
              postCount: 4,
              reviewUrl: "https://app.peal.example/review/tok_1",
              workspaceName: "Northwind",
            },
            to: "client@northwind.example",
          });
          expect(sent.id).toBe("re_synthetic_1");

          yield* posthog.capture({
            distinctId: "usr_alice",
            event: "review_batch_shared",
            posthogSessionId: "ph_sess_42",
            workspaceId: wsId,
          });

          const erased = yield* posthog.erasePerson("usr_alice");
          expect(erased).toBe(true);

          // Drive StripePaymentProviderLive through BillingApi's 1-click cancel & card-removal policy!
          yield* billing.InitializeBilling(
            new InitializeBilling({ billingEnabled: true, workspaceId: wsId }),
            { headers: ownerHeaders },
          );
          yield* billing.ChangePlanTier(
            new ChangePlanTier({
              hasPaymentMethod: true,
              stripeCustomerId: "cus_1",
              stripeSubscriptionId: "sub_1",
              tier: "pro",
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* billing.CancelSubscription(
            new CancelSubscription({ cancelImmediately: false, workspaceId: wsId }),
            { headers: ownerHeaders },
          );
          yield* billing.RemovePaymentMethod(new RemovePaymentMethod({ workspaceId: wsId }), {
            headers: ownerHeaders,
          });
          yield* runtime.control.drain;
        }).pipe(Effect.provide(fullLayer));

        const calls = yield* Ref.get(callsRef);
        expect(calls.some((c) => c.includes("api.resend.com/emails"))).toBe(true);
        expect(calls.some((c) => c.includes("/capture/"))).toBe(true);
        expect(calls.some((c) => c.includes("/persons/bulk_delete"))).toBe(true);
        expect(calls.some((c) => c.includes("/v1/subscriptions/sub_1"))).toBe(true);
        expect(calls.some((c) => c.includes("/v1/payment_methods/pm_1/detach"))).toBe(true);
      }),
  );
});

describe("Full 7-model PealRuntimeMemory integration", () => {
  it.effect(
    "runs Access, Accounts, Ads, health correlation, reconnect alerts, and GDPR erasure end to end",
    () => {
      const paymentsMem = makePaymentProviderMemory();
      const publishMem = makePublishDispatcherMemory();
      const adExecMem = makeAdExecutorMemory();
      const runtime = makePealRuntimeInMemory({ manual: true });

      const infraLayer = Layer.mergeAll(
        AuthServiceMemory,
        MailerMemory,
        PostHogServiceMemory,
        ServerConfigTest(),
      );

      const externalsLayer = Layer.mergeAll(
        SessionLive,
        ErasureNotifierLive,
        ReconnectAlertsLive,
        paymentsMem.layer,
        publishMem.layer,
        adExecMem.layer,
      ).pipe(Layer.provide(infraLayer));

      const runtimeLayer = Layer.mergeAll(
        infraLayer,
        runtime.layer.pipe(Layer.provide(externalsLayer)),
      );

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const mailer = yield* Mailer;
        const posthog = yield* PostHogService;
        const access = yield* AccessApi.Client;
        const accounts = yield* AccountsApi.Client;
        const ads = yield* AdsApi.Client;

        const wsId = WorkspaceId.make("ws_e2e_1");
        const ownerId = UserId.make("usr_owner_1");
        const socialId = SocialAccountId.make("soc_li_1");
        const adAccId = AdAccountId.make("ad_meta_1");
        const propId = AdChangeProposalId.make("prop_1");

        yield* auth.registerSession({
          secondFactor: true,
          token: "person_sess",
          userId: ownerId,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "owner_sess",
          userId: ownerId,
          workspaceId: wsId,
        });

        const personHeaders = Headers.fromInput({ authorization: "Bearer person_sess" });
        const ownerHeaders = Headers.fromInput({
          authorization: "Bearer owner_sess",
          "x-posthog-session-id": "ph_sess_live_99",
        });

        const health = yield* handleHealthCheck(ownerHeaders);
        expect(health.ok).toBe(true);
        expect(health.models.length).toBe(7);
        expect(health.posthogSessionId).toBe("ph_sess_live_99");

        // 1. Access: create workspace via human Person session
        const created = yield* access.CreateWorkspace(
          new CreateWorkspace({
            name: "Northwind Studio",
            ownerId,
            slug: "northwind-studio",
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
          { headers: personHeaders },
        );
        expect(created.reply.workspaceId).toBe(wsId);

        // 2. Accounts: connect social channel and trigger expiring-token reconnect email
        yield* accounts.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Northwind LinkedIn",
            externalAccountId: "urn:li:organization:1001",
            handle: "@northwind",
            loginKind: null,
            platform: "linkedin",
            socialAccountId: socialId,
            tokenExpiresAt: DateTime.makeUnsafe("2026-12-17T00:00:00Z"),
            vaultRef: "vault/li/1",
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        yield* accounts.MarkTokenExpiringSoon(
          new MarkTokenExpiringSoon({
            expiresAt: DateTime.makeUnsafe("2026-12-17T00:00:00Z"),
            socialAccountId: socialId,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;

        const channelsView = yield* accounts.WorkspaceChannels.get(wsId, {
          headers: ownerHeaders,
        });
        expect(channelsView?.channels[socialId]?.status).toBe("expiringSoon");

        const sentEmails = yield* mailer.getSentEmails;
        expect(sentEmails.some((m) => m.email.kind === "accountReconnectRequired")).toBe(true);

        // 3. Ads: connect ad account, enable human-approved writes with cap, propose & approve change
        yield* ads.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId: adAccId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Northwind Meta Ads",
            externalAccountId: "act_123456",
            network: "meta",
            vaultRef: "vault/meta/1",
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* ads.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId: adAccId,
            dailyBudgetCapCents: 20_000,
            enableWrites: true,
            monthlySpendCeilingCents: 300_000,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* ads.ProposeAdChange(
          new ProposeAdChange({
            adAccountId: adAccId,
            campaignId: null,
            currentValue: "$50/day",
            estimatedDailySpendDeltaCents: 2_500,
            field: "daily_budget",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: propId,
            proposedDailyBudgetCents: 7_500,
            proposedValue: "$75/day",
            rationale: "ROAS above 3.2x for 7 days",
            targetRef: "camp_101",
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* ads.ApproveAdChange(
          new ApproveAdChange({
            accountStatus: "writesApproved",
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 20_000,
              monthlySpendCeilingCents: 300_000,
            },
            currentMonthSpendCents: 50_000,
            proposalId: propId,
            remainingDaysInMonth: 15,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;

        const adExecs = yield* adExecMem.getExecutions();
        expect(adExecs.some((e) => e.proposalId === propId && e.kind === "applyAndVerify")).toBe(
          true,
        );

        // 4. GDPR Workspace Erasure triggers PostHog person deletion via ErasureNotifierLive
        yield* access.EraseWorkspace(
          new EraseWorkspace({
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;
        const wsView = yield* access.WorkspaceMembers.get(wsId, {
          headers: ownerHeaders,
        });
        expect(wsView?.erased).toBe(true);

        const erasures = yield* posthog.getErasures;
        expect(erasures).toContain(ownerId);
      }).pipe(Effect.provide(runtimeLayer));
    },
  );
});
