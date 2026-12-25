import { describe, expect, test } from "bun:test";
import { AdAccountId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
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

type CapturedMetaFields = Readonly<Record<string, Schema.Json>>;

const decodeJsonRecord = Schema.decodeOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

const decodeJsonValue = Schema.decodeOption(Schema.fromJsonString(Schema.Json));

const extractRequestFields = (request: HttpClientRequest.HttpClientRequest): CapturedMetaFields => {
  const url = Option.getOrElse(HttpClientRequest.toUrl(request), () => new URL(request.url));
  const entries: Array<readonly [string, Schema.Json]> = [];
  for (const [key, value] of url.searchParams.entries()) {
    entries.push([key, value]);
  }

  if (request.body._tag === "Uint8Array") {
    const text = new TextDecoder().decode(request.body.body);
    const parsedJson = decodeJsonRecord(text);
    if (Option.isSome(parsedJson)) {
      for (const [key, value] of Object.entries(parsedJson.value)) {
        entries.push([key, value]);
      }
    } else if (text.length > 0) {
      for (const [key, value] of new URLSearchParams(text).entries()) {
        entries.push([key, value]);
      }
    }
  }

  return Object.fromEntries(entries);
};

interface CapturedMetaCall {
  readonly fields: CapturedMetaFields;
  readonly method: string;
  readonly pathname: string;
}

const makeMetaStubClient = () => {
  const calls: CapturedMetaCall[] = [];

  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrElse(HttpClientRequest.toUrl(request), () => new URL(request.url));
      const fields = extractRequestFields(request);
      calls.push({ fields, method: request.method, pathname: url.pathname });

      if (request.method === "POST" && url.pathname.endsWith("/campaigns")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ id: "meta_camp_created_1" }), {
            headers: { "content-type": "application/json" },
            status: 200,
          }),
        );
      }

      if (request.method === "POST" && url.pathname.endsWith("/adsets")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ id: "meta_adset_created_1" }), {
            headers: { "content-type": "application/json" },
            status: 200,
          }),
        );
      }

      if (request.method === "POST" && url.pathname.endsWith("/adcreatives")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ id: "meta_creative_created_1" }), {
            headers: { "content-type": "application/json" },
            status: 200,
          }),
        );
      }

      if (request.method === "POST" && url.pathname.endsWith("/ads")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ id: "meta_ad_created_1" }), {
            headers: { "content-type": "application/json" },
            status: 200,
          }),
        );
      }

      if (request.method === "GET" && url.pathname.endsWith("/meta_camp_created_1")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(
            JSON.stringify({
              account_id: "123456789",
              id: "meta_camp_created_1",
              name: "Verified Campaign",
              status: "PAUSED",
            }),
            { headers: { "content-type": "application/json" }, status: 200 },
          ),
        );
      }

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify({ error: { message: `Unhandled ${request.url}` } }), {
          headers: { "content-type": "application/json" },
          status: 404,
        }),
      );
    }),
  );

  return { calls, client };
};

const metaCreds = {
  accessToken: Redacted.make("tok_synthetic_meta_compliance"),
  currency: "EUR",
  externalAccountId: "act_123456789",
};

const parseFieldValue = (raw: Schema.Json | undefined): Schema.Json | undefined => {
  if (!Schema.is(Schema.String)(raw)) {
    return raw;
  }

  return Option.getOrElse(decodeJsonValue(raw), () => raw);
};

const ChangeSheetDataSchema = Schema.Struct({
  data: Schema.Struct({
    dsaBeneficiary: Schema.optionalKey(Schema.String),
    dsaPayor: Schema.optionalKey(Schema.String),
    id: Schema.String,
    specialAdCategories: Schema.optionalKey(Schema.Array(Schema.String)),
    status: Schema.String,
    targetCountries: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
});

const ErrorEnvelopeSchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    message: Schema.String,
  }),
});

const makeMetaRestHarness = () =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const platformStore = yield* PlatformStore;
    const opStore = yield* OperationalStore;
    const workspaceId = WorkspaceId.make("ws_meta_rest_dsa");

    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_meta_rest_agent"),
      revoked: false,
      role: "editor",
      scopes: ["workspace:read", "ads:read", "ads:propose"],
      secret: "sk_test_synthetic_meta_dsa_agent",
      userId: UserId.make("usr_meta_rest_agent"),
      workspaceId,
    });

    yield* auth.registerSession({
      email: "owner@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: "sess_meta_rest_owner",
      userId: UserId.make("usr_meta_rest_owner"),
      workspaceId,
    });

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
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

    return { dispose, handler, workspaceId };
  }).pipe(Effect.provide([AuthServiceMemory, PlatformStoreMemory, OperationalStoreMemory]));

describe("MetaAdsAdapter Special Ad Categories & EU DSA compliance", () => {
  test("sends declared special_ad_categories and special_ad_category_country to Meta campaign creation instead of hardcoded []", async () => {
    const { calls, client } = makeMetaStubClient();
    const adapter = makeMetaAdsAdapter(client);

    const result = await Effect.runPromise(
      adapter.applyAndVerify({
        credentials: metaCreds,
        field: "campaign",
        kind: "createPausedCampaign",
        proposedDailyBudgetCents: 5000,
        proposedValue: "Housing Launch US",
        specialAdCategories: ["HOUSING"],
        targetCountries: ["US"],
        targetRef: "new",
      }),
    );

    expect(result.liveVerifiedValue).toBe("meta_camp_created_1:PAUSED");
    const campaignCall = calls.find(
      (call) => call.method === "POST" && call.pathname.endsWith("/campaigns"),
    );
    expect(campaignCall).toBeDefined();
    expect(parseFieldValue(campaignCall?.fields["special_ad_categories"])).toEqual(["HOUSING"]);
    expect(parseFieldValue(campaignCall?.fields["special_ad_category_country"])).toEqual(["US"]);
  });

  test("normalizes legacy CREDIT to FINANCIAL_PRODUCTS_SERVICES and maps NONE to []", async () => {
    const creditStub = makeMetaStubClient();
    await Effect.runPromise(
      makeMetaAdsAdapter(creditStub.client).applyAndVerify({
        credentials: metaCreds,
        field: "campaign",
        kind: "createPausedCampaign",
        proposedValue: "Financial Product Campaign",
        specialAdCategories: ["CREDIT"],
        targetRef: "new",
      }),
    );

    const creditCampaignCall = creditStub.calls.find(
      (call) => call.method === "POST" && call.pathname.endsWith("/campaigns"),
    );
    expect(parseFieldValue(creditCampaignCall?.fields["special_ad_categories"])).toEqual([
      "FINANCIAL_PRODUCTS_SERVICES",
    ]);

    const noneStub = makeMetaStubClient();
    await Effect.runPromise(
      makeMetaAdsAdapter(noneStub.client).applyAndVerify({
        credentials: metaCreds,
        field: "campaign",
        kind: "createPausedCampaign",
        proposedValue: "Standard Campaign",
        specialAdCategories: ["NONE"],
        targetRef: "new",
      }),
    );

    const noneCampaignCall = noneStub.calls.find(
      (call) => call.method === "POST" && call.pathname.endsWith("/campaigns"),
    );
    expect(parseFieldValue(noneCampaignCall?.fields["special_ad_categories"])).toEqual([]);
    expect(noneCampaignCall?.fields["special_ad_category_country"]).toBeUndefined();
  });

  test("rejects EU/EEA targeting without both dsaBeneficiary and dsaPayor before calling Meta API", async () => {
    const { calls, client } = makeMetaStubClient();
    const adapter = makeMetaAdsAdapter(client);

    const outcome = await Effect.runPromise(
      adapter
        .applyAndVerify({
          credentials: metaCreds,
          field: "boostDailyBudgetUsd",
          kind: "boostOrganicPost",
          proposedDailyBudgetCents: 5000,
          proposedValue: "France Launch Boost",
          targetCountries: ["FR"],
          targetRef: "12345_67890",
        })
        .pipe(Effect.result),
    );

    expect(Result.isFailure(outcome)).toBe(true);
    if (Result.isFailure(outcome)) {
      expect(outcome.failure.kind).toBe("invalid_request");
      expect(outcome.failure.nothingWritten).toBe(true);
      expect(outcome.failure.reason).toContain("dsaBeneficiary");
      expect(outcome.failure.reason).toContain("dsaPayor");
    }
    expect(calls).toEqual([]);
  });

  test("passes targetCountries, dsa_beneficiary, dsa_payor, and special_ad_categories on EU boost creation", async () => {
    const { calls, client } = makeMetaStubClient();
    const adapter = makeMetaAdsAdapter(client);

    const result = await Effect.runPromise(
      adapter.applyAndVerify({
        credentials: metaCreds,
        dsaBeneficiary: "Northstar Europe SAS",
        dsaPayor: "Northstar Holdings SAS",
        field: "boostDailyBudgetUsd",
        kind: "boostOrganicPost",
        proposedDailyBudgetCents: 5000,
        proposedValue: "EU Recruiting Boost",
        specialAdCategories: ["EMPLOYMENT"],
        targetCountries: ["FR", "DE"],
        targetRef: "12345_67890",
      }),
    );

    expect(result.previousValueSnapshot).toBe("delete:meta_camp_created_1");

    const campaignCall = calls.find(
      (call) => call.method === "POST" && call.pathname.endsWith("/campaigns"),
    );
    expect(parseFieldValue(campaignCall?.fields["special_ad_categories"])).toEqual(["EMPLOYMENT"]);
    expect(parseFieldValue(campaignCall?.fields["special_ad_category_country"])).toEqual([
      "FR",
      "DE",
    ]);

    const adSetCall = calls.find(
      (call) => call.method === "POST" && call.pathname.endsWith("/adsets"),
    );
    expect(adSetCall).toBeDefined();
    expect(parseFieldValue(adSetCall?.fields["targeting"])).toEqual({
      geo_locations: { countries: ["FR", "DE"] },
    });
    expect(adSetCall?.fields["dsa_beneficiary"]).toBe("Northstar Europe SAS");
    expect(adSetCall?.fields["dsa_payor"]).toBe("Northstar Holdings SAS");
  });

  test("preserves backwards-compatible US default targeting and empty special_ad_categories when optional fields are omitted", async () => {
    const { calls, client } = makeMetaStubClient();
    const adapter = makeMetaAdsAdapter(client);

    await Effect.runPromise(
      adapter.applyAndVerify({
        credentials: metaCreds,
        field: "boostDailyBudgetUsd",
        kind: "boostOrganicPost",
        proposedDailyBudgetCents: 2500,
        proposedValue: "Legacy Default Boost",
        targetRef: "12345_67890",
      }),
    );

    const campaignCall = calls.find(
      (call) => call.method === "POST" && call.pathname.endsWith("/campaigns"),
    );
    expect(parseFieldValue(campaignCall?.fields["special_ad_categories"])).toEqual([]);
    expect(campaignCall?.fields["special_ad_category_country"]).toBeUndefined();

    const adSetCall = calls.find(
      (call) => call.method === "POST" && call.pathname.endsWith("/adsets"),
    );
    expect(parseFieldValue(adSetCall?.fields["targeting"])).toEqual({
      geo_locations: { countries: ["US"] },
    });
    expect(adSetCall?.fields["dsa_beneficiary"]).toBeUndefined();
    expect(adSetCall?.fields["dsa_payor"]).toBeUndefined();
  });

  test("REST POST /v1/ads/change-sheets enforces EU DSA validation and persists compliance fields on GET", async () => {
    const { dispose, handler, workspaceId } = await Effect.runPromise(makeMetaRestHarness());
    try {
      const connectRes = await handler(
        new Request("http://peal.test/v1/ConnectAdAccount", {
          body: JSON.stringify({
            input: {
              adAccountId: AdAccountId.make("ad_meta_eu_1"),
              currency: "EUR",
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "Northstar EU Meta",
              externalAccountId: "act_eu_meta_1",
              network: "meta",
              vaultRef: `vault:${workspaceId}:ad_meta_eu_1`,
              workspaceId,
            },
          }),
          headers: {
            authorization: "Bearer sess_meta_rest_owner",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(connectRes.status).toBe(200);

      // EU targeting without DSA fields -> 400 INVALID_REQUEST
      const blockedRes = await handler(
        new Request("http://peal.test/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_meta_eu_1",
            currency: "EUR",
            currentValue: "None",
            field: "boostDailyBudgetUsd",
            kind: "boostOrganicPost",
            network: "meta",
            proposedDailyBudgetMinorUnits: 5000,
            proposedValue: "Paris Listing Boost",
            rationale: "Boost listing post in France.",
            specialAdCategories: ["HOUSING"],
            targetCountries: ["FR"],
            targetRef: "12345_67890",
          }),
          headers: {
            authorization: "Bearer sk_test_synthetic_meta_dsa_agent",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(blockedRes.status).toBe(400);
      const blockedBody = Schema.decodeUnknownSync(ErrorEnvelopeSchema)(await blockedRes.json());
      expect(blockedBody.error.code).toBe("INVALID_REQUEST");
      expect(blockedBody.error.message).toContain("dsaBeneficiary");

      // EU targeting WITH DSA fields -> 200 and round-trips on GET
      const okRes = await handler(
        new Request("http://peal.test/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_meta_eu_1",
            currency: "EUR",
            currentValue: "None",
            dsaBeneficiary: "Northstar Europe SAS",
            dsaPayor: "Northstar Holdings SAS",
            field: "boostDailyBudgetUsd",
            kind: "boostOrganicPost",
            network: "meta",
            proposedDailyBudgetMinorUnits: 5000,
            proposedValue: "Paris Listing Boost",
            rationale: "Boost listing post in France with EU DSA disclosure.",
            specialAdCategories: ["HOUSING"],
            targetCountries: ["FR"],
            targetRef: "12345_67890",
          }),
          headers: {
            authorization: "Bearer sk_test_synthetic_meta_dsa_agent",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(okRes.status).toBe(200);
      const created = Schema.decodeUnknownSync(ChangeSheetDataSchema)(await okRes.json());
      expect(created.data.specialAdCategories).toEqual(["HOUSING"]);
      expect(created.data.targetCountries).toEqual(["FR"]);
      expect(created.data.dsaBeneficiary).toBe("Northstar Europe SAS");
      expect(created.data.dsaPayor).toBe("Northstar Holdings SAS");

      const getRes = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${created.data.id}`, {
          headers: { authorization: "Bearer sess_meta_rest_owner" },
          method: "GET",
        }),
      );
      expect(getRes.status).toBe(200);
      const fetched = Schema.decodeUnknownSync(ChangeSheetDataSchema)(await getRes.json());
      expect(fetched.data.specialAdCategories).toEqual(["HOUSING"]);
      expect(fetched.data.targetCountries).toEqual(["FR"]);
      expect(fetched.data.dsaBeneficiary).toBe("Northstar Europe SAS");
      expect(fetched.data.dsaPayor).toBe("Northstar Holdings SAS");
    } finally {
      await dispose();
    }
  });
});
