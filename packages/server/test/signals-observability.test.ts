import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, ErasureNotifier, InitializeBilling, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { classifyAdAdapterError } from "../src/adapters/ads/AdAdapter.ts";
import { makeGoogleAdsAdapter } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import {
  formatOAuthStateSetCookie,
  OAuthConnectRoutes,
  recordOAuthFailure,
  sanitizeOAuthErrorCode,
} from "../src/http/OAuthConnectRoutes.ts";
import { normalizeHttpRoute, PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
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
import { ErasureCascadeLive, eraseWorkspaceCascade } from "../src/workers/ErasureWorker.ts";

interface CapturedLogEntry {
  readonly annotations: Readonly<Record<string, string>>;
  readonly level: string;
  readonly message: string;
}

const makeLogCapture = () => {
  const entries: CapturedLogEntry[] = [];
  const logger = Logger.make(({ fiber, logLevel, message }) => {
    const rawAnnotations = fiber.getRef(References.CurrentLogAnnotations);
    const annotations: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawAnnotations)) {
      annotations[key] = String(value);
    }
    entries.push({
      annotations,
      level: logLevel,
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
    });
  });

  return {
    entries,
    layer: Logger.layer([logger]),
  };
};

const getCounterValue = (
  metricId: string,
  expectedAttrs: Readonly<Record<string, string>>,
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const snapshots = yield* Metric.snapshot;
    let total = 0;

    for (const snapshot of snapshots) {
      if (snapshot.id !== metricId || snapshot.type !== "Counter") {
        continue;
      }

      const attrs = snapshot.attributes;
      const matched = Object.entries(expectedAttrs).every(
        ([key, value]) => attrs !== undefined && attrs[key] === value,
      );
      if (matched) {
        total += Number(snapshot.state.count);
      }
    }

    return total;
  });

const getHistogramCount = (
  metricId: string,
  expectedAttrs: Readonly<Record<string, string>>,
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const snapshots = yield* Metric.snapshot;
    let total = 0;

    for (const snapshot of snapshots) {
      if (snapshot.id !== metricId || snapshot.type !== "Histogram") {
        continue;
      }

      const attrs = snapshot.attributes;
      const matched = Object.entries(expectedAttrs).every(
        ([key, value]) => attrs !== undefined && attrs[key] === value,
      );
      if (matched) {
        total += snapshot.state.count;
      }
    }

    return total;
  });

const makeStripeTestLayer = (stripeWebhookSecret: string | null = "whsec_sig_test_secret") => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory({ manual: true });

  const config = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled: true,
    stripeWebhookSecret:
      stripeWebhookSecret === null
        ? Option.none()
        : Option.some(Redacted.make(stripeWebhookSecret)),
  });

  const infra = Layer.mergeAll(
    config,
    AuthServiceMemory,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(infra));

  return {
    layer: Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals))),
    runtime,
  };
};

describe("Phase 0C operability signals", () => {
  it.effect(
    "handles Stripe payment failures, action-required invoices, disputes, and refunds with dedupe, logs, metrics, and preserved billing watermark",
    () => {
      const secret = "whsec_phase0c_alert_secret";
      const logCapture = makeLogCapture();
      const env = makeStripeTestLayer(secret);

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const posthog = yield* PostHogService;
        const wsId = WorkspaceId.make("ws_sig_stripe_1");
        const ownerId = UserId.make("usr_sig_owner");

        yield* auth.registerSession({
          secondFactor: true,
          token: "sig_person",
          userId: ownerId,
        });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Signal Studio",
            ownerId,
            slug: "signal-studio",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: Headers.fromInput({ authorization: "Bearer sig_person" }) },
        );

        const sysHeaders = yield* auth.internalSystemHeaders("phase0c-test");
        yield* peal
          .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }), {
            headers: sysHeaders,
          })
          .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
        yield* env.runtime.control.drain;

        interface StripeTestObject {
          readonly amount?: number;
          readonly amount_due?: number;
          readonly amount_refunded?: number;
          readonly attempt_count?: number;
          readonly currency?: string;
          readonly customer?: string;
          readonly id?: string;
          readonly metadata?: {
            readonly planTier?: string;
            readonly workspaceId?: string;
          };
          readonly reason?: string;
          readonly status?: string;
        }

        const sendEvent = (payload: {
          readonly created: number;
          readonly data: {
            readonly object: StripeTestObject;
          };
          readonly id: string;
          readonly type: string;
        }) =>
          Effect.gen(function* () {
            const rawBody = JSON.stringify(payload);
            const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
            const signatureHeader = yield* signStripeWebhookPayload(rawBody, {
              secret,
              timestampSeconds: nowSec,
            });
            return yield* processStripeWebhook({ rawBody, signatureHeader });
          });

        // 1. Upgrade establishes tier="pro" and watermark created=5000 + captures plan_upgraded
        const upgraded = yield* sendEvent({
          created: 5_000,
          data: {
            object: {
              customer: "cus_sig_1",
              id: "sub_sig_1",
              metadata: { planTier: "pro", workspaceId: wsId },
              status: "active",
            },
          },
          id: "evt_sig_upgrade",
          type: "customer.subscription.created",
        });
        expect(upgraded.handled).toBe(true);
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("pro");
        expect((yield* store.getWorkspaceBilling(wsId))?.lastStripeEventCreated).toBe(5_000);

        // 2. invoice.payment_failed older than watermark (4500 < 5000) is STILL recorded and does NOT downgrade or roll back watermark
        const failedInvoice = yield* sendEvent({
          created: 4_500,
          data: {
            object: {
              amount_due: 2900,
              attempt_count: 2,
              currency: "usd",
              customer: "cus_sig_1",
              id: "in_sig_fail",
              metadata: { workspaceId: wsId },
            },
          },
          id: "evt_sig_inv_fail",
          type: "invoice.payment_failed",
        });
        expect(failedInvoice.handled).toBe(true);
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("pro");
        expect((yield* store.getWorkspaceBilling(wsId))?.lastStripeEventCreated).toBe(5_000);

        // Replaying the same event.id deduplicates cleanly without double-counting metrics
        const duplicateFailed = yield* sendEvent({
          created: 4_500,
          data: {
            object: {
              amount_due: 2900,
              attempt_count: 2,
              currency: "usd",
              customer: "cus_sig_1",
              id: "in_sig_fail",
              metadata: { workspaceId: wsId },
            },
          },
          id: "evt_sig_inv_fail",
          type: "invoice.payment_failed",
        });
        expect(duplicateFailed.deduplicated).toBe(true);
        expect(duplicateFailed.handled).toBe(false);

        // 3. Remaining alert event types (including dispute without workspace metadata)
        const actionRequired = yield* sendEvent({
          created: 5_100,
          data: {
            object: {
              amount_due: 2900,
              currency: "usd",
              id: "in_sig_action",
              metadata: { workspaceId: wsId },
            },
          },
          id: "evt_sig_action_req",
          type: "invoice.payment_action_required",
        });
        expect(actionRequired.handled).toBe(true);

        const unbillable = yield* sendEvent({
          created: 5_150,
          data: {
            object: {
              amount_due: 2900,
              currency: "usd",
              id: "in_sig_no_tax_location",
              metadata: { workspaceId: wsId },
            },
          },
          id: "evt_sig_finalization_failed",
          type: "invoice.finalization_failed",
        });
        expect(unbillable.handled).toBe(true);

        const disputeWithWs = yield* sendEvent({
          created: 5_200,
          data: {
            object: {
              amount: 2900,
              currency: "usd",
              id: "dp_sig_1",
              metadata: { workspaceId: wsId },
              reason: "fraudulent",
            },
          },
          id: "evt_sig_dispute_ws",
          type: "charge.dispute.created",
        });
        expect(disputeWithWs.handled).toBe(true);

        const disputeNoWs = yield* sendEvent({
          created: 5_250,
          data: {
            object: {
              amount: 2900,
              currency: "usd",
              id: "dp_sig_orphan",
              reason: "product_not_received",
            },
          },
          id: "evt_sig_dispute_orphan",
          type: "charge.dispute.created",
        });
        expect(disputeNoWs.handled).toBe(true);
        expect(disputeNoWs.workspaceId).toBeNull();

        const refunded = yield* sendEvent({
          created: 5_300,
          data: {
            object: {
              amount_refunded: 2900,
              currency: "usd",
              id: "ch_sig_refund",
              metadata: { workspaceId: wsId },
            },
          },
          id: "evt_sig_refund",
          type: "charge.refunded",
        });
        expect(refunded.handled).toBe(true);

        // 4. Cancellation emits plan_canceled funnel event
        const canceled = yield* sendEvent({
          created: 5_400,
          data: {
            object: {
              customer: "cus_sig_1",
              id: "sub_sig_1",
              metadata: { workspaceId: wsId },
            },
          },
          id: "evt_sig_cancel",
          type: "customer.subscription.deleted",
        });
        expect(canceled.handled).toBe(true);

        const auditEvents = yield* store.listAuditEvents(wsId);
        const auditActions = new Set(auditEvents.map((event) => event.action));
        expect(auditActions.has("billing.stripe.invoice.payment_failed")).toBe(true);
        expect(auditActions.has("billing.stripe.invoice.payment_action_required")).toBe(true);
        expect(auditActions.has("billing.stripe.invoice.finalization_failed")).toBe(true);
        expect(auditActions.has("billing.stripe.charge.dispute.created")).toBe(true);
        expect(auditActions.has("billing.stripe.charge.refunded")).toBe(true);

        const devLogs = yield* store.listDeveloperLogs(wsId);
        const loggedSummaries = devLogs.map((log) => log.requestSummary);
        expect(loggedSummaries.some((summary) => summary.includes("invoice.payment_failed"))).toBe(
          true,
        );
        expect(loggedSummaries.some((summary) => summary.includes("charge.dispute.created"))).toBe(
          true,
        );
        expect(loggedSummaries.some((summary) => summary.includes("charge.refunded"))).toBe(true);

        // Exact alert metrics (dedupe ensured invoice.payment_failed stayed at 1!)
        const invFailedCount = yield* getCounterValue("peal.billing.webhook_alerts", {
          event_type: "invoice.payment_failed",
          workspace_resolved: "true",
        });
        expect(invFailedCount).toBe(1);
        const actionReqCount = yield* getCounterValue("peal.billing.webhook_alerts", {
          event_type: "invoice.payment_action_required",
          workspace_resolved: "true",
        });
        expect(actionReqCount).toBe(1);
        const disputeWsCount = yield* getCounterValue("peal.billing.webhook_alerts", {
          event_type: "charge.dispute.created",
          workspace_resolved: "true",
        });
        expect(disputeWsCount).toBe(1);
        const disputeOrphanCount = yield* getCounterValue("peal.billing.webhook_alerts", {
          event_type: "charge.dispute.created",
          workspace_resolved: "false",
        });
        expect(disputeOrphanCount).toBe(1);
        const refundedCount = yield* getCounterValue("peal.billing.webhook_alerts", {
          event_type: "charge.refunded",
          workspace_resolved: "true",
        });
        expect(refundedCount).toBe(1);

        // Warnings emitted without leaking secrets
        const alertLogs = logCapture.entries.filter((entry) =>
          entry.message.includes("Stripe billing alert webhook received"),
        );
        expect(alertLogs.length).toBe(6);
        expect(JSON.stringify(alertLogs)).not.toContain(secret);

        const capturedFunnel = yield* posthog.getCapturedEvents;
        expect(capturedFunnel.map((event) => event.event)).toEqual([
          "plan_upgraded",
          "plan_canceled",
        ]);
      }).pipe(
        Effect.provide([env.layer, logCapture.layer]),
        Effect.provideService(Metric.MetricRegistry, new Map()),
      );
    },
  );

  it.effect(
    "emits redacted logs and error metrics on Stripe webhook 503 config and 400 signature/payload failures",
    () => {
      const secret = "whsec_sig_never_log_this";
      const logCapture = makeLogCapture();

      return Effect.gen(function* () {
        const missingSecretEnv = makeStripeTestLayer(null);
        const missingExit = yield* Effect.exit(
          processStripeWebhook({
            rawBody: "{}",
            signatureHeader: "t=1,v1=deadbeef",
          }).pipe(Effect.provide(missingSecretEnv.layer)),
        );
        expect(Exit.isFailure(missingExit)).toBe(true);

        const activeEnv = makeStripeTestLayer(secret);
        const badSigExit = yield* Effect.exit(
          processStripeWebhook({
            rawBody: '{"id":"evt_bad","type":"invoice.paid","data":{"object":{}}}',
            signatureHeader: "t=1,v1=bad_signature_value_xyz",
          }).pipe(Effect.provide(activeEnv.layer)),
        );
        expect(Exit.isFailure(badSigExit)).toBe(true);

        const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const malformedRaw = "{not-json";
        const validSig = yield* signStripeWebhookPayload(malformedRaw, {
          secret,
          timestampSeconds: nowSec,
        });
        const malformedExit = yield* Effect.exit(
          processStripeWebhook({
            rawBody: malformedRaw,
            signatureHeader: validSig,
          }).pipe(Effect.provide(activeEnv.layer)),
        );
        expect(Exit.isFailure(malformedExit)).toBe(true);

        const configErrCount = yield* getCounterValue("peal.billing.webhook_errors", {
          stage: "config",
          status_code: "503",
        });
        expect(configErrCount).toBe(1);
        const signatureErrCount = yield* getCounterValue("peal.billing.webhook_errors", {
          stage: "signature",
          status_code: "400",
        });
        expect(signatureErrCount).toBe(1);
        const payloadErrCount = yield* getCounterValue("peal.billing.webhook_errors", {
          stage: "payload",
          status_code: "400",
        });
        expect(payloadErrCount).toBe(1);

        const serializedLogs = JSON.stringify(logCapture.entries);
        expect(serializedLogs).not.toContain(secret);
        expect(serializedLogs).not.toContain("bad_signature_value_xyz");
        expect(serializedLogs).not.toContain("{not-json");
      }).pipe(
        Effect.provide(logCapture.layer),
        Effect.provideService(Metric.MetricRegistry, new Map()),
      );
    },
  );

  it.effect(
    "classifies AdAdapterError kinds accurately and increments peal.ads.adapter_errors for Meta and Google Ads failures",
    () =>
      Effect.gen(function* () {
        expect(
          classifyAdAdapterError("meta", { _tag: "Unauthorized", message: "expired" }).kind,
        ).toBe("auth_expired");
        expect(classifyAdAdapterError("google", { _tag: "PermissionDenied" }).kind).toBe(
          "permission_denied",
        );
        expect(classifyAdAdapterError("meta", { status: 429, message: "rate limit" }).kind).toBe(
          "rate_limited",
        );
        expect(
          classifyAdAdapterError("google", { statusCode: 400, message: "bad filter" }).kind,
        ).toBe("invalid_request");
        expect(classifyAdAdapterError("meta", new Error("ECONNRESET socket hang up")).kind).toBe(
          "network_error",
        );
        expect(classifyAdAdapterError("google", "completely unexpected glitch").kind).toBe(
          "unknown",
        );

        const fakeMetaClient = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ error: { message: "Rate limit hit" } }), {
                headers: { "content-type": "application/json" },
                status: 429,
              }),
            ),
          ),
        );
        const metaAdapter = makeMetaAdsAdapter(fakeMetaClient);

        // Invalid budget string -> invalid_request
        const badBudgetExit = yield* Effect.exit(
          metaAdapter.applyAndVerify({
            credentials: {
              accessToken: Redacted.make("tok_meta"),
              currency: "USD",
              externalAccountId: "act_123",
            },
            field: "daily_budget",
            kind: "boostOrganicPost",
            proposedValue: "$50 -> $100",
            targetRef: "123_456",
          }),
        );
        expect(Exit.isFailure(badBudgetExit)).toBe(true);

        // Upstream 429 -> rate_limited (advance TestClock through @distilled.cloud retry backoff)
        const rateLimitFiber = yield* Effect.forkChild(
          Effect.exit(
            metaAdapter.fetchCampaignSnapshots({
              attributionWindow: "7d_click",
              conversionAction: "purchase",
              credentials: {
                accessToken: Redacted.make("tok_meta"),
                currency: "USD",
                externalAccountId: "act_123",
              },
            }),
          ),
        );
        for (let step = 0; step < 10; step += 1) {
          yield* TestClock.adjust(Duration.seconds(60));
          if (rateLimitFiber.pollUnsafe() !== undefined) {
            break;
          }
        }
        const metaRateLimitExit = yield* Fiber.join(rateLimitFiber);
        expect(Exit.isFailure(metaRateLimitExit)).toBe(true);

        // Google Ads missing developer token -> permission_denied
        const fakeGoogleClient = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ error: { message: "Unauthorized" } }), {
                headers: { "content-type": "application/json" },
                status: 401,
              }),
            ),
          ),
        );
        const googleNoDevToken = makeGoogleAdsAdapter(fakeGoogleClient, {
          requireDeveloperToken: true,
        });
        const devTokenExit = yield* Effect.exit(
          googleNoDevToken.fetchCampaignSnapshots({
            attributionWindow: "7d_click",
            conversionAction: "all",
            credentials: {
              accessToken: Redacted.make("tok_google"),
              currency: "USD",
              externalAccountId: "123-456-7890",
            },
          }),
        );
        expect(Exit.isFailure(devTokenExit)).toBe(true);

        // Google Ads HTTP 401 -> auth_expired
        const googleAuthFail = makeGoogleAdsAdapter(fakeGoogleClient, {
          developerToken: "dev_tok_synth",
        });
        const google401Exit = yield* Effect.exit(
          googleAuthFail.fetchCampaignSnapshots({
            attributionWindow: "7d_click",
            conversionAction: "all",
            credentials: {
              accessToken: Redacted.make("tok_google"),
              currency: "USD",
              externalAccountId: "123-456-7890",
            },
          }),
        );
        expect(Exit.isFailure(google401Exit)).toBe(true);

        const metaInvalidCount = yield* getCounterValue("peal.ads.adapter_errors", {
          kind: "invalid_request",
          network: "meta",
        });
        expect(metaInvalidCount).toBe(1);
        const metaRateLimitCount = yield* getCounterValue("peal.ads.adapter_errors", {
          kind: "rate_limited",
          network: "meta",
        });
        expect(metaRateLimitCount).toBe(1);
        const googlePermCount = yield* getCounterValue("peal.ads.adapter_errors", {
          kind: "permission_denied",
          network: "google",
        });
        expect(googlePermCount).toBe(1);
        const googleAuthCount = yield* getCounterValue("peal.ads.adapter_errors", {
          kind: "auth_expired",
          network: "google",
        });
        expect(googleAuthCount).toBe(1);
      }).pipe(Effect.provideService(Metric.MetricRegistry, new Map())),
  );

  it.effect(
    "emits redacted OAuth failure logs and peal.oauth.failures metrics before ?oauth_error= redirects",
    () => {
      const logCapture = makeLogCapture();
      const registry: Metric.MetricRegistry = new Map();

      return Effect.gen(function* () {
        expect(sanitizeOAuthErrorCode("access_denied")).toBe("access_denied");
        expect(sanitizeOAuthErrorCode("code=secret_tok&state=xyz")).toBe("provider_error");
        const sanitized = yield* recordOAuthFailure({
          errorCode: "token=never_log_this_secret&foo=bar",
          kind: "social",
          provider: "x",
        });
        expect(sanitized).toBe("provider_error");

        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const config = ServerConfigTest({ apiUrl, appUrl });
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();
        const runtime = makePealRuntimeInMemory();
        const infra = Layer.mergeAll(
          config,
          AuthServiceMemory,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          PublicHttpFake(() => Effect.die("unexpected outbound HTTP")),
        );
        const vault = TokenVaultLive.pipe(Layer.provide(infra));
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        ).pipe(Layer.provide(infra));
        const fullLayer = Layer.mergeAll(
          infra,
          vault,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        const reqContext = yield* Effect.context<never>().pipe(
          Effect.provide(logCapture.layer),
          Effect.provideService(Metric.MetricRegistry, registry),
        );

        const seedOAuthState = Layer.effectDiscard(
          Effect.gen(function* () {
            const store = yield* OperationalStore;
            yield* store.saveOAuthState({
              codeVerifier: "verifier_secret_value",
              connectTokenHash: null,
              expiresAtMs: Date.now() + 60_000,
              kind: "social",
              provider: "linkedin",
              redirectAfter: `${appUrl}/ws_1/settings/connections`,
              state: "ost_secret_state_123",
              workspaceId: "ws_1",
            });
          }),
        );

        const { dispose, handler } = HttpRouter.toWebHandler(
          Layer.mergeAll(OAuthConnectRoutes, seedOAuthState).pipe(Layer.provide(fullLayer)),
        );
        try {
          const cookie =
            formatOAuthStateSetCookie("ost_secret_state_123", { appUrl, apiUrl }).split(";")[0] ??
            "";
          const response = yield* Effect.promise(() =>
            handler(
              new Request(
                `${apiUrl}/api/oauth/social/linkedin/callback?error=access_denied&state=ost_secret_state_123&code=auth_code_secret`,
                { headers: { cookie } },
              ),
              reqContext,
            ),
          );
          expect(response.status).toBe(302);
          expect(response.headers.get("location") ?? "").toContain("oauth_error=access_denied");
        } finally {
          yield* Effect.promise(dispose);
        }

        const xOAuthFailures = yield* getCounterValue("peal.oauth.failures", {
          error_code: "provider_error",
          provider: "x",
        });
        expect(xOAuthFailures).toBe(1);
        const linkedinOAuthFailures = yield* getCounterValue("peal.oauth.failures", {
          error_code: "access_denied",
          provider: "linkedin",
        });
        expect(linkedinOAuthFailures).toBe(1);

        const serializedLogs = JSON.stringify(logCapture.entries);
        expect(serializedLogs).toContain("OAuth connect flow failed");
        expect(serializedLogs).not.toContain("ost_secret_state_123");
        expect(serializedLogs).not.toContain("auth_code_secret");
        expect(serializedLogs).not.toContain("never_log_this_secret");
      }).pipe(
        Effect.provide(logCapture.layer),
        Effect.provideService(Metric.MetricRegistry, registry),
      );
    },
  );

  it.effect(
    "records redacted HTTP request, error, and duration metrics across /healthz, /rpc, /api/mcp, /api/oauth/*, and /api/auth/*",
    () =>
      Effect.gen(function* () {
        expect(normalizeHttpRoute("/v1/WorkspaceAds/ws_secret_123/watch")).toBe(
          "/v1/WorkspaceAds/:key/watch",
        );
        expect(normalizeHttpRoute("/api/oauth/social/linkedin/callback")).toBe(
          "/api/oauth/social/:platform/callback",
        );
        expect(normalizeHttpRoute("/api/public/review/rev_secret_token_999/decisions")).toBe(
          "/api/public/review/:token/decisions",
        );
        expect(normalizeHttpRoute("/api/workspaces/ws_1/review-batches/rvb_99")).toBe(
          "/api/workspaces/:workspaceId/review-batches/:reviewBatchId",
        );
        expect(normalizeHttpRoute("/api/workspaces/ws_1/review-batches")).toBe(
          "/api/workspaces/:workspaceId/review-batches",
        );
        expect(normalizeHttpRoute("/api/workspaces/ws_1/other/rvb_99")).toBe("/api/workspaces/*");
        expect(normalizeHttpRoute("/api/auth/sign-in/email")).toBe("/api/auth/*");
        expect(normalizeHttpRoute("/rpc")).toBe("/rpc");
        expect(normalizeHttpRoute("/definitely-unknown/ws_abc")).toBe("/other");

        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const config = ServerConfigTest({ apiUrl, appUrl });
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();
        const runtime = makePealRuntimeInMemory();
        const core = Layer.mergeAll(
          config,
          AuthServiceMemory,
          OperationalStoreMemory,
          MailerMemory,
          MediaStorageMemory,
          PostHogServiceMemory,
          PublicHttpFake(() => Effect.die("unexpected outbound HTTP")),
        );
        const betterAuth = PealBetterAuthLive.pipe(Layer.provide(core));
        const vault = TokenVaultLive.pipe(Layer.provide(core));
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        ).pipe(Layer.provide(core));
        const fullLayer = Layer.mergeAll(
          core,
          betterAuth,
          vault,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        const registry: Metric.MetricRegistry = new Map();
        const reqContext = Context.make(Metric.MetricRegistry, registry);
        const { dispose, handler } = HttpRouter.toWebHandler(
          PealFullServerRoutes.pipe(Layer.provide(fullLayer)),
        );

        try {
          const healthRes = yield* Effect.promise(() =>
            handler(new Request(`${apiUrl}/healthz`), reqContext),
          );
          expect(healthRes.status).toBe(200);

          const mcpRes = yield* Effect.promise(() =>
            handler(new Request(`${apiUrl}/api/mcp`, { method: "POST" }), reqContext),
          );
          expect(mcpRes.status).toBe(401);

          const oauthRes = yield* Effect.promise(() =>
            handler(
              new Request(
                `${apiUrl}/api/oauth/social/x/callback?code=secret_code_abc&state=secret_state_def`,
              ),
              reqContext,
            ),
          );
          expect(oauthRes.status).toBe(400);

          const authRes = yield* Effect.promise(() =>
            handler(new Request(`${apiUrl}/api/auth/get-session`), reqContext),
          );
          expect(authRes.status).toBeGreaterThanOrEqual(200);

          const rpcRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/rpc`, {
                body: "[]",
                headers: { "content-type": "application/json" },
                method: "POST",
              }),
              reqContext,
            ),
          );
          expect(rpcRes.status).toBeGreaterThanOrEqual(200);

          const notFoundRes = yield* Effect.promise(() =>
            handler(new Request(`${apiUrl}/api/ready`), reqContext),
          );
          expect(notFoundRes.status).toBe(404);
        } finally {
          yield* Effect.promise(dispose);
        }

        const snapshots = yield* Metric.snapshot.pipe(
          Effect.provideService(Metric.MetricRegistry, registry),
        );
        const serializedSnapshots = JSON.stringify(snapshots);
        expect(serializedSnapshots).not.toContain("secret_code_abc");
        expect(serializedSnapshots).not.toContain("secret_state_def");

        yield* Effect.gen(function* () {
          const healthCount = yield* getCounterValue("peal.http.requests", {
            method: "GET",
            route: "/healthz",
            status_code: "200",
          });
          expect(healthCount).toBe(1);
          const healthDurationCount = yield* getHistogramCount("peal.http.duration_ms", {
            method: "GET",
            route: "/healthz",
            status_class: "2xx",
          });
          expect(healthDurationCount).toBe(1);
          const mcpErrCount = yield* getCounterValue("peal.http.errors", {
            method: "POST",
            route: "/api/mcp",
            status_code: "401",
          });
          expect(mcpErrCount).toBe(1);
          const oauthErrCount = yield* getCounterValue("peal.http.errors", {
            method: "GET",
            route: "/api/oauth/social/:platform/callback",
            status_code: "400",
          });
          expect(oauthErrCount).toBe(1);
          const authReqCount = yield* getCounterValue("peal.http.requests", {
            method: "GET",
            route: "/api/auth/*",
          });
          expect(authReqCount).toBe(1);
          const rpcReqCount = yield* getCounterValue("peal.http.requests", {
            method: "POST",
            route: "/rpc",
          });
          expect(rpcReqCount).toBe(1);
          const notFoundReqCount = yield* getCounterValue("peal.http.requests", {
            method: "GET",
            route: "/other",
            status_class: "4xx",
            status_code: "404",
          });
          expect(notFoundReqCount).toBe(1);
          const notFoundErrCount = yield* getCounterValue("peal.http.errors", {
            method: "GET",
            route: "/other",
            status_class: "4xx",
            status_code: "404",
          });
          expect(notFoundErrCount).toBe(1);
          const false500ReqCount = yield* getCounterValue("peal.http.requests", {
            method: "GET",
            route: "/other",
            status_class: "5xx",
            status_code: "500",
          });
          expect(false500ReqCount).toBe(0);
          const false500ErrCount = yield* getCounterValue("peal.http.errors", {
            method: "GET",
            route: "/other",
            status_class: "5xx",
            status_code: "500",
          });
          expect(false500ErrCount).toBe(0);
        }).pipe(Effect.provideService(Metric.MetricRegistry, registry));
      }),
  );

  it.effect(
    "attaches $groups without $process_person_profile: false on PostHogServiceLive workspace events",
    () =>
      Effect.gen(function* () {
        const capturedBodies = yield* Ref.make<readonly string[]>([]);
        const decoder = new TextDecoder();
        const config = ServerConfigTest({
          posthogHost: "https://eu.i.posthog.com",
          posthogPublicKey: Option.some("phc_synthetic_test_key"),
        });
        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            const text =
              request.body._tag === "Uint8Array" ? decoder.decode(request.body.body) : "";
            yield* Ref.update(capturedBodies, (items) => [...items, text]);

            return HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }));
          }),
        );

        const wsId = WorkspaceId.make("ws_ph_groups_1");
        yield* Effect.gen(function* () {
          const posthog = yield* PostHogService;
          yield* posthog.capture({
            distinctId: "usr_groups_test",
            event: "connection_connected",
            properties: { platform: "linkedin" },
            workspaceId: wsId,
          });
        }).pipe(
          Effect.provide(PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(config, fakeHttp)))),
        );

        const bodies = yield* Ref.get(capturedBodies);
        expect(bodies.length).toBe(1);
        const decoded = yield* Schema.decodeEffect(
          Schema.fromJsonString(
            Schema.Struct({
              event: Schema.String,
              properties: Schema.Struct({
                $groups: Schema.Struct({ workspace: Schema.String }),
                $process_person_profile: Schema.optional(Schema.Boolean),
                workspace_id: Schema.String,
              }),
            }),
          ),
        )(bodies[0] ?? "{}");
        expect(decoded.properties.$groups.workspace).toBe(wsId);
        expect(decoded.properties.workspace_id).toBe(wsId);
        expect(decoded.properties.$process_person_profile).toBeUndefined();
      }),
  );

  const posthogIngestCfg = ServerConfigTest({
    posthogHost: "https://eu.i.posthog.com",
    posthogPublicKey: Option.some("phc_synthetic_test_key"),
  });

  it.effect("returns from capture at once when PostHog never answers, then warns", () =>
    Effect.gen(function* () {
      const logCapture = makeLogCapture();
      const hangingHttp = PublicHttpFake(() => Effect.never);

      yield* Effect.gen(function* () {
        const posthog = yield* PostHogService;
        const capturing = yield* posthog
          .capture({ distinctId: "usr_hanging", event: "user_signed_up" })
          .pipe(
            Effect.andThen(Clock.currentTimeMillis),
            Effect.forkChild({ startImmediately: true }),
          );
        yield* TestClock.adjust(Duration.seconds(15));

        const returnedAtMs = yield* Fiber.join(capturing);
        expect(returnedAtMs).toBe(0);
        const events = yield* posthog.getCapturedEvents;
        expect(events).toHaveLength(1);
      }).pipe(
        Effect.provide([
          PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(posthogIngestCfg, hangingHttp))),
          logCapture.layer,
        ]),
      );

      const warnings = logCapture.entries.filter((entry) => entry.level === "Warn");
      expect(warnings.map((entry) => entry.annotations)).toEqual([
        { errorTag: "HttpClientError", event: "user_signed_up" },
      ]);
    }),
  );

  it.effect("stops an unanswered capture when the PostHog layer closes", () =>
    Effect.gen(function* () {
      const interrupted = yield* Ref.make(0);
      const hangingHttp = PublicHttpFake(() =>
        Effect.never.pipe(Effect.onInterrupt(() => Ref.update(interrupted, (count) => count + 1))),
      );
      const scope = yield* Scope.make();
      const services = yield* Layer.buildWithScope(
        PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(posthogIngestCfg, hangingHttp))),
        scope,
      );
      yield* Context.get(services, PostHogService).capture({
        distinctId: "usr_closing",
        event: "user_signed_up",
      });
      const interruptedByCapture = yield* Ref.get(interrupted);
      expect(interruptedByCapture).toBe(0);

      yield* Scope.close(scope, Exit.void);
      const interruptedByClose = yield* Ref.get(interrupted);
      expect(interruptedByClose).toBe(1);
    }),
  );

  it.effect("records a failed capture as an error span and a warning without the person's id", () =>
    Effect.gen(function* () {
      const logCapture = makeLogCapture();
      const spans: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);

          return span;
        },
      });
      const failingHttp = PublicHttpFake((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              description: "synthetic connection reset",
              request,
            }),
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const posthog = yield* PostHogService;
        yield* posthog.capture({ distinctId: "usr_failing", event: "plan_upgraded" });
      }).pipe(
        Effect.provide([
          PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(posthogIngestCfg, failingHttp))),
          logCapture.layer,
        ]),
        Effect.provideService(Tracer.Tracer, tracer),
      );

      const failedSends = spans.filter(
        (span) =>
          span.kind === "client" &&
          span.status._tag === "Ended" &&
          Exit.isFailure(span.status.exit),
      );
      expect(failedSends.length).toBeGreaterThanOrEqual(1);
      const warnings = logCapture.entries.filter((entry) => entry.level === "Warn");
      expect(warnings.map((entry) => entry.annotations)).toEqual([
        { errorTag: "HttpClientError", event: "plan_upgraded" },
      ]);
      expect(JSON.stringify(logCapture.entries)).not.toContain("usr_failing");
    }),
  );

  it.effect("stamps each PostHog event with the time it was captured, not sent", () =>
    Effect.gen(function* () {
      const bodies: string[] = [];
      const decoder = new TextDecoder();
      const slowHttp = PublicHttpFake((request) =>
        Effect.sleep(Duration.seconds(3)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              bodies.push(
                request.body._tag === "Uint8Array" ? decoder.decode(request.body.body) : "",
              );

              return { body: "{}", status: 200 };
            }),
          ),
        ),
      );
      yield* TestClock.setTime(Date.UTC(2026, 11, 20, 9, 0, 0));

      yield* Effect.gen(function* () {
        const posthog = yield* PostHogService;
        yield* posthog
          .capture({ distinctId: "usr_timed", event: "user_signed_up" })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* TestClock.adjust(Duration.seconds(10));
      }).pipe(
        Effect.provide(
          PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(posthogIngestCfg, slowHttp))),
        ),
      );

      expect(bodies).toHaveLength(1);
      const sent = yield* Schema.decodeEffect(
        Schema.fromJsonString(Schema.Struct({ timestamp: Schema.String })),
      )(bodies[0] ?? "{}");
      expect(sent.timestamp).toBe("2026-12-20T09:00:00.000Z");
    }),
  );

  it.effect(
    "warns once per instance when PostHogServiceLive drops funnel capture in production",
    () =>
      Effect.gen(function* () {
        const logCapture = makeLogCapture();
        const config = ServerConfigTest({
          nodeEnv: "production",
          posthogPublicKey: Option.none(),
        });
        const fakeHttp = PublicHttpFake((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))),
        );
        const fakeClient = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response(null, { status: 200 })),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const posthog = yield* PostHogService;
          yield* posthog.capture({ distinctId: "usr_prod_1", event: "user_signed_up" });
          yield* posthog.capture({ distinctId: "usr_prod_2", event: "mcp_connected" });
        }).pipe(
          Effect.provide([
            PostHogServiceLive.pipe(Layer.provide(Layer.mergeAll(config, fakeHttp, fakeClient))),
            logCapture.layer,
          ]),
        );

        const warnings = logCapture.entries.filter(
          (entry) => entry.level === "Warn" && entry.message.includes("POSTHOG_PUBLIC_KEY"),
        );
        expect(warnings.length).toBe(1);
        expect(warnings[0]?.annotations["event"]).toBe("user_signed_up");
      }),
  );

  it.effect(
    "never reports purged=true without calling PostHog when erasure credentials are unset",
    () =>
      Effect.gen(function* () {
        const logCapture = makeLogCapture();
        const unconfiguredCalls = yield* Ref.make(0);
        const fakeHttp = PublicHttpFake((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))),
        );
        const countingHttpClient = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Ref.update(unconfiguredCalls, (count) => count + 1).pipe(
              Effect.as(HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))),
            ),
          ),
        );

        // 1. All PostHog vars unset: logs warning, returns false, records no erasures,
        //    and ErasureCascadeLive still deletes local data while reporting purged=false.
        const selfHostCfg = ServerConfigTest({
          nodeEnv: "production",
          posthogApiKey: Option.none(),
          posthogProjectId: Option.none(),
          posthogPublicKey: Option.none(),
        });
        const selfHostPosthog = PostHogServiceLive.pipe(
          Layer.provide(Layer.mergeAll(selfHostCfg, fakeHttp, countingHttpClient)),
        );
        const selfHostDeps = Layer.mergeAll(
          OperationalStoreMemory,
          MediaStorageMemory,
          selfHostPosthog,
        );
        const testRuntimeContext = {
          Type: "Peal.TestRuntimeContext",
          env: {},
          get: <T>() => Effect.succeed<T | undefined>(undefined),
          id: "test-gdpr-unconfigured",
          set: (key: string) => Effect.succeed(key),
        };
        const wsId = WorkspaceId.make("ws_gdpr_unconfigured");
        const ownerId = UserId.make("usr_gdpr_owner");

        const result = yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const posthog = yield* PostHogService;
          const notifier = yield* ErasureNotifier;
          yield* store.upsertMembership({
            email: "owner@peal.example",
            mfaEnabled: false,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const cascade = yield* eraseWorkspaceCascade({ actorUserId: ownerId, workspaceId: wsId });
          const notifierReply = yield* notifier.purgeWorkspace({
            erasedBy: ownerId,
            workspaceId: wsId,
          });
          const erasures = yield* posthog.getErasures;
          const remainingMembers = yield* store.listWorkspaceMembers(wsId);

          return { cascade, erasures, notifierReply, remainingMembers };
        }).pipe(
          Effect.provide([
            selfHostDeps,
            ErasureCascadeLive.pipe(Layer.provide(selfHostDeps)),
            Layer.succeed(RuntimeContext, testRuntimeContext),
            logCapture.layer,
          ]),
        );

        expect(result.cascade.posthogPurged).toBe(false);
        expect(result.cascade.erasedMembers).toBe(0);
        expect(result.notifierReply).toEqual({ purged: false });
        expect(result.erasures).toEqual([]);
        expect(result.remainingMembers).toEqual([]);
        const unconfiguredCallCount = yield* Ref.get(unconfiguredCalls);
        expect(unconfiguredCallCount).toBe(0);
        expect(
          logCapture.entries.some(
            (entry) => entry.level === "Warn" && entry.message.includes("purged=false"),
          ),
        ).toBe(true);

        // 2. Ingestion enabled (POSTHOG_PUBLIC_KEY set) without erasure creds: fails closed.
        const partialCfg = ServerConfigTest({
          nodeEnv: "production",
          posthogApiKey: Option.none(),
          posthogProjectId: Option.none(),
          posthogPublicKey: Option.some("phc_synthetic_key"),
        });
        const partialExit = yield* Effect.gen(function* () {
          const posthog = yield* PostHogService;
          return yield* posthog.erasePersons(["usr_gdpr_partial"]);
        }).pipe(
          Effect.provide(
            PostHogServiceLive.pipe(
              Layer.provide(Layer.mergeAll(partialCfg, fakeHttp, countingHttpClient)),
            ),
          ),
          Effect.exit,
        );
        expect(Exit.isFailure(partialExit)).toBe(true);

        // 3. Upstream PostHog delete failure: getErasures does not record un-erased IDs.
        const failingCfg = ServerConfigTest({
          nodeEnv: "production",
          posthogApiKey: Option.some(Redacted.make("phx_personal_key")),
          posthogProjectId: Option.some("42"),
          posthogPublicKey: Option.some("phc_synthetic_key"),
        });
        const failingHttpClient = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response("bad request", { status: 400 })),
            ),
          ),
        );
        const failOutcome = yield* Effect.gen(function* () {
          const posthog = yield* PostHogService;
          const exit = yield* Effect.exit(posthog.erasePersons(["usr_gdpr_fail"]));
          const erasures = yield* posthog.getErasures;

          return { erasures, exit };
        }).pipe(
          Effect.provide(
            PostHogServiceLive.pipe(
              Layer.provide(Layer.mergeAll(failingCfg, fakeHttp, failingHttpClient)),
            ),
          ),
        );
        expect(Exit.isFailure(failOutcome.exit)).toBe(true);
        expect(failOutcome.erasures).toEqual([]);
      }),
  );

  it.effect(
    "suppresses server-side PostHog funnel events for GDPR Art. 21 opted-out users and workspaces and fails closed on store errors",
    () =>
      Effect.gen(function* () {
        const sentPayloadsRef = yield* Ref.make<readonly string[]>([]);
        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            const rawBody =
              request.body._tag === "Uint8Array"
                ? (request.body.text ?? new TextDecoder().decode(request.body.body))
                : "";
            yield* Ref.update(sentPayloadsRef, (items) => [...items, rawBody]);

            return { body: '{"status":1}', status: 200 };
          }),
        );
        const noopHttpClient = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })),
            ),
          ),
        );
        const config = ServerConfigTest({
          nodeEnv: "production",
          posthogPublicKey: Option.some("phc_synthetic_optout_key"),
        });

        const baseDeps = Layer.mergeAll(config, fakeHttp, noopHttpClient, OperationalStoreMemory);
        const fullLayer = Layer.mergeAll(
          baseDeps,
          PostHogServiceLive.pipe(Layer.provide(baseDeps)),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const posthog = yield* PostHogService;

          const optedOutUser = "usr_art21_opted_out";
          const activeUser = "usr_art21_active";
          const optedOutWorkspace = WorkspaceId.make("ws_art21_opted_out");
          const activeWorkspace = WorkspaceId.make("ws_art21_active");

          yield* store.recordAnalyticsOptOut(optedOutUser);
          yield* store.recordAnalyticsOptOut(optedOutWorkspace);

          // 1. User-level Art. 21 opt-out suppresses event
          yield* posthog.capture({
            distinctId: optedOutUser,
            event: "user_signed_up",
            workspaceId: activeWorkspace,
          });
          // 2. Workspace-level Art. 21 opt-out suppresses event even for another user
          yield* posthog.capture({
            distinctId: activeUser,
            event: "first_post_scheduled",
            workspaceId: optedOutWorkspace,
          });
          // 3. Non-opted-out user & workspace is captured normally
          yield* posthog.capture({
            distinctId: activeUser,
            event: "connection_connected",
            workspaceId: activeWorkspace,
          });

          const capturedAfterOptOut = yield* posthog.getCapturedEvents;
          expect(capturedAfterOptOut.map((event) => `${event.distinctId}:${event.event}`)).toEqual([
            `${activeUser}:connection_connected`,
          ]);

          // 4. Removing opt-out allows future events again
          yield* store.removeAnalyticsOptOut(optedOutUser);
          yield* posthog.capture({
            distinctId: optedOutUser,
            event: "plan_upgraded",
            workspaceId: activeWorkspace,
          });

          const capturedAfterRestore = yield* posthog.getCapturedEvents;
          expect(capturedAfterRestore.map((event) => `${event.distinctId}:${event.event}`)).toEqual(
            [`${activeUser}:connection_connected`, `${optedOutUser}:plan_upgraded`],
          );

          // 5. Erasure removes opt-out records cleanly
          yield* store.recordAnalyticsOptOut(optedOutUser);
          const userOptedOutBefore = yield* store.isAnalyticsOptedOut([optedOutUser]);
          expect(userOptedOutBefore).toBe(true);
          yield* store.deleteUserData(optedOutUser);
          const userOptedOutAfter = yield* store.isAnalyticsOptedOut([optedOutUser]);
          expect(userOptedOutAfter).toBe(false);

          const workspaceOptedOutBefore = yield* store.isAnalyticsOptedOut([optedOutWorkspace]);
          expect(workspaceOptedOutBefore).toBe(true);
          yield* store.deleteWorkspaceData(optedOutWorkspace);
          const workspaceOptedOutAfter = yield* store.isAnalyticsOptedOut([optedOutWorkspace]);
          expect(workspaceOptedOutAfter).toBe(false);
        }).pipe(Effect.provide(fullLayer));

        const sentPayloads = yield* Ref.get(sentPayloadsRef);
        expect(sentPayloads).toHaveLength(2);
        expect(sentPayloads[0]).toContain("connection_connected");
        expect(sentPayloads[1]).toContain("plan_upgraded");
        expect(sentPayloads.join("\n")).not.toContain("user_signed_up");
        expect(sentPayloads.join("\n")).not.toContain("first_post_scheduled");

        // 6. Fail-closed on store error: suppresses event instead of leaking analytics
        const failClosedSentRef = yield* Ref.make<number>(0);
        const failClosedHttp = PublicHttpFake(() =>
          Ref.update(failClosedSentRef, (count) => count + 1).pipe(
            Effect.as({ body: '{"status":1}', status: 200 }),
          ),
        );
        const failingStoreLayer = Layer.effect(
          OperationalStore,
          Effect.map(OperationalStore, (inner) => ({
            ...inner,
            isAnalyticsOptedOut: () =>
              Effect.fail(new OperationalStoreError({ reason: "transient db error" })),
          })),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const failClosedDeps = Layer.mergeAll(
          config,
          failClosedHttp,
          noopHttpClient,
          failingStoreLayer,
        );
        yield* Effect.gen(function* () {
          const posthog = yield* PostHogService;
          yield* posthog.capture({
            distinctId: "usr_fail_closed",
            event: "user_signed_up",
          });
          const failClosedCaptured = yield* posthog.getCapturedEvents;
          expect(failClosedCaptured).toEqual([]);
        }).pipe(Effect.provide(PostHogServiceLive.pipe(Layer.provide(failClosedDeps))));

        const failClosedSentCount = yield* Ref.get(failClosedSentRef);
        expect(failClosedSentCount).toBe(0);
      }),
  );
});
