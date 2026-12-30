import { describe, expect, test } from "bun:test";
import { ConnectAdAccount, PealApi } from "@peal/domain";
import { AdAccountId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { classifyGoogleAdsError } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import {
  META_SPECIAL_AD_CATEGORIES,
  normalizeMetaSpecialAdCategory,
  parseMetaAdAccountUsage,
} from "../src/adapters/ads/MetaAdsAdapter.ts";
import {
  classifyTikTokAdsError,
  makeTikTokAdsAdapter,
} from "../src/adapters/ads/TikTokAdsAdapter.ts";
import {
  buildOAuth1aAuthorizationHeader,
  makeXAdsAdapter,
} from "../src/adapters/ads/XAdsAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { syncIdleAdAccount, waitForCurrentBudget } from "./support/adBudget.ts";

const makeStubHttpClient = (
  handler: (
    url: string,
    method: string,
    bodyText: string,
  ) => {
    readonly body: unknown;
    readonly status?: number;
  },
): HttpClient.HttpClient =>
  HttpClient.make((request) =>
    Effect.gen(function* () {
      let bodyText = "";
      if (request.body._tag === "Uint8Array") {
        bodyText = new TextDecoder().decode(request.body.body);
      }
      const response = handler(request.url, request.method, bodyText);

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(response.body), {
          headers: { "content-type": "application/json" },
          status: response.status ?? 200,
        }),
      );
    }),
  );

const ChangeSheetResponseSchema = Schema.Struct({
  data: Schema.Struct({
    approvedBy: Schema.NullOr(Schema.String),
    budgetDeltaPct: Schema.NullOr(Schema.Finite),
    currency: Schema.String,
    id: Schema.String,
    learningPhaseWarning: Schema.Boolean,
    status: Schema.String,
  }),
});

const ErrorCodeSchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
  }),
});

const makeAdsApiHarness = () =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const platformStore = yield* PlatformStore;
    const opStore = yield* OperationalStore;
    const workspaceId = WorkspaceId.make("ws_ads_safety");

    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_ads_agent"),
      revoked: false,
      role: "editor",
      scopes: ["workspace:read", "ads:read", "ads:propose"],
      secret: "peal_sk_ads_agent",
      userId: UserId.make("usr_agent"),
      workspaceId,
    });

    yield* auth.registerSession({
      email: "owner@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: "sess_owner_ads",
      userId: UserId.make("usr_owner"),
      workspaceId,
    });

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory({ currentDailyBudgetCents: 10_000 });
    const runtime = makePealRuntimeInMemory();

    const infra = Layer.mergeAll(
      Layer.succeed(AuthService, auth),
      Layer.succeed(PlatformStore, platformStore),
      Layer.succeed(OperationalStore, opStore),
      MailerMemory,
      PostHogServiceMemory,
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        xAdsEnabled: false,
      }),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(infra));
    const runtimeWithAuth = Layer.mergeAll(
      infra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );
    const routesLayer = PealServerRoutes.pipe(Layer.provide(runtimeWithAuth));
    const { dispose, handler } = HttpRouter.toWebHandler(routesLayer);

    return { dispose, handler, runtime, runtimeWithAuth, workspaceId };
  }).pipe(
    Effect.provide([
      AuthServiceMemory,
      PlatformStoreMemory,
      OperationalStoreMemory,
      ServerConfigTest({}),
    ]),
  );

describe("PR #8 — Paid Ads safety containment, Option A native currencies, TikTok Ads v1.3, and gated X Ads v12", () => {
  test("TikTok Ads v1.3 converts minor units to major decimals, defaults to DISABLE, and catches HTTP-200 error codes", async () => {
    expect(classifyTikTokAdsError(0)).toBe("ok");
    expect(classifyTikTokAdsError(40_100)).toBe("rate_limited");
    expect(classifyTikTokAdsError(40_105)).toBe("auth_expired");
    expect(classifyTikTokAdsError(40_110)).toBe("validation_error");

    const seenPayloads: string[] = [];
    let currentBudget = 50;
    const client = makeStubHttpClient((url, _method, bodyText) => {
      if (bodyText.length > 0) {
        seenPayloads.push(bodyText);
      }
      if (url.includes("/campaign/create/")) {
        return { body: { code: 0, data: { campaign_id: "tt_cmp_1" }, message: "OK" } };
      }
      if (url.includes("/campaign/update/")) {
        currentBudget = 75;
        return { body: { code: 0, data: {}, message: "OK" } };
      }
      if (url.includes("/campaign/get/")) {
        return {
          body: {
            code: 0,
            data: {
              list: [
                {
                  budget: currentBudget,
                  budget_mode: "BUDGET_MODE_DAY",
                  campaign_id: "tt_cmp_1",
                  operation_status: "DISABLE",
                },
              ],
            },
            message: "OK",
          },
        };
      }
      return { body: { code: 40_110, message: "Budget below minimum" } };
    });

    const adapter = makeTikTokAdsAdapter(client);
    const created = await Effect.runPromise(
      adapter.applyAndVerify({
        credentials: {
          accessToken: Redacted.make("tt_tok"),
          currency: "USD",
          externalAccountId: "7123456789",
        },
        field: "campaign",
        kind: "createPausedCampaign",
        proposedDailyBudgetCents: 5000,
        proposedValue: "Q4 Launch",
        targetRef: "new",
      }),
    );

    expect(created.liveVerifiedValue).toBe("tt_cmp_1:DISABLE");
    expect(seenPayloads[0]).toContain('"budget":50');
    expect(seenPayloads[0]).toContain('"operation_status":"DISABLE"');

    const updated = await Effect.runPromise(
      adapter.applyAndVerify({
        credentials: {
          accessToken: Redacted.make("tt_tok"),
          currency: "USD",
          externalAccountId: "7123456789",
        },
        field: "budget",
        kind: "updateBudget",
        proposedDailyBudgetCents: 7500,
        proposedValue: "$75",
        targetRef: "tt_cmp_1",
      }),
    );
    expect(updated.liveVerifiedValue).toBe("7500");
    expect(updated.previousValueSnapshot).toBe("5000");

    // HTTP 200 with non-zero TikTok code must fail!
    const failResult = await Effect.runPromise(
      adapter
        .fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: {
            accessToken: Redacted.make("tt_tok"),
            currency: "USD",
            externalAccountId: "7123456789",
          },
        })
        .pipe(Effect.result),
    );
    expect(Result.isFailure(failResult)).toBe(true);
  });

  test("X Ads v12 fails closed when disabled and signs OAuth 1.0a HMAC-SHA1 requests when enabled", async () => {
    const stubClient = makeStubHttpClient(() => ({
      body: {
        data: { daily_budget_amount_local_micro: 50_000_000, entity_status: "PAUSED", id: "xc_1" },
      },
    }));

    const disabledAdapter = makeXAdsAdapter(stubClient, { enabled: false });
    const blocked = await Effect.runPromise(
      disabledAdapter
        .fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: { accessToken: Redacted.make("t:s"), externalAccountId: "18ce54d4x5t" },
        })
        .pipe(Effect.result),
    );
    expect(Result.isFailure(blocked)).toBe(true);
    if (Result.isFailure(blocked)) {
      expect(blocked.failure.reason).toContain("FEATURE_DISABLED");
    }

    const authHeader = await Effect.runPromise(
      buildOAuth1aAuthorizationHeader({
        consumerKey: "ck_1",
        consumerSecret: "cs_1",
        method: "GET",
        token: "tok_1",
        tokenSecret: "sec_1",
        url: "https://ads-api.x.com/12/accounts/18ce54d4x5t/campaigns",
      }),
    );
    expect(authHeader.startsWith("OAuth ")).toBe(true);
    expect(authHeader).toContain('oauth_signature_method="HMAC-SHA1"');
  });

  test("Meta Special Ad Categories & BUCU parser and Google GCP tier error classifier match v26/v27 specs", () => {
    expect(META_SPECIAL_AD_CATEGORIES).toContain("FINANCIAL_PRODUCTS_SERVICES");
    expect(normalizeMetaSpecialAdCategory("CREDIT")).toBe("FINANCIAL_PRODUCTS_SERVICES");
    expect(
      parseMetaAdAccountUsage(
        '{"12345":[{"call_count":82,"total_cputime":12,"estimated_time_to_regain_access":15}]}',
      ),
    ).toEqual({ maxPct: 82, regainAccessMinutes: 15, throttle: true });
    expect(
      classifyGoogleAdsError("CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION on tier standard"),
    ).toBe("gcp_tier_not_approved");
  });

  test("Paid ads REST endpoints enforce HumanSession on approvals/caps, split 20%/50% budget deltas, native ISO-4217 currency, and X Ads feature gate", async () => {
    const { dispose, handler, runtime, runtimeWithAuth, workspaceId } =
      await Effect.runPromise(makeAdsApiHarness());
    try {
      // Connect ad_eur_1 via in-process domain command (OAuth callback path) on the shared runtime
      await Effect.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: AdAccountId.make("ad_eur_1"),
              currency: "EUR",
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "EU Ads",
              externalAccountId: "act_eur_1",
              network: "tiktok",
              vaultRef: `vault:${workspaceId}:ad_eur_1`,
              workspaceId,
            }),
            { headers: yield* auth.internalSystemHeaders("ads-safety-test") },
          );
        }).pipe(Effect.provide(runtimeWithAuth)),
      );
      await Effect.runPromise(
        syncIdleAdAccount(workspaceId, AdAccountId.make("ad_eur_1")).pipe(
          Effect.provide(runtimeWithAuth),
        ),
      );

      // API key cannot configure safety ceilings -> 403 HUMAN_SESSION_REQUIRED
      const safetyBlocked = await handler(
        new Request("http://peal.test/v1/ads/accounts/ad_eur_1", {
          body: JSON.stringify({
            currency: "EUR",
            dailyBudgetCapMinorUnits: 50_000,
            enableWrites: true,
            monthlySpendCeilingMinorUnits: 500_000,
          }),
          headers: {
            authorization: "Bearer peal_sk_ads_agent",
            "content-type": "application/json",
          },
          method: "PATCH",
        }),
      );
      expect(safetyBlocked.status).toBe(403);
      expect(Schema.decodeUnknownSync(ErrorCodeSchema)(await safetyBlocked.json()).error.code).toBe(
        "HUMAN_SESSION_REQUIRED",
      );

      // Human owner configures EUR safety ceiling
      const safetyOk = await handler(
        new Request("http://peal.test/v1/ads/accounts/ad_eur_1", {
          body: JSON.stringify({
            currency: "EUR",
            dailyBudgetCapMinorUnits: 50_000,
            enableWrites: true,
            learningPhaseWarnDeltaPct: 20,
            max24hBudgetDeltaPct: 50,
            monthlySpendCeilingMinorUnits: 500_000,
          }),
          headers: {
            authorization: "Bearer sess_owner_ads",
            "content-type": "application/json",
          },
          method: "PATCH",
        }),
      );
      expect(safetyOk.status).toBe(200);

      // An agent proposes a 60% jump -> kept for an owner, whose approval the domain refuses (> 50%).
      // The limit counts from 24 hours ago, so the proposal can't be judged by today's budget.
      const overCap = await handler(
        new Request("http://peal.test/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_eur_1",
            currency: "EUR",
            currentDailyBudgetMinorUnits: 10_000,
            currentValue: "10000",
            field: "daily_budget",
            kind: "updateBudget",
            network: "tiktok",
            proposedDailyBudgetMinorUnits: 16_000,
            proposedValue: "16000",
            rationale: "Aggressive scale",
            targetRef: "tt_cmp_over",
          }),
          headers: {
            authorization: "Bearer peal_sk_ads_agent",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(overCap.status).toBe(200);
      const overCapSheet = Schema.decodeUnknownSync(ChangeSheetResponseSchema)(
        await overCap.json(),
      ).data;
      expect(overCapSheet).toMatchObject({
        budgetDeltaPct: 60,
        learningPhaseWarning: true,
        status: "pendingApproval",
      });
      await waitForCurrentBudget(handler, {
        changeSheetUrl: `http://peal.test/v1/ads/change-sheets/${overCapSheet.id}`,
        token: "peal_sk_ads_agent",
      });
      const overCapApproval = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${overCapSheet.id}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 16_000 }),
          headers: {
            authorization: "Bearer sess_owner_ads",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(overCapApproval.status).toBe(400);
      const overCapRefusal = Schema.decodeUnknownSync(
        Schema.Struct({ error: Schema.Struct({ code: Schema.String, message: Schema.String }) }),
      )(await overCapApproval.json()).error;
      expect(overCapRefusal.code).toBe("SPEND_CEILING_EXCEEDED");
      expect(overCapRefusal.message).toContain("in 24 hours");

      // Agent proposes 30% jump -> accepted in pendingApproval with learningPhaseWarning=true
      const warnRes = await handler(
        new Request("http://peal.test/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_eur_1",
            currency: "EUR",
            currentDailyBudgetMinorUnits: 10_000,
            currentValue: "10000",
            field: "daily_budget",
            kind: "updateBudget",
            network: "tiktok",
            proposedDailyBudgetMinorUnits: 13_000,
            proposedValue: "13000",
            rationale: "Moderate scale within 50% cap",
            targetRef: "tt_cmp_1",
          }),
          headers: {
            authorization: "Bearer peal_sk_ads_agent",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(warnRes.status).toBe(200);
      const sheet = Schema.decodeUnknownSync(ChangeSheetResponseSchema)(await warnRes.json());
      expect(sheet.data.status).toBe("pendingApproval");
      expect(sheet.data.learningPhaseWarning).toBe(true);
      expect(sheet.data.currency).toBe("EUR");
      expect(sheet.data.budgetDeltaPct).toBe(30);

      // Agent cannot self-approve -> 403 HUMAN_SESSION_REQUIRED
      const approveBlocked = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${sheet.data.id}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 13_000 }),
          headers: {
            authorization: "Bearer peal_sk_ads_agent",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(approveBlocked.status).toBe(403);
      expect(
        Schema.decodeUnknownSync(ErrorCodeSchema)(await approveBlocked.json()).error.code,
      ).toBe("HUMAN_SESSION_REQUIRED");

      // Peal reads the campaign's live budget before an owner can approve a change to it
      await waitForCurrentBudget(handler, {
        changeSheetUrl: `http://peal.test/v1/ads/change-sheets/${sheet.data.id}`,
        token: "peal_sk_ads_agent",
      });

      // Human owner approves (verified via in-memory AdExecutor) & rolls back
      const approveOk = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${sheet.data.id}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 13_000 }),
          headers: {
            authorization: "Bearer sess_owner_ads",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(approveOk.status).toBe(200);
      const approvedStatus = Schema.decodeUnknownSync(ChangeSheetResponseSchema)(
        await approveOk.json(),
      ).data.status;
      expect(["approved", "verified"]).toContain(approvedStatus);
      // Wait for async AdChangeExecution policy to complete applyAndVerify -> verified
      let verifiedStatus = approvedStatus;
      for (let attempt = 0; attempt < 20 && verifiedStatus !== "verified"; attempt += 1) {
        await Effect.runPromise(runtime.control.drain);
        const pollRes = await handler(
          new Request(`http://peal.test/v1/ads/change-sheets/${sheet.data.id}`, {
            headers: { authorization: "Bearer sess_owner_ads" },
            method: "GET",
          }),
        );
        verifiedStatus = Schema.decodeUnknownSync(ChangeSheetResponseSchema)(await pollRes.json())
          .data.status;
        if (verifiedStatus !== "verified") {
          await Bun.sleep(10);
        }
      }
      expect(verifiedStatus).toBe("verified");

      const rollbackOk = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${sheet.data.id}/rollback`, {
          headers: {
            authorization: "Bearer sess_owner_ads",
          },
          method: "POST",
        }),
      );
      expect(rollbackOk.status).toBe(200);
      expect(["executing", "rolledBack"]).toContain(
        Schema.decodeUnknownSync(ChangeSheetResponseSchema)(await rollbackOk.json()).data.status,
      );

      let rolledBackStatus = "";
      for (let attempt = 0; attempt < 20 && rolledBackStatus !== "rolledBack"; attempt += 1) {
        await Effect.runPromise(runtime.control.drain);
        const afterRollback = await handler(
          new Request(`http://peal.test/v1/ads/change-sheets/${sheet.data.id}`, {
            headers: {
              authorization: "Bearer sess_owner_ads",
            },
            method: "GET",
          }),
        );
        expect(afterRollback.status).toBe(200);
        rolledBackStatus = Schema.decodeUnknownSync(ChangeSheetResponseSchema)(
          await afterRollback.json(),
        ).data.status;
        if (rolledBackStatus !== "rolledBack") {
          await Bun.sleep(10);
        }
      }
      expect(rolledBackStatus).toBe("rolledBack");

      // Disabled X Ads proposal fails closed -> 403 FEATURE_DISABLED
      const xBlocked = await handler(
        new Request("http://peal.test/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_x_1",
            currency: "USD",
            currentValue: "PAUSED",
            field: "status",
            kind: "pauseCampaign",
            network: "x",
            proposedValue: "PAUSED",
            rationale: "Test disabled X Ads",
            targetRef: "xc_1",
          }),
          headers: {
            authorization: "Bearer peal_sk_ads_agent",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(xBlocked.status).toBe(403);
      expect(Schema.decodeUnknownSync(ErrorCodeSchema)(await xBlocked.json()).error.code).toBe(
        "FEATURE_DISABLED",
      );
    } finally {
      await dispose();
    }
  });
});
