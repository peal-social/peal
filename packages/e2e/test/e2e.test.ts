import { assert, describe, expect, it } from "@effect/vitest";
import { App, AppMessage } from "@peal/app";
import { makeAppPersistenceLayer } from "@peal/app/persistence";
import { AppRoute } from "@peal/app/routes";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "@peal/app/workspace-data";
import { PealApi, SyncAdAccountMonthSpend } from "@peal/domain";
import {
  AdAdapterRegistryLive,
  AuthService,
  AuthServiceLive,
  AuthServiceMemory,
  ErasureCascadeLive,
  ErasureNotifierLive,
  MailerMemory,
  MediaStorageMemory,
  OperationalStore,
  OperationalStoreMemory,
  PealBetterAuthLive,
  PealFullServerRoutes,
  PealServerRoutes,
  PostHogServiceMemory,
  PublicHttpFake,
  PublishDispatcherLive,
  ReconnectAlertsLive,
  ServerConfigTest,
  SessionLive,
  SocialAdapterRegistryLive,
  TokenVaultLive,
  makeAdExecutorMemory,
  makePaymentProviderMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
  signStripeWebhookPayload,
} from "@peal/server";
import { AdAccountId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

const wsId = WorkspaceId.make("ws_e2e_1");
const ownerId = UserId.make("usr_e2e_owner");
const agentId = UserId.make("usr_e2e_agent");

const McpCallResponse = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.Boolean,
    }),
  })
);

const firstOf = (locator: Locator.Locator): Locator.Locator =>
  Locator.make(`first(${locator.description})`, (root) =>
    Locator.all(root, locator).slice(0, 1)
  );

const makeServerLayer = () => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory({ manual: true });

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
    })
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer
  ).pipe(Layer.provide(infra));

  const runtimeWithAuth = Layer.mergeAll(
    infra,
    externals,
    runtime.layer.pipe(Layer.provide(externals))
  );

  const seed = Layer.effectDiscard(
    Effect.gen(function* seedAuth() {
      const auth = yield* AuthService;
      yield* auth.registerSession({
        role: "owner",
        secondFactor: true,
        token: "owner_session",
        userId: ownerId,
        workspaceId: wsId,
      });
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_e2e_agent"),
        revoked: false,
        role: "editor",
        scopes: [
          "workspace:read",
          "workspace:write",
          "ads:read",
          "ads:propose",
        ],
        secret: "agent_api_key",
        userId: agentId,
        workspaceId: wsId,
      });
    })
  ).pipe(Layer.provide(runtimeWithAuth));

  return {
    executor,
    layer: Layer.mergeAll(PealServerRoutes, seed).pipe(
      Layer.provide(runtimeWithAuth)
    ),
    runtime,
    runtimeWithAuth,
  };
};

/** The first metrics sync of the ad account, which finds no campaign running. */
const syncIdleAdAccount = Effect.gen(function* syncIdleAdAccount() {
  const auth = yield* AuthService;
  const peal = yield* PealApi.Client;
  yield* peal.SyncAdAccountMonthSpend(
    new SyncAdAccountMonthSpend({
      adAccountId: AdAccountId.make("ad_meta_1"),
      currentMonthSpendCents: 0,
      running: { budgets: [], readAtMs: Date.now() },
      workspaceId: wsId,
    }),
    { headers: yield* auth.internalSystemHeaders("metrics-sync-worker") }
  );
});

const makeUiLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_e2e", "ws_northstar")
  );

describe("Peal V2 End-to-End Journeys", () => {
  it.live(
    "enforces MCP propose-only Ads Change Sheet -> human owner HTTP approval -> live verification -> 1-click rollback",
    () =>
      Effect.gen(function* runAdsLifecycle() {
        const { executor, layer, runtime, runtimeWithAuth } = makeServerLayer();

        const { dispose, handler } = HttpRouter.toWebHandler(layer, {
          disableLogger: true,
        });

        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        let mcpSessionId: string | undefined;

        const sendMcp = (bodyJson: string, auth?: string) =>
          Effect.gen(function* callMcpEndpoint() {
            const headers = new Headers({
              accept: "application/json, text/event-stream",
              "content-type": "application/json",
              "mcp-protocol-version": "2025-11-25",
            });

            if (mcpSessionId !== undefined) {
              headers.set("mcp-session-id", mcpSessionId);
            }

            if (auth !== undefined) {
              headers.set("authorization", `Bearer ${auth}`);
            }

            const response = yield* Effect.promise(
              async () =>
                await handler(
                  new Request("https://api.peal.example/api/mcp", {
                    body: bodyJson,
                    headers,
                    method: "POST",
                  })
                )
            );

            mcpSessionId ??=
              response.headers.get("mcp-session-id") ?? undefined;

            return yield* Effect.promise(async () => await response.text());
          });

        // 1. Unauthenticated MCP request returns RFC 9728 HTTP 401; authenticated initialize + propose succeeds
        const unauthMcpRes = yield* Effect.promise(
          async () =>
            await handler(
              new Request("https://api.peal.example/api/mcp", {
                body: JSON.stringify({
                  id: 0,
                  jsonrpc: "2.0",
                  method: "tools/list",
                  params: {},
                }),
                headers: {
                  accept: "application/json, text/event-stream",
                  "content-type": "application/json",
                  "mcp-protocol-version": "2025-11-25",
                },
                method: "POST",
              })
            )
        );

        expect(unauthMcpRes.status).toBe(401);
        expect(unauthMcpRes.headers.get("www-authenticate")).toContain(
          'resource_metadata="https://api.peal.example/.well-known/oauth-protected-resource/api/mcp"'
        );

        yield* sendMcp(
          JSON.stringify({
            id: 1,
            jsonrpc: "2.0",
            method: "initialize",
            params: {
              capabilities: {},
              clientInfo: { name: "e2e-agent", version: "2.0.0" },
              protocolVersion: "2025-11-25",
            },
          }),
          "agent_api_key"
        );
        yield* sendMcp(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "notifications/initialized",
          }),
          "agent_api_key"
        );

        const proposedRaw = yield* sendMcp(
          JSON.stringify({
            id: 2,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                input: {
                  adAccountId: "ad_meta_1",
                  campaignId: "cmp_meta_1",
                  currentValue: "$100/day",
                  estimatedDailySpendDeltaCents: 2000,
                  field: "dailyBudgetUsd",
                  kind: "updateBudget",
                  linkedPostId: null,
                  network: "meta",
                  proposalId: "prop_e2e_1",
                  proposedDailyBudgetCents: 12_000,
                  proposedValue: "$120/day",
                  rationale: "ROAS exceeded 3.5x over the last 72h.",
                  targetRef: "adset_1",
                  workspaceId: wsId,
                },
              },
              name: "Peal_ProposeAdChange_send",
            },
          }),
          "agent_api_key"
        );

        expect(
          Schema.decodeSync(McpCallResponse)(proposedRaw).result.isError
        ).toBe(false);

        // 1b. Owner connects the Meta Ad Account (starts read-only) and approves writes with a $250/day cap
        const connectAdRes = yield* Effect.promise(
          async () =>
            await handler(
              new Request("https://api.peal.example/v1/ConnectAdAccount", {
                body: JSON.stringify({
                  input: {
                    adAccountId: "ad_meta_1",
                    currency: "USD",
                    defaultAttributionWindow: "1d_view_7d_click",
                    displayName: "Northstar Meta Ads",
                    externalAccountId: "act_e2e_1",
                    network: "meta",
                    vaultRef: "vault:meta:e2e",
                    workspaceId: wsId,
                  },
                }),
                headers: {
                  authorization: "Bearer owner_session",
                  "content-type": "application/json",
                },
                method: "POST",
              })
            )
        );

        expect(connectAdRes.status).toBe(200);

        const approveBody = JSON.stringify({
          input: {
            adAccountId: "ad_meta_1",
            expectedDailyBudgetCents: 12_000,
            proposalId: "prop_e2e_1",
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          },
        });

        // 2. Agent API key attempting HTTP approval must be rejected with 403 HumanSessionRequired
        const agentApproveRes = yield* Effect.promise(
          async () =>
            await handler(
              new Request("https://api.peal.example/v1/ApproveAdChange", {
                body: approveBody,
                headers: {
                  authorization: "Bearer agent_api_key",
                  "content-type": "application/json",
                },
                method: "POST",
              })
            )
        );

        expect(agentApproveRes.status).toBe(403);

        // 2b. Owner cannot approve while AdAccount is still read-only (authoritatively enforced by ApproveAdChangeDecision)
        const readOnlyApproveRes = yield* Effect.promise(
          async () =>
            await handler(
              new Request("https://api.peal.example/v1/ApproveAdChange", {
                body: approveBody,
                headers: {
                  authorization: "Bearer owner_session",
                  "content-type": "application/json",
                },
                method: "POST",
              })
            )
        );

        expect(readOnlyApproveRes.status).toBeGreaterThanOrEqual(400);

        // 2c. Owner enables writes with explicit spend ceiling
        const configureWritesRes = yield* Effect.promise(
          async () =>
            await handler(
              new Request(
                "https://api.peal.example/v1/ConfigureAdAccountWrites",
                {
                  body: JSON.stringify({
                    input: {
                      adAccountId: "ad_meta_1",
                      dailyBudgetCapCents: 25_000,
                      enableWrites: true,
                      monthlySpendCeilingCents: 500_000,
                      workspaceId: wsId,
                    },
                  }),
                  headers: {
                    authorization: "Bearer owner_session",
                    "content-type": "application/json",
                  },
                  method: "POST",
                }
              )
            )
        );

        expect(configureWritesRes.status).toBe(200);

        // 2d. Peal reads the campaign's live budget, and what runs in the account, before anyone
        // can approve a change that adds spend
        yield* syncIdleAdAccount.pipe(Effect.provide(runtimeWithAuth));
        yield* runtime.control.drain;

        // 3. Human owner approves -> AdChangeExecution policy executes & verifies live
        const ownerApproveRes = yield* Effect.promise(
          async () =>
            await handler(
              new Request("https://api.peal.example/v1/ApproveAdChange", {
                body: approveBody,
                headers: {
                  authorization: "Bearer owner_session",
                  "content-type": "application/json",
                },
                method: "POST",
              })
            )
        );

        expect(ownerApproveRes.status).toBe(200);

        yield* runtime.control.drain;

        const afterApprove = yield* executor.getExecutions();

        expect(
          afterApprove.some((item) => item.kind === "applyAndVerify")
        ).toBe(true);

        // 4. Human owner triggers 1-click Rollback -> AdExecutor rolls back live change
        const rollbackRes = yield* Effect.promise(
          async () =>
            await handler(
              new Request("https://api.peal.example/v1/RollbackAdChange", {
                body: JSON.stringify({
                  input: {
                    adAccountId: "ad_meta_1",
                    proposalId: "prop_e2e_1",
                    workspaceId: wsId,
                  },
                }),
                headers: {
                  authorization: "Bearer owner_session",
                  "content-type": "application/json",
                },
                method: "POST",
              })
            )
        );

        expect(rollbackRes.status).toBe(200);

        yield* runtime.control.drain;

        const afterRollback = yield* executor.getExecutions();

        expect(
          afterRollback.some((item) => item.kind === "rollbackChange")
        ).toBe(true);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "connects client accounts via standalone /connect/:token and creates a 1-click Meta Boost proposal from Posts",
    () =>
      Effect.gen(function* runUiAgencyFlows() {
        const connectScene = yield* HtmlScene.make(App, {
          route: AppRoute.Connect({
            params: { token: "tok_northstar_q4_client" },
          }),
        }).pipe(
          Effect.provide(makeUiLayer("/connect/tok_northstar_q4_client"))
        );

        connectScene.loaded(
          "persistedWorkspace",
          makeInitialWorkspaceSnapshot()
        );
        connectScene.expect(Locator.text("Client connect link")).toExist();
        connectScene.click(
          firstOf(HtmlLocator.role("button", { name: "Reconnect" }))
        );

        const postsScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeUiLayer("/northstar/publish")));

        postsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        postsScene.click(
          firstOf(HtmlLocator.role("button", { name: "Boost" }))
        );

        const appNav = Router.navigable(AppRoute);

        postsScene.resolve(
          appNav.Ads.push({ params: { workspace: "northstar" } }),
          "navigated"
        );

        const [routeSubKey] = postsScene.subscriptions;

        expect(routeSubKey).toBeDefined();

        if (routeSubKey !== undefined) {
          postsScene.subscription(
            routeSubKey,
            AppMessage.ChangedRoute({
              route: AppRoute.Ads({ params: { workspace: "northstar" } }),
            })
          );
        }

        postsScene.expect(Locator.text("Boost post")).toExist();
        postsScene.click(
          HtmlLocator.role("button", { name: "Propose $50/day boost" })
        );
        // The approval button names the budget that runs, not the proposer's text.
        postsScene
          .expect(HtmlLocator.role("button", { name: "Approve $50/day" }))
          .toExist();
        assert.isTrue(true);
      })
  );

  it.live(
    "serves EU runtime config, zero-recompression media upload, signed Stripe webhooks, and Better Auth Enterprise settings end to end",
    () =>
      Effect.gen(function* runFullProductionStack() {
        const stripeSecret = "whsec_e2e_eu_signing_secret";
        const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));

        const cfg = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          s3AccessKeyId: Option.none(),
          s3SecretAccessKey: Option.none(),
          stripeWebhookSecret: Option.some(Redacted.make(stripeSecret)),
        });

        const runtime = makePealRuntimeInMemory();
        const payments = makePaymentProviderMemory();
        const executor = makeAdExecutorMemory();

        const baseInfra = Layer.mergeAll(
          cfg,
          fakeHttp,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          MediaStorageMemory,
          SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp))
        );

        const authAndVault = Layer.mergeAll(
          PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
          TokenVaultLive.pipe(Layer.provide(baseInfra))
        );

        const fullInfra = Layer.mergeAll(
          baseInfra,
          authAndVault,
          AuthServiceLive.pipe(
            Layer.provide(Layer.mergeAll(baseInfra, authAndVault))
          )
        );

        const externals = Layer.mergeAll(
          SessionLive,
          ErasureCascadeLive,
          ReconnectAlertsLive,
          payments.layer,
          PublishDispatcherLive,
          executor.layer
        ).pipe(Layer.provide(fullInfra));

        const appLayer = Layer.mergeAll(
          fullInfra,
          externals,
          runtime.layer.pipe(Layer.provide(externals))
        );

        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));

        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, {
          disableLogger: true,
        });

        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const RuntimeConfigSchema = Schema.fromJsonString(
          Schema.Struct({
            billingEnabled: Schema.Boolean,
            posthogHost: Schema.String,
            posthogProxyPath: Schema.String,
          })
        );

        const PresignSchema = Schema.fromJsonString(
          Schema.Struct({
            mediaAssetId: Schema.String,
            publicUrl: Schema.String,
            uploadUrl: Schema.String,
            zeroRecompression: Schema.Boolean,
          })
        );

        const OAuthMetaSchema = Schema.fromJsonString(
          Schema.Struct({
            authorization_endpoint: Schema.String,
            registration_endpoint: Schema.String,
            token_endpoint: Schema.String,
          })
        );

        yield* Effect.gen(function* verifyAllProductionRoutes() {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;

          yield* store.upsertMembership({
            email: "owner@e2e.example",
            mfaEnabled: true,
            name: "E2E Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "e2e_owner_session",
            userId: ownerId,
            workspaceId: wsId,
          });

          // 1. Runtime config defaults to PostHog EU + proxy path
          const configRes = yield* Effect.promise(
            async () =>
              await handler(new Request("https://api.peal.example/api/config"))
          );

          expect(configRes.status).toBe(200);

          const configText = yield* Effect.promise(
            async () => await configRes.text()
          );

          const config = Schema.decodeSync(RuntimeConfigSchema)(configText);

          expect(config.posthogHost).toBe("https://eu.i.posthog.com");
          expect(config.posthogProxyPath).toBe("/pulse/site/e");

          // 2. Self-hosted PostHog relay without key returns 204 cleanly (no errors)
          const pulseRes = yield* Effect.promise(
            async () =>
              await handler(
                new Request("https://api.peal.example/pulse/site/e/capture", {
                  body: JSON.stringify({ event: "$pageview" }),
                  method: "POST",
                })
              )
          );

          expect(pulseRes.status).toBe(204);

          // 3. OAuth 2.1 metadata discovery
          const oauthMetaRes = yield* Effect.promise(
            async () =>
              await handler(
                new Request(
                  "https://api.peal.example/.well-known/oauth-authorization-server"
                )
              )
          );

          expect(oauthMetaRes.status).toBe(200);

          const oauthMetaText = yield* Effect.promise(
            async () => await oauthMetaRes.text()
          );

          const oauthMeta = Schema.decodeSync(OAuthMetaSchema)(oauthMetaText);

          expect(oauthMeta.registration_endpoint).toContain(
            "/api/auth/oauth2/"
          );

          // 4. Zero-recompression media presign -> binary PUT -> exact byte-for-byte GET
          const rawBytes = new Uint8Array([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
          ]);

          const presignRes = yield* Effect.promise(
            async () =>
              await handler(
                new Request("https://api.peal.example/api/media/presign", {
                  body: JSON.stringify({
                    byteSize: rawBytes.byteLength,
                    filename: "launch-card.png",
                    mimeType: "image/png",
                    workspaceId: wsId,
                  }),
                  headers: {
                    authorization: "Bearer e2e_owner_session",
                    "content-type": "application/json",
                  },
                  method: "POST",
                })
              )
          );

          expect(presignRes.status).toBe(200);

          const presignText = yield* Effect.promise(
            async () => await presignRes.text()
          );

          const presign = Schema.decodeSync(PresignSchema)(presignText);

          expect(presign.zeroRecompression).toBe(true);
          expect(presign.uploadUrl.startsWith("/api/media/local/")).toBe(true);

          const unsignedLocalMediaUrl = `https://api.peal.example/api/media/local/${wsId}/${presign.mediaAssetId}`;

          const unsignedPutRes = yield* Effect.promise(
            async () =>
              await handler(
                new Request(unsignedLocalMediaUrl, {
                  body: rawBytes,
                  headers: { "content-type": "image/png" },
                  method: "PUT",
                })
              )
          );

          expect(unsignedPutRes.status).toBe(401);

          const signedUploadUrl = new URL(
            presign.uploadUrl,
            "https://api.peal.example"
          ).toString();

          const signedPublicUrl = new URL(
            presign.publicUrl,
            "https://api.peal.example"
          ).toString();

          const putRes = yield* Effect.promise(
            async () =>
              await handler(
                new Request(signedUploadUrl, {
                  body: rawBytes,
                  headers: { "content-type": "image/png" },
                  method: "PUT",
                })
              )
          );

          expect(putRes.status).toBe(200);

          const getRes = yield* Effect.promise(
            async () =>
              await handler(new Request(signedPublicUrl, { method: "GET" }))
          );

          expect(getRes.status).toBe(200);

          const downloadedBuffer = yield* Effect.promise(
            async () => await getRes.arrayBuffer()
          );

          const downloaded = new Uint8Array(downloadedBuffer);

          expect([...downloaded]).toEqual([...rawBytes]);

          // 5. Stripe webhook rejects unsigned payloads and accepts valid HMAC-SHA256 signatures
          const badStripeRes = yield* Effect.promise(
            async () =>
              await handler(
                new Request("https://api.peal.example/webhooks/stripe", {
                  body: JSON.stringify({
                    id: "evt_bad",
                    type: "checkout.session.completed",
                  }),
                  headers: {
                    "content-type": "application/json",
                    "stripe-signature": "t=1,v1=deadbeef",
                  },
                  method: "POST",
                })
              )
          );

          expect(badStripeRes.status).toBe(400);

          const nowMs = yield* Clock.currentTimeMillis;
          const nowSec = Math.floor(nowMs / 1000);

          const validPayload = JSON.stringify({
            data: {
              object: {
                customer: "cus_e2e_1",
                metadata: { planTier: "pro", workspaceId: wsId },
                subscription: "sub_e2e_1",
              },
            },
            id: "evt_e2e_checkout_1",
            type: "checkout.session.completed",
          });

          const sigHeader = yield* signStripeWebhookPayload(
            validPayload,
            stripeSecret,
            nowSec
          );

          const okStripeRes = yield* Effect.promise(
            async () =>
              await handler(
                new Request("https://api.peal.example/webhooks/stripe", {
                  body: validPayload,
                  headers: {
                    "content-type": "application/json",
                    "stripe-signature": sigHeader,
                  },
                  method: "POST",
                })
              )
          );

          expect(okStripeRes.status).toBe(200);
        }).pipe(Effect.provide(sharedLayer));
      }).pipe(Effect.scoped)
  );
});
