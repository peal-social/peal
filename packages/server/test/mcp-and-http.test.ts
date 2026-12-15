import { describe, expect, it } from "@effect/vitest";
import { createPealClient } from "@peal-social/sdk";
import {
  AccessApi,
  AdsApi,
  ApproveAdChange,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  CreateWorkspace,
} from "@peal/domain";
import { PEAL_MCP_TOOL_CATALOG } from "@peal/shared/Api";
import { AdAccountId, AdChangeProposalId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { handlePealHttpRequest } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { handlePealMcpRequest } from "../src/mcp/PealMcpServer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

describe("Phase 5 — 24-tool Remote MCP, OAuth 2.1 metadata, and OpenAPI HTTP/SDK integration", () => {
  it.effect(
    "exposes the exact 24 curated MCP tools, enforces write vs publish and ads:propose vs human-approval gates, and serves the SDK end to end",
    () => {
      const paymentsMem = makePaymentProviderMemory();
      const publishMem = makePublishDispatcherMemory();
      const adExecMem = makeAdExecutorMemory();
      const runtime = makePealRuntimeInMemory({ manual: true });

      const infra = Layer.mergeAll(
        AuthServiceMemory,
        MailerMemory,
        MediaStorageMemory,
        PostHogServiceMemory,
        ServerConfigTest(),
      );

      const externals = Layer.mergeAll(
        SessionLive,
        ErasureNotifierLive,
        ReconnectAlertsLive,
        paymentsMem.layer,
        publishMem.layer,
        adExecMem.layer,
      ).pipe(Layer.provide(infra));

      const fullLayer = Layer.mergeAll(infra, runtime.layer.pipe(Layer.provide(externals)));

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const access = yield* AccessApi.Client;
        const ads = yield* AdsApi.Client;

        const wsId = WorkspaceId.make("ws_mcp_1");
        const ownerId = UserId.make("usr_mcp_owner");
        const adAccId = AdAccountId.make("ad_meta_mcp");

        // Setup human owner, draft-only MCP token (workspace:write + ads:propose), and publisher API key
        yield* auth.registerSession({
          secondFactor: true,
          token: "human_person",
          userId: ownerId,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "human_owner",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* auth.registerMcpToken({
          clientId: "claude-code",
          revoked: false,
          role: "editor",
          scopes: ["workspace:read", "workspace:write", "ads:read", "ads:propose"],
          token: "peal_mcp_agent_token",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_pub"),
          revoked: false,
          role: "owner",
          scopes: ["workspace:read", "workspace:write", "workspace:publish", "ads:read"],
          secret: "peal_sk_publisher",
          userId: ownerId,
          workspaceId: wsId,
        });

        const personHeaders = Headers.fromInput({ authorization: "Bearer human_person" });
        const ownerHeaders = Headers.fromInput({ authorization: "Bearer human_owner" });
        const mcpHeaders = Headers.fromInput({ authorization: "Bearer peal_mcp_agent_token" });
        const pubHeaders = Headers.fromInput({ authorization: "Bearer peal_sk_publisher" });

        // Bootstrap workspace & ad account as human owner
        yield* access.CreateWorkspace(
          new CreateWorkspace({
            name: "Northwind MCP",
            ownerId,
            slug: "northwind-mcp",
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
          { headers: personHeaders },
        );
        yield* ads.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId: adAccId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Northwind Meta Ads",
            externalAccountId: "act_99001",
            network: "meta",
            vaultRef: "vault/meta/mcp",
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* ads.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId: adAccId,
            dailyBudgetCapCents: 15_000,
            enableWrites: true,
            monthlySpendCeilingCents: 200_000,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;

        // 1. Verify exact 24 MCP tools list (18 social + 6 ads, zero direct approve_ad_change tool!)
        const listRes = yield* handlePealMcpRequest(mcpHeaders, {
          id: 1,
          jsonrpc: "2.0",
          method: "tools/list",
        });
        const listedNames = (listRes.result?.tools ?? []).map((t) => t.name);
        expect(listedNames.length).toBe(24);
        expect(listedNames).toEqual(PEAL_MCP_TOOL_CATALOG.map((t) => t.name));
        expect(listedNames).not.toContain("approve_ad_change");

        // 2. Agent drafts post -> submits for review -> creates zero-login review link
        const draftRes = yield* handlePealMcpRequest(mcpHeaders, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              postId: "post_mcp_1",
              text: "Shipping Peal V2 with 24 focused MCP tools.",
              workspaceId: wsId,
            },
            name: "create_post",
          },
        });
        expect(draftRes.result?.isError).toBeUndefined();
        expect(draftRes.result?.content?.[0]?.text).toContain("post_mcp_1");

        const reviewRes = yield* handlePealMcpRequest(mcpHeaders, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { postId: "post_mcp_1", workspaceId: wsId },
            name: "submit_for_review",
          },
        });
        expect(reviewRes.result?.content?.[0]?.text).toContain("inReview");

        const batchRes = yield* handlePealMcpRequest(mcpHeaders, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              batchId: "rev_mcp_1",
              postIds: ["post_mcp_1"],
              title: "Week of Dec 16",
              workspaceId: wsId,
            },
            name: "create_review_batch_link",
          },
        });
        expect(batchRes.result?.content?.[0]?.text).toContain("/review/rev_mcp_1");

        // 3. Scope safety: `workspace:write`-only agent CANNOT publish (`schedule_post` blocked!)
        const blockedSchedule = yield* handlePealMcpRequest(mcpHeaders, {
          id: 5,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              postId: "post_mcp_1",
              scheduledForIso: "2026-12-20T15:00:00.000Z",
              workspaceId: wsId,
            },
            name: "schedule_post",
          },
        });
        expect(blockedSchedule.error?.code).toBe(-32003);
        expect(blockedSchedule.error?.message).toContain("workspace:publish");

        // Token WITH `workspace:publish` succeeds
        const allowedSchedule = yield* handlePealMcpRequest(pubHeaders, {
          id: 6,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              postId: "post_mcp_1",
              scheduledForIso: "2026-12-20T15:00:00.000Z",
              workspaceId: wsId,
            },
            name: "schedule_post",
          },
        });
        expect(allowedSchedule.result?.content?.[0]?.text).toContain("scheduled");

        // 4. Ads safety loop: MCP `ads:propose` writes Change Sheet proposal (never spends directly)
        const proposeRes = yield* handlePealMcpRequest(mcpHeaders, {
          id: 7,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              adAccountId: adAccId,
              currentValue: "5000",
              field: "daily_budget",
              network: "meta",
              proposalId: "prop_mcp_1",
              proposedDailyBudgetCents: 7500,
              proposedValue: "7500",
              rationale: "7-day ROAS at 3.8x",
              targetRef: "camp_meta_1",
              workspaceId: wsId,
            },
            name: "propose_ad_change",
          },
        });
        expect(proposeRes.result?.content?.[0]?.text).toContain("pendingApproval");
        expect(proposeRes.result?.content?.[0]?.text).toContain("requiresHumanOwnerApproval");
        yield* runtime.control.drain;

        // Nothing executed on Meta until human owner approves!
        expect((yield* adExecMem.getExecutions()).length).toBe(0);

        // Attempting to call non-existent approve tool via MCP fails closed
        const blockedApprove = yield* handlePealMcpRequest(mcpHeaders, {
          id: 8,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { proposalId: "prop_mcp_1", workspaceId: wsId },
            name: "approve_ad_change",
          },
        });
        expect(blockedApprove.error?.code).toBe(-32602);

        // Human owner approves Change Sheet -> AdExecutor runs & verifies!
        yield* ads.ApproveAdChange(
          new ApproveAdChange({
            accountStatus: "writesApproved",
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 15_000,
              monthlySpendCeilingCents: 200_000,
            },
            currentMonthSpendCents: 20_000,
            proposalId: AdChangeProposalId.make("prop_mcp_1"),
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;
        expect((yield* adExecMem.getExecutions()).length).toBe(1);

        // 5. Verify HTTP surface (`/openapi.json`, `/.well-known/oauth-protected-resource`) & `@peal-social/sdk` client
        const openApiRes = yield* handlePealHttpRequest(
          new Request("https://api.peal.example/openapi.json"),
        );
        expect(openApiRes.status).toBe(200);
        const openApiText = yield* Effect.promise(() => openApiRes.text());
        expect(openApiText).toContain("Peal V2 API");

        const oauthMetaRes = yield* handlePealHttpRequest(
          new Request("https://api.peal.example/.well-known/oauth-protected-resource"),
        );
        expect(oauthMetaRes.status).toBe(200);
        const oauthMetaText = yield* Effect.promise(() => oauthMetaRes.text());
        expect(oauthMetaText).toContain("/api/mcp");

        // Drive the zero-dep `@peal-social/sdk` directly against `handlePealHttpRequest`
        const managed = ManagedRuntime.make(fullLayer);
        const sdkClient = createPealClient({
          apiKey: "peal_sk_publisher",
          baseUrl: "https://api.peal.example",
          fetch: async (url, init) => {
            const req = new Request(url, init);

            return await managed.runPromise(handlePealHttpRequest(req));
          },
        });

        const sdkPlatforms = yield* Effect.promise(() => sdkClient.system.listPlatforms());
        expect(sdkPlatforms.platforms.length).toBe(8);
        expect(sdkPlatforms.adsNetworks).toEqual(["meta", "google"]);

        const sdkValidated = yield* Effect.promise(() =>
          sdkClient.posts.validate(wsId, {
            platform: "x",
            text: "Check https://peal.social",
          }),
        );
        expect(sdkValidated.linkCount).toBe(1);
        expect(sdkValidated.warnings[0]).toContain("$0.20");
        yield* Effect.promise(() => managed.dispose());
      }).pipe(Effect.provide(fullLayer));
    },
  );
});
