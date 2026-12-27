import { describe, expect, it } from "@effect/vitest";
import { PealApi, RegisterWebhookEndpoint } from "@peal/domain";
import { WebhookEndpointId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { validateRedirectUrl } from "../src/http/PublicRestHandlers.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake, SsrfBlockedError } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { makeConnectionHarness, seedConnectionWorkspace } from "./connection-harness.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("Retention pruning for unbounded operational and platform tables", () => {
  it.effect(
    "prunes webhook deliveries (30d), webhook DLQ (30d), expired/revoked visitor tokens (30d), soft-deleted media assets (30d), terminal upload sessions (7d), and Stripe events (90d)",
    () =>
      Effect.gen(function* () {
        const opStore = yield* OperationalStore;
        const platformStore = yield* PlatformStore;
        const wsId = "ws_retention_hardening";

        yield* TestClock.setTime(1_800_000_000_000);
        const t0 = yield* Clock.currentTimeMillis;

        // 1. Seed old records at t0
        yield* opStore.recordWebhookDelivery({
          attempt: 1,
          deliveredAtIso: null,
          endpointId: "wh_1",
          eventId: "evt_old",
          eventType: "post.published",
          id: "whd_old",
          lastError: "502",
          latencyMs: 50,
          requestSummary: "req",
          responseSummary: "resp",
          statusCode: 502,
          workspaceId: wsId,
        });
        yield* platformStore.quarantineWebhookDelivery({
          attempts: 9,
          deliveryId: "whd_dlq_old",
          endpointId: "wh_1",
          endpointUrl: "https://hooks.example.com/events",
          eventId: "evt_old",
          eventType: "post.published",
          lastError: "502",
          lastStatusCode: 502,
          payloadJson: "{}",
          workspaceId: wsId,
        });
        yield* opStore.saveVisitorToken({
          expiresAtMs: t0 + 1 * DAY_MS,
          kind: "review",
          metadataJson: "{}",
          resourceId: "rev_old_expired",
          revoked: false,
          tokenHash: "tok_old_expired",
          workspaceId: wsId,
        });
        yield* opStore.saveVisitorToken({
          expiresAtMs: t0 + 120 * DAY_MS,
          kind: "review",
          metadataJson: "{}",
          resourceId: "rev_old_revoked",
          revoked: true,
          tokenHash: "tok_old_revoked",
          workspaceId: wsId,
        });
        yield* opStore.saveMediaAsset({
          byteSize: 1024,
          contentType: "image/png",
          createdAtIso: new Date(t0).toISOString(),
          fileName: "old-deleted.png",
          mediaAssetId: "med_old_deleted",
          objectKey: "workspaces/ws/old.png",
          publicUrl: "https://cdn.example.com/old.png",
          workspaceId: wsId,
        });
        yield* opStore.deleteMediaAsset(wsId, "med_old_deleted");
        yield* opStore.saveMediaAsset({
          byteSize: 1024,
          contentType: "image/png",
          createdAtIso: new Date(t0).toISOString(),
          fileName: "active.png",
          mediaAssetId: "med_active",
          objectKey: "workspaces/ws/active.png",
          publicUrl: "https://cdn.example.com/active.png",
          workspaceId: wsId,
        });
        yield* platformStore.createUploadSession({
          mediaId: "med_up_completed_old",
          objectKey: "k1",
          publicUrl: "https://cdn.example.com/k1",
          uploadId: "up_1",
          workspaceId: wsId,
        });
        yield* platformStore.finalizeUploadSession({
          mediaId: "med_up_completed_old",
          nextStatus: "completed",
          workspaceId: wsId,
        });
        yield* platformStore.createUploadSession({
          mediaId: "med_up_open",
          objectKey: "k2",
          publicUrl: "https://cdn.example.com/k2",
          uploadId: "up_2",
          workspaceId: wsId,
        });
        yield* opStore.recordStripeEvent("evt_stripe_old");

        // Advance 8 days -> only terminal upload session (7d) should prune
        yield* TestClock.adjust("8 days");
        const day8 = yield* runScheduledJobRetentionOnce();
        expect(day8.uploadSessionsPruned).toBe(1);
        expect(day8.webhookDeliveriesPruned).toBe(0);
        expect(day8.webhookDlqPruned).toBe(0);
        expect(day8.visitorTokensPruned).toBe(0);
        expect(day8.softDeletedMediaAssetsPruned).toBe(0);
        expect(day8.stripeEventsPruned).toBe(0);
        const completedUpload = yield* platformStore.getUploadSession(wsId, "med_up_completed_old");
        const openUpload = yield* platformStore.getUploadSession(wsId, "med_up_open");
        expect(Option.isNone(completedUpload)).toBe(true);
        expect(Option.isSome(openUpload)).toBe(true);

        // Seed fresh records at day 8, then advance to day 32 (past 30d from t0, within 30d from day 8)
        const t8 = yield* Clock.currentTimeMillis;
        yield* opStore.recordWebhookDelivery({
          attempt: 1,
          deliveredAtIso: null,
          endpointId: "wh_1",
          eventId: "evt_fresh",
          eventType: "post.published",
          id: "whd_fresh",
          lastError: null,
          latencyMs: 25,
          requestSummary: "req",
          responseSummary: "200 OK",
          statusCode: 200,
          workspaceId: wsId,
        });
        yield* platformStore.quarantineWebhookDelivery({
          attempts: 9,
          deliveryId: "whd_dlq_fresh",
          endpointId: "wh_1",
          endpointUrl: "https://hooks.example.com/events",
          eventId: "evt_fresh",
          eventType: "post.published",
          lastError: "500",
          lastStatusCode: 500,
          payloadJson: "{}",
          workspaceId: wsId,
        });
        yield* opStore.saveVisitorToken({
          expiresAtMs: t8 + 60 * DAY_MS,
          kind: "review",
          metadataJson: "{}",
          resourceId: "rev_fresh",
          revoked: false,
          tokenHash: "tok_fresh",
          workspaceId: wsId,
        });
        yield* opStore.recordStripeEvent("evt_stripe_fresh");

        yield* TestClock.adjust("24 days");
        const day32 = yield* runScheduledJobRetentionOnce();
        expect(day32.webhookDeliveriesPruned).toBe(1);
        expect(day32.webhookDlqPruned).toBe(1);
        expect(day32.visitorTokensPruned).toBe(2);
        expect(day32.softDeletedMediaAssetsPruned).toBe(1);
        expect(day32.stripeEventsPruned).toBe(0);

        const oldExpiredTok = yield* opStore.findVisitorTokenByHash("tok_old_expired");
        const oldRevokedTok = yield* opStore.findVisitorTokenByHash("tok_old_revoked");
        const freshTok = yield* opStore.findVisitorTokenByHash("tok_fresh");
        const activeMedia = yield* opStore.getMediaAsset(wsId, "med_active");
        const hasOldStripeDay32 = yield* opStore.hasStripeEvent("evt_stripe_old");
        expect(oldExpiredTok).toBeNull();
        expect(oldRevokedTok).toBeNull();
        expect(freshTok).not.toBeNull();
        expect(activeMedia).not.toBeNull();
        expect(hasOldStripeDay32).toBe(true);
        const dlqRemaining = yield* platformStore.listWebhookDlq(wsId);
        expect(dlqRemaining.map((entry) => entry.deliveryId)).toEqual(["whd_dlq_fresh"]);

        // Advance to day 91 -> old Stripe event (90d) prunes, fresh one stays
        yield* TestClock.adjust("59 days");
        const day91 = yield* runScheduledJobRetentionOnce();
        expect(day91.stripeEventsPruned).toBe(1);
        const hasOldStripeDay91 = yield* opStore.hasStripeEvent("evt_stripe_old");
        const hasFreshStripeDay91 = yield* opStore.hasStripeEvent("evt_stripe_fresh");
        expect(hasOldStripeDay91).toBe(false);
        expect(hasFreshStripeDay91).toBe(true);
      }).pipe(Effect.provide([OperationalStoreMemory, PlatformStoreMemory])),
  );
});

describe("Webhook & redirect security hardening", () => {
  it.live(
    "rejects SSRF / private / loopback / metadata / credentialed webhook URLs at RegisterWebhookEndpoint",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_wh_url_guard");
          const { sharedLayer } = yield* makeConnectionHarness({});

          return yield* Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const { ownerHeaders } = yield* seedConnectionWorkspace({
              prefix: "whguard",
              workspaceId,
            });
            const headers = Headers.fromInput(ownerHeaders);

            const forbiddenUrls = [
              "https://127.0.0.1/hook",
              "https://localhost/hook",
              "https://10.0.0.5/hook",
              "https://169.254.169.254/latest/meta-data",
              "https://redis/hook",
              "https://user:secret@hooks.example.com/hook",
            ];

            for (const [index, url] of forbiddenUrls.entries()) {
              const result = yield* peal
                .RegisterWebhookEndpoint(
                  new RegisterWebhookEndpoint({
                    endpointId: WebhookEndpointId.make(`wh_bad_${String(index)}`),
                    events: ["post.published"],
                    secret: Redacted.make("whsec_synthetic_test_secret_123456"),
                    url,
                    workspaceId,
                  }),
                  { headers },
                )
                .pipe(Effect.result);

              expect(Result.isFailure(result)).toBe(true);
              if (Result.isFailure(result)) {
                expect(result.failure._tag).toBe("Forbidden");
              }
            }

            const allowed = yield* peal
              .RegisterWebhookEndpoint(
                new RegisterWebhookEndpoint({
                  endpointId: WebhookEndpointId.make("wh_good_1"),
                  events: ["post.published"],
                  secret: Redacted.make("whsec_synthetic_test_secret_123456"),
                  url: "https://hooks.example.com/peal-events",
                  workspaceId,
                }),
                { headers },
              )
              .pipe(Effect.result);
            expect(Result.isSuccess(allowed)).toBe(true);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.effect(
    "redacts URLs, embedded credentials, and resolved internal IP addresses from webhook failure records across deliveries, DLQ, and developer logs",
    () =>
      Effect.gen(function* () {
        const opStore = yield* OperationalStore;
        const platformStore = yield* PlatformStore;
        const wsId = "ws_wh_redact";
        const secretUrl =
          "https://user:topsecret@hooks.partner.example/secret-token/cb?api_key=leak123";

        const basePublicHttp = yield* PublicHttp;
        const ssrfBlockingHttp = Layer.succeed(PublicHttp, {
          ...basePublicHttp,
          execute: () =>
            Effect.fail(
              new SsrfBlockedError({
                reason: `Resolved private IP 10.244.0.15 and [fd00::1] for ${secretUrl}`,
                url: secretUrl,
              }),
            ),
        });

        yield* opStore.enqueueJob({
          fingerprint: null,
          id: "job_wh_redact_1",
          kind: "webhookDelivery",
          maxAttempts: 9,
          payloadJson: JSON.stringify({
            endpointId: "wh_ep_1",
            endpointUrl: secretUrl,
            eventType: "post.published",
            payloadJson: JSON.stringify({ ok: true }),
            secret: "whsec_synthetic_secret",
            workspaceId: wsId,
          }),
          runAtMs: 0,
          targetRef: "wh_ep_1",
          workspaceId: wsId,
        });

        const summary = yield* runWebhookDeliveryOnce().pipe(Effect.provide(ssrfBlockingHttp));
        expect(summary.quarantined).toBe(1);

        const devLogs = yield* opStore.listDeveloperLogs(wsId, 20);
        expect(devLogs).toHaveLength(1);
        const log = devLogs[0];
        expect(log?.endpoint).toBe("https://hooks.partner.example/[redacted]");
        expect(log?.responseSummary).not.toContain("10.244.0.15");
        expect(log?.responseSummary).not.toContain("fd00::1");
        expect(log?.responseSummary).not.toContain("topsecret");
        expect(log?.responseSummary).not.toContain("secret-token");
        expect(log?.responseSummary).not.toContain("leak123");

        const dlq = yield* platformStore.listWebhookDlq(wsId);
        expect(dlq).toHaveLength(1);
        expect(dlq[0]?.lastError).not.toContain("10.244.0.15");
        expect(dlq[0]?.lastError).not.toContain("fd00::1");
        expect(dlq[0]?.lastError).not.toContain("topsecret");
        expect(dlq[0]?.lastError).not.toContain("secret-token");
        expect(dlq[0]?.lastError).not.toContain("leak123");

        const failedJob = yield* opStore.getJob("job_wh_redact_1");
        expect(failedJob?.lastError).not.toContain("10.244.0.15");
        expect(failedJob?.lastError).not.toContain("topsecret");
        expect(failedJob?.lastError).not.toContain("secret-token");
      }).pipe(
        Effect.provide([
          OperationalStoreMemory,
          PlatformStoreMemory,
          PublicHttpFake(() => ({ body: "{}", status: 200 })),
        ]),
      ),
  );

  it("validates redirectUrl against credentials, fragments, and localhost in production", () => {
    expect(validateRedirectUrl("https://app.example.com/callback", false)).toBe(true);
    expect(validateRedirectUrl("https://app.example.com/callback?ok=1", false)).toBe(true);
    // Reject embedded credentials
    expect(validateRedirectUrl("https://user:pass@app.example.com/callback", true)).toBe(false);
    expect(validateRedirectUrl("https://user@app.example.com/callback", true)).toBe(false);
    // Reject fragments (non-empty and trailing '#')
    expect(validateRedirectUrl("https://app.example.com/callback#frag", true)).toBe(false);
    expect(validateRedirectUrl("https://app.example.com/callback#", true)).toBe(false);
    // Localhost allowed outside production, disallowed in production
    expect(validateRedirectUrl("http://localhost:3000/callback", true)).toBe(true);
    expect(validateRedirectUrl("http://127.0.0.1:8080/callback", true)).toBe(true);
    expect(validateRedirectUrl("http://localhost:3000/callback", false)).toBe(false);
    expect(validateRedirectUrl("http://127.0.0.1:8080/callback", false)).toBe(false);
    // Plain HTTP on non-localhost always rejected
    expect(validateRedirectUrl("http://app.example.com/callback", true)).toBe(false);
  });

  it.live(
    "filters /webhooks/stripe developer logs for non-owners and rejects http://localhost redirectUrl in production",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const config = ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: false,
            nodeEnv: "production",
          });
          const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
          const baseInfra = Layer.mergeAll(
            config,
            fakeHttp,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            OperationalStoreMemory,
            PlatformStoreMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
          );
          const authAndVault = Layer.mergeAll(PealBetterAuthLive, TokenVaultLive).pipe(
            Layer.provide(baseInfra),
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
            makePaymentProviderMemory().layer,
            PublishDispatcherLive,
            makeAdExecutorMemory().layer,
          ).pipe(Layer.provide(fullInfra));
          const appLayer = Layer.mergeAll(
            fullInfra,
            externals,
            makePealRuntimeInMemory().layer.pipe(Layer.provide(externals)),
          );
          const context = yield* Layer.build(appLayer);
          const { dispose, handler } = HttpRouter.toWebHandler(
            PealFullServerRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const signUp = (email: string) =>
            Effect.gen(function* () {
              const betterAuth = yield* PealBetterAuth;
              const password = "Synthetic-Pass!2026";
              const response = yield* Effect.promise(() =>
                handler(
                  new Request("https://api.peal.example/api/auth/sign-up/email", {
                    body: JSON.stringify({ email, name: email, password }),
                    headers: {
                      "content-type": "application/json",
                      origin: "https://app.peal.example",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(response.status).toBe(200);
              const rawSignUp = yield* Effect.promise(() => response.json());
              const body = Schema.decodeUnknownSync(
                Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }),
              )(rawSignUp);

              yield* Effect.promise(async () => {
                const { internalAdapter } = await betterAuth.auth.$context;
                await internalAdapter.updateUser(body.user.id, { emailVerified: true });
              });

              const signInRes = yield* Effect.promise(() =>
                handler(
                  new Request("https://api.peal.example/api/auth/sign-in/email", {
                    body: JSON.stringify({ email, password }),
                    headers: {
                      "content-type": "application/json",
                      origin: "https://app.peal.example",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(signInRes.status).toBe(200);
              const cookie = signInRes.headers
                .getSetCookie()
                .map((entry) => entry.split(";")[0] ?? "")
                .join("; ");

              return { cookie, id: body.user.id };
            });

          return yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const owner = yield* signUp("owner-stripe-filter@peal.example");
            const editor = yield* signUp("editor-stripe-filter@peal.example");
            const wsId = WorkspaceId.make("ws_stripe_http_filter");
            yield* store.upsertMembership({
              email: "owner-stripe-filter@peal.example",
              mfaEnabled: false,
              name: "Owner",
              role: "owner",
              userId: owner.id,
              workspaceId: wsId,
            });
            yield* store.upsertMembership({
              email: "editor-stripe-filter@peal.example",
              mfaEnabled: false,
              name: "Editor",
              role: "editor",
              userId: editor.id,
              workspaceId: wsId,
            });
            yield* store.recordDeveloperLog({
              createdAtIso: "2026-12-25T10:00:00.000Z",
              endpoint: "/webhooks/stripe",
              id: "log_stripe_secret",
              kind: "webhook",
              latencyMs: 10,
              method: "POST",
              requestSummary: "checkout.session.completed",
              responseSummary: "200 OK",
              statusCode: 200,
              workspaceId: wsId,
            });
            yield* store.recordDeveloperLog({
              createdAtIso: "2026-12-25T10:01:00.000Z",
              endpoint: "/v1/CreatePost",
              id: "log_api_visible",
              kind: "api",
              latencyMs: 12,
              method: "POST",
              requestSummary: "CreatePost",
              responseSummary: "200 OK",
              statusCode: 200,
              workspaceId: wsId,
            });

            const StateSchema = Schema.Struct({
              developerLogs: Schema.Array(
                Schema.Struct({ endpoint: Schema.String, id: Schema.String }),
              ),
            });
            const getState = (cookie: string) =>
              Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/enterprise/${wsId}/state`, {
                    headers: { cookie, origin: "https://app.peal.example" },
                    method: "GET",
                  }),
                ),
              );

            const editorRes = yield* getState(editor.cookie);
            expect(editorRes.status).toBe(200);
            const rawEditorState = yield* Effect.promise(() => editorRes.json());
            const editorState = Schema.decodeUnknownSync(StateSchema)(rawEditorState);
            expect(editorState.developerLogs.map((log) => log.endpoint)).toEqual([
              "/v1/CreatePost",
            ]);

            const ownerRes = yield* getState(owner.cookie);
            expect(ownerRes.status).toBe(200);
            const rawOwnerState = yield* Effect.promise(() => ownerRes.json());
            const ownerState = Schema.decodeUnknownSync(StateSchema)(rawOwnerState);
            expect(ownerState.developerLogs.map((log) => log.endpoint)).toContain(
              "/webhooks/stripe",
            );
            expect(ownerState.developerLogs.map((log) => log.endpoint)).toContain("/v1/CreatePost");

            // Production rejects http://localhost and credentialed/fragment redirect URLs on connect-sessions
            for (const badRedirect of [
              "http://localhost:3000/cb",
              "http://127.0.0.1:8080/cb",
              "https://user:pass@app.example.com/cb",
              "https://app.example.com/cb#secret",
            ]) {
              const badRes = yield* Effect.promise(() =>
                handler(
                  new Request("https://api.peal.example/v1/connect-sessions", {
                    body: JSON.stringify({
                      platform: "linkedin",
                      profileId: "prf_missing",
                      redirectUrl: badRedirect,
                    }),
                    headers: {
                      "content-type": "application/json",
                      cookie: owner.cookie,
                      origin: "https://app.peal.example",
                      "x-peal-workspace-id": wsId,
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(badRes.status).toBe(400);
            }
          }).pipe(Effect.provide(Layer.succeedContext(context)));
        }),
      ),
  );
});
