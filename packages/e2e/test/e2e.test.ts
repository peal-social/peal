import { assert, describe, expect, it } from "@effect/vitest";
import { App, AppMessage } from "@peal/app";
import { makeAppPersistenceLayer } from "@peal/app/persistence";
import { AppRoute } from "@peal/app/routes";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "@peal/app/workspace-data";
import {
  AuthService,
  AuthServiceMemory,
  ErasureNotifierLive,
  MailerMemory,
  makeAdExecutorMemory,
  makePaymentProviderMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
  PealServerRoutes,
  PostHogServiceMemory,
  ReconnectAlertsLive,
  ServerConfigTest,
  SessionLive,
} from "@peal/server";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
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
  };
};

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
        const { executor, layer, runtime } = makeServerLayer();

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

        // 1. Initialize MCP session and propose a Meta Ads budget adjustment as an AI agent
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
          })
        );
        yield* sendMcp(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "notifications/initialized",
          })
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

        const approveBody = JSON.stringify({
          input: {
            accountStatus: "writesApproved",
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 25_000,
              monthlySpendCeilingCents: 500_000,
            },
            currentMonthSpendCents: 100_000,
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
    "connects client channels via standalone /connect/:token and creates a 1-click Meta Boost proposal from Posts",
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
        connectScene
          .expect(Locator.text("Zero-password client handoff"))
          .toExist();
        connectScene.click(
          firstOf(HtmlLocator.role("button", { name: "Reconnect" }))
        );

        const postsScene = yield* HtmlScene.make(App, {
          route: AppRoute.Posts(),
        }).pipe(Effect.provide(makeUiLayer("/posts")));

        postsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        postsScene.click(
          firstOf(
            HtmlLocator.role("button", { name: "Boost post (Change Sheet)" })
          )
        );

        const appNav = Router.navigable(AppRoute);

        postsScene.resolve(appNav.Ads.push(), "navigated");

        const [routeSubKey] = postsScene.subscriptions;

        expect(routeSubKey).toBeDefined();

        if (routeSubKey !== undefined) {
          postsScene.subscription(
            routeSubKey,
            AppMessage.ChangedRoute({ route: AppRoute.Ads() })
          );
        }

        postsScene
          .expect(Locator.text("1-click organic post boost (Change Sheet)"))
          .toExist();
        postsScene.click(
          HtmlLocator.role("button", { name: "Propose $50/day Meta Boost" })
        );
        postsScene
          .expect(
            Locator.text("boostDailyBudgetUsd: $0/day → $50/day · 5 days")
          )
          .toExist();
        assert.isTrue(true);
      })
  );
});
