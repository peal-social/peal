import { describe, expect, it } from "@effect/vitest";
import {
  AdAccount,
  ApproveAdChange,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  DisconnectAdAccount,
  PealApi,
  ProposeAdChange,
  RecordAdAccountCleanup,
  ScrubDisconnectedAdAccount,
  SyncAdAccountMonthSpend,
} from "@peal/domain";
import { DEFAULT_AD_CONVERSION_ACTION } from "@peal/shared/Ads";
import { PaidAdDailyMetric } from "@peal/shared/Analytics";
import { AdAccountId, AdChangeProposalId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { makeGoogleAdsAdapter } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import { makeTikTokAdsAdapter } from "../src/adapters/ads/TikTokAdsAdapter.ts";
import { makeXAdsAdapter } from "../src/adapters/ads/XAdsAdapter.ts";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService } from "../src/auth/AuthService.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { OAuthProfileLookupError, resolveAdAccountProfiles } from "../src/http/oauth/profiles.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import {
  decodeRequestBody,
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  startOAuthFlow,
} from "./connection-harness.ts";

const ChoiceResponseSchema = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({
      connected: Schema.Boolean,
      detail: Schema.String,
      displayName: Schema.String,
      externalAccountId: Schema.String,
    }),
  ),
  cancelUrl: Schema.String,
  provider: Schema.String,
});

const ChosenResponseSchema = Schema.Struct({ redirectUrl: Schema.String });

const PaidAdDailyMetricJson = Schema.fromJsonString(PaidAdDailyMetric);

const RestChangeSheetResponseSchema = Schema.Struct({
  data: Schema.Struct({ targetRef: Schema.String }),
});

const decodeJson =
  <A>(schema: Schema.Decoder<A, never>) =>
  (response: Response) =>
    Effect.promise(() => response.json()).pipe(
      Effect.map((raw) => Schema.decodeUnknownSync(schema)(raw)),
    );

describe("PR-A8 — Google Ads MCC traversal, TargetRef normalization, conversions & write/rollback safety", () => {
  it.live(
    "traverses MCC customer_client leaf accounts (level <= 2), prefers direct on dedup, omits developer-token, and fails cleanly when MCC has 0 clients",
    () =>
      Effect.gen(function* () {
        const seenRequests: {
          readonly developerToken: string | undefined;
          readonly loginCustomerId: string | undefined;
          readonly query: string;
          readonly url: string;
        }[] = [];

        const fakeHttp = PublicHttpFake((request) => {
          const url = new URL(request.url);
          const bodyText = decodeRequestBody(request);
          seenRequests.push({
            developerToken: request.headers["developer-token"],
            loginCustomerId: request.headers["login-customer-id"],
            query: bodyText,
            url: request.url,
          });

          if (url.pathname === "/v26/customers:listAccessibleCustomers") {
            return jsonReply({
              resourceNames: ["customers/1001", "customers/1002", "customers/2000"],
            });
          }

          if (url.pathname === "/v26/customers/1001/googleAds:search") {
            return jsonReply({
              results: [
                {
                  customer: {
                    currencyCode: "USD",
                    descriptiveName: "Direct Acme",
                    id: "1001",
                    manager: false,
                    status: "ENABLED",
                  },
                },
              ],
            });
          }

          if (url.pathname === "/v26/customers/1002/googleAds:search") {
            return jsonReply({
              results: [
                {
                  customer: {
                    currencyCode: "USD",
                    descriptiveName: "Closed Old Account",
                    id: "1002",
                    manager: false,
                    status: "CANCELED",
                  },
                },
              ],
            });
          }

          if (url.pathname === "/v26/customers/2000/googleAds:search") {
            if (bodyText.includes("FROM customer LIMIT 1")) {
              return jsonReply({
                results: [
                  {
                    customer: {
                      currencyCode: "EUR",
                      descriptiveName: "Northwind Agency MCC",
                      id: "2000",
                      manager: true,
                      status: "ENABLED",
                    },
                  },
                ],
              });
            }

            if (bodyText.includes("FROM customer_client")) {
              return jsonReply({
                results: [
                  {
                    customerClient: {
                      currencyCode: "EUR",
                      descriptiveName: "Client One",
                      hidden: false,
                      id: "3001",
                      level: 1,
                      manager: false,
                      status: "ENABLED",
                    },
                  },
                  {
                    customerClient: {
                      currencyCode: "GBP",
                      descriptiveName: "Nested Client Two",
                      hidden: false,
                      id: "3002",
                      level: "2",
                      manager: false,
                      status: "SUSPENDED",
                    },
                  },
                  // Duplicate of direct client 1001 — direct entry must win
                  {
                    customerClient: {
                      currencyCode: "USD",
                      descriptiveName: "Direct Acme via MCC",
                      hidden: false,
                      id: "1001",
                      level: 1,
                      manager: false,
                      status: "ENABLED",
                    },
                  },
                  // Excluded: hidden, manager, level > 2, canceled
                  {
                    customerClient: {
                      currencyCode: "USD",
                      descriptiveName: "Hidden Client",
                      hidden: true,
                      id: "3003",
                      level: 1,
                      manager: false,
                      status: "ENABLED",
                    },
                  },
                  {
                    customerClient: {
                      currencyCode: "USD",
                      descriptiveName: "Sub Manager",
                      hidden: false,
                      id: "3004",
                      level: 1,
                      manager: true,
                      status: "ENABLED",
                    },
                  },
                  {
                    customerClient: {
                      currencyCode: "USD",
                      descriptiveName: "Too Deep Client",
                      hidden: false,
                      id: "3005",
                      level: 3,
                      manager: false,
                      status: "ENABLED",
                    },
                  },
                ],
              });
            }
          }

          return jsonReply({}, 404);
        });

        const profiles = yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;

          return yield* resolveAdAccountProfiles(publicHttp, "google", "tok_mcc", Option.none());
        }).pipe(Effect.provide(fakeHttp));

        // Never requires developer-token
        expect(seenRequests.every((entry) => entry.developerToken === undefined)).toBe(true);
        // Sends login-customer-id on every googleAds:search
        const searchRequests = seenRequests.filter((entry) =>
          entry.url.includes("googleAds:search"),
        );
        expect(searchRequests.length).toBe(4);
        for (const search of searchRequests) {
          expect(search.loginCustomerId).toBeDefined();
        }
        const clientQuery = searchRequests.find((entry) =>
          entry.query.includes("FROM customer_client"),
        );
        expect(clientQuery?.loginCustomerId).toBe("2000");
        expect(clientQuery?.query).toContain("customer_client.level <= 2");

        expect(profiles).toEqual([
          {
            currency: "USD",
            displayName: "Direct Acme",
            externalAccountId: "1001",
          },
          {
            currency: "EUR",
            displayName: "Client One",
            externalAccountId: "3001",
            loginCustomerId: "2000",
            managerDisplayName: "Northwind Agency MCC",
          },
          {
            currency: "GBP",
            displayName: "Nested Client Two",
            externalAccountId: "3002",
            loginCustomerId: "2000",
            managerDisplayName: "Northwind Agency MCC",
          },
        ]);

        // MCC-only with 0 enabled/suspended leaf clients fails cleanly with no_accessible_ad_account
        const emptyMccHttp = PublicHttpFake((request) => {
          const url = new URL(request.url);
          const bodyText = decodeRequestBody(request);
          if (url.pathname === "/v26/customers:listAccessibleCustomers") {
            return jsonReply({ resourceNames: ["customers/2000"] });
          }
          if (bodyText.includes("FROM customer LIMIT 1")) {
            return jsonReply({
              results: [
                {
                  customer: {
                    currencyCode: "EUR",
                    descriptiveName: "Empty MCC",
                    id: "2000",
                    manager: true,
                    status: "ENABLED",
                  },
                },
              ],
            });
          }

          return jsonReply({ results: [] });
        });

        const emptyError = yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;

          return yield* resolveAdAccountProfiles(publicHttp, "google", "tok_mcc", Option.none());
        }).pipe(Effect.provide(emptyMccHttp), Effect.flip);

        expect(emptyError).toBeInstanceOf(OAuthProfileLookupError);
        expect(emptyError.code).toBe("no_accessible_ad_account");
      }),
  );

  it.live(
    "formats MCC choice detail as '<id> · via <manager>', persists loginCustomerId in TokenVault + WorkspaceAds, and scrubs it idempotently on disconnect",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_google_mcc_choice");
          const onOutbound = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
            const url = new URL(request.url);
            const bodyText = decodeRequestBody(request);
            if (url.pathname.endsWith("/token")) {
              return jsonReply({
                access_token: "google_mcc_access",
                refresh_token: "google_mcc_refresh",
                scope: "openid https://www.googleapis.com/auth/adwords",
              });
            }
            if (url.pathname.endsWith("customers:listAccessibleCustomers")) {
              return jsonReply({ resourceNames: ["customers/1001", "customers/2000"] });
            }
            if (url.pathname.includes("/customers/1001/")) {
              return jsonReply({
                results: [
                  {
                    customer: {
                      currencyCode: "USD",
                      descriptiveName: "Direct Brand",
                      id: "1001",
                      manager: false,
                      status: "ENABLED",
                    },
                  },
                ],
              });
            }
            if (
              url.pathname.includes("/customers/2000/") &&
              bodyText.includes("FROM customer LIMIT 1")
            ) {
              return jsonReply({
                results: [
                  {
                    customer: {
                      currencyCode: "EUR",
                      descriptiveName: "Summit Agency",
                      id: "2000",
                      manager: true,
                      status: "ENABLED",
                    },
                  },
                ],
              });
            }

            return jsonReply({
              results: [
                {
                  customerClient: {
                    currencyCode: "EUR",
                    descriptiveName: "Summit Client",
                    hidden: false,
                    id: "3001",
                    level: 1,
                    manager: false,
                    status: "ENABLED",
                  },
                },
              ],
            });
          };

          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
            config: {
              googleAdsClientId: Option.some("google_ads_client"),
              googleAdsClientSecret: Option.some(Redacted.make("google_ads_secret")),
            },
            onOutbound,
          });

          yield* Effect.gen(function* () {
            const vault = yield* TokenVault;
            const auth = yield* AuthService;
            const peal = yield* PealApi.Client;
            const adAccounts = yield* AdAccount;
            const { ownerHeaders } = yield* seedConnectionWorkspace({
              prefix: "googlemcc",
              workspaceId,
            });
            const sysHeaders = yield* auth.internalSystemHeaders("mcc-test");
            const ownerRpcHeaders = Headers.fromInput(ownerHeaders);
            yield* runtime.control.drain;

            const started = yield* startOAuthFlow(
              req,
              `/api/oauth/${workspaceId}/ads/google/start`,
              ownerHeaders,
            );
            const callback = yield* req(
              `/api/oauth/ads/google/callback?code=signed_in&state=${started.state}`,
              { headers: { cookie: started.cookie } },
            );
            expect(callback.status).toBe(302);
            const choiceCookie = (callback.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

            const listed = yield* req("/api/oauth/choice", {
              headers: { cookie: choiceCookie },
            }).pipe(Effect.flatMap(decodeJson(ChoiceResponseSchema)));

            expect(listed.accounts).toEqual([
              {
                connected: false,
                detail: "1001",
                displayName: "Direct Brand",
                externalAccountId: "1001",
              },
              {
                connected: false,
                detail: "3001 · via Summit Agency",
                displayName: "Summit Client",
                externalAccountId: "3001",
              },
            ]);

            const chosen = yield* req("/api/oauth/choice", {
              body: JSON.stringify({ externalAccountId: "3001" }),
              headers: {
                "content-type": "application/json",
                cookie: choiceCookie,
                origin: "https://app.peal.social",
              },
              method: "POST",
            }).pipe(Effect.flatMap(decodeJson(ChosenResponseSchema)));
            const accountId = new URL(chosen.redirectUrl).searchParams.get("accountId") ?? "";

            const stored = yield* vault.getAdCredential(accountId, {
              network: "google",
              workspaceId,
            });
            expect(stored.credentials).toMatchObject({
              currency: "EUR",
              externalAccountId: "3001",
              loginCustomerId: "2000",
            });

            yield* runtime.control.drain;
            const adsView = yield* peal.WorkspaceAds.get(workspaceId, { headers: sysHeaders });
            expect(adsView?.accounts[accountId]).toMatchObject({
              defaultAttributionWindow: "data_driven",
              displayName: "Summit Client",
              externalAccountId: "3001",
              loginCustomerId: "2000",
              network: "google",
            });

            const accountState = yield* adAccounts.get(AdAccount.ref(AdAccountId.make(accountId)));
            expect(accountState._tag).toBe("Connected");
            if (accountState._tag === "Connected") {
              expect(accountState.loginCustomerId).toBe("2000");
            }

            // Disconnect + ScrubDisconnectedAdAccount strips externalAccountId, loginCustomerId, defaultConversionAction idempotently
            yield* peal.DisconnectAdAccount(
              new DisconnectAdAccount({
                adAccountId: AdAccountId.make(accountId),
                workspaceId,
              }),
              { headers: ownerRpcHeaders },
            );

            const firstScrub = yield* adAccounts.rewrite(
              AdAccountId.make(accountId),
              new ScrubDisconnectedAdAccount(),
              { rewriteId: "scrub_disconnected:2026-12-30" },
            );
            expect(firstScrub.changed).toBeGreaterThan(0);

            const secondScrub = yield* adAccounts.rewrite(
              AdAccountId.make(accountId),
              new ScrubDisconnectedAdAccount(),
              { rewriteId: "scrub_disconnected:2026-12-31" },
            );
            expect(secondScrub.changed).toBe(0);

            yield* peal.RecordAdAccountCleanup(
              new RecordAdAccountCleanup({
                adAccountId: AdAccountId.make(accountId),
                workspaceId,
              }),
              { headers: sysHeaders },
            );
            yield* runtime.control.drain;

            const scrubbedView = yield* peal.WorkspaceAds.get(workspaceId, { headers: sysHeaders });
            expect(scrubbedView?.accounts[accountId]).toBeDefined();
            expect(scrubbedView?.accounts[accountId]?.externalAccountId).toBeUndefined();
            expect(scrubbedView?.accounts[accountId]?.loginCustomerId).toBeUndefined();
            expect(scrubbedView?.accounts[accountId]?.defaultConversionAction).toBeUndefined();
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "forwards login-customer-id on reads/writes/rollbacks (omits when absent), normalizes bare IDs, blocks cross-account IDs, classifies 4xx vs 5xx writes, and verifies GAQL rollback read-back",
    () =>
      Effect.gen(function* () {
        const seenLoginHeaders: (string | undefined)[] = [];
        let liveStatus = "ENABLED";
        let liveMicros = "50000000";
        let criterionPresent = false;
        let forceWriteStatus = 200;
        let ignoreNextRollbackWrite = false;
        let seenBudgetReadTarget = "";

        const fakeClient = HttpClient.make((request) =>
          Effect.sync(() => {
            seenLoginHeaders.push(request.headers["login-customer-id"]);
            const bodyText = decodeRequestBody(request);

            if (request.url.includes("campaigns:mutate")) {
              if (forceWriteStatus !== 200) {
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json(
                    { error: { code: forceWriteStatus, message: "Upstream refusal" } },
                    { status: forceWriteStatus },
                  ),
                );
              }
              if (!ignoreNextRollbackWrite) {
                liveStatus = bodyText.includes('"PAUSED"') ? "PAUSED" : "ENABLED";
              }
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  results: [{ resourceName: "customers/1234567890/campaigns/998877" }],
                }),
              );
            }

            if (request.url.includes("campaignBudgets:mutate")) {
              if (forceWriteStatus !== 200) {
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json(
                    { error: { code: forceWriteStatus, message: "Budget write error" } },
                    { status: forceWriteStatus },
                  ),
                );
              }
              if (!ignoreNextRollbackWrite) {
                const match = /"amountMicros":"(\d+)"/u.exec(bodyText);
                if (match?.[1] !== undefined) {
                  liveMicros = match[1];
                }
              }
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  results: [{ resourceName: "customers/1234567890/campaignBudgets/445566" }],
                }),
              );
            }

            if (request.url.includes("campaignCriteria:mutate")) {
              if (!ignoreNextRollbackWrite) {
                criterionPresent = bodyText.includes('"create"');
              }
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  results: [{ resourceName: "customers/1234567890/campaignCriteria/998877~777" }],
                }),
              );
            }

            if (bodyText.includes("FROM campaign_criterion")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  results: criterionPresent
                    ? [
                        {
                          campaignCriterion: {
                            keyword: { text: "free trial" },
                            negative: true,
                            resourceName: "customers/1234567890/campaignCriteria/998877~777",
                            status: "ENABLED",
                          },
                        },
                      ]
                    : [],
                }),
              );
            }

            if (bodyText.includes("FROM campaign_budget")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  results: [
                    {
                      campaignBudget: {
                        amountMicros: liveMicros,
                        resourceName: "customers/1234567890/campaignBudgets/445566",
                      },
                    },
                  ],
                }),
              );
            }

            seenBudgetReadTarget = bodyText;

            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                results: [
                  {
                    campaign: {
                      id: "998877",
                      name: "Core Search",
                      resourceName: "customers/1234567890/campaigns/998877",
                      status: liveStatus,
                    },
                    campaignBudget: {
                      amountMicros: liveMicros,
                      explicitlyShared: true,
                      resourceName: "customers/1234567890/campaignBudgets/445566",
                    },
                  },
                ],
              }),
            );
          }),
        );

        const adapter = makeGoogleAdsAdapter(fakeClient);
        const mccCreds = {
          accessToken: Redacted.make("tok_google"),
          currency: "USD",
          externalAccountId: "123-456-7890",
          loginCustomerId: "999-888-7777",
        };
        const directCreds = {
          accessToken: Redacted.make("tok_google"),
          currency: "USD",
          externalAccountId: "123-456-7890",
        };

        // 1. Bare numeric targetRef works for readCampaignBudget, applyAndVerify, and rollbackChange
        const liveBudget = yield* adapter.readCampaignBudget({
          credentials: mccCreds,
          targetRef: "998877",
        });
        expect(liveBudget).toEqual({
          active: true,
          budgetLevel: "shared",
          budgetRef: "customers/1234567890/campaignBudgets/445566",
          canonicalTargetRef: "customers/1234567890/campaigns/998877",
          dailyBudgetCents: 5000,
          targetName: "Core Search",
        });
        expect(seenBudgetReadTarget).toContain("customers/1234567890/campaigns/998877");

        const paused = yield* adapter.applyAndVerify({
          credentials: mccCreds,
          field: "status",
          kind: "pauseCampaign",
          proposedValue: "PAUSED",
          targetRef: "998877",
        });
        expect(paused).toEqual({
          liveVerifiedValue: "PAUSED",
          previousValueSnapshot: "ENABLED",
        });

        const rolledBack = yield* adapter.rollbackChange({
          credentials: mccCreds,
          field: "status",
          previousValueSnapshot: "ENABLED",
          targetRef: "998877",
        });
        expect(rolledBack).toEqual({ liveVerifiedValue: "ENABLED", reverted: true });

        // Every request with MCC credentials forwarded normalized login-customer-id
        expect(seenLoginHeaders.length).toBeGreaterThan(0);
        expect(seenLoginHeaders.every((header) => header === "9998887777")).toBe(true);

        // Direct credentials NEVER send login-customer-id
        seenLoginHeaders.length = 0;
        yield* adapter.readCampaignBudget({ credentials: directCreds, targetRef: "998877" });
        expect(seenLoginHeaders).toEqual([undefined]);

        // 2. Cross-account targetRef blocked with permission_denied & nothingWritten: true (0 HTTP calls)
        seenLoginHeaders.length = 0;
        const crossAccount = yield* adapter
          .applyAndVerify({
            credentials: mccCreds,
            field: "status",
            kind: "pauseCampaign",
            proposedValue: "PAUSED",
            targetRef: "customers/5555555555/campaigns/998877",
          })
          .pipe(Effect.result);
        expect(Result.isFailure(crossAccount)).toBe(true);
        if (Result.isFailure(crossAccount)) {
          expect(crossAccount.failure.kind).toBe("permission_denied");
          expect(crossAccount.failure.nothingWritten).toBe(true);
        }
        expect(seenLoginHeaders).toEqual([]);

        // 3. 4xx refusal marks nothingWritten: true; 5xx leaves nothingWritten: undefined
        forceWriteStatus = 400;
        const refused400 = yield* adapter
          .applyAndVerify({
            credentials: mccCreds,
            field: "status",
            kind: "pauseCampaign",
            proposedValue: "PAUSED",
            targetRef: "998877",
          })
          .pipe(Effect.result);
        expect(Result.isFailure(refused400)).toBe(true);
        if (Result.isFailure(refused400)) {
          expect(refused400.failure.kind).toBe("invalid_request");
          expect(refused400.failure.nothingWritten).toBe(true);
        }

        forceWriteStatus = 503;
        const ambiguous503 = yield* adapter
          .applyAndVerify({
            credentials: mccCreds,
            field: "status",
            kind: "pauseCampaign",
            proposedValue: "PAUSED",
            targetRef: "998877",
          })
          .pipe(Effect.result);
        expect(Result.isFailure(ambiguous503)).toBe(true);
        if (Result.isFailure(ambiguous503)) {
          expect(ambiguous503.failure.kind).toBe("network_error");
          expect(ambiguous503.failure.nothingWritten).toBeUndefined();
        }
        forceWriteStatus = 200;

        // 4. Post-rollback GAQL mismatch fails with Post-rollback live verification mismatch
        ignoreNextRollbackWrite = true;
        liveStatus = "PAUSED";
        const statusMismatch = yield* adapter
          .rollbackChange({
            credentials: mccCreds,
            field: "status",
            previousValueSnapshot: "ENABLED",
            targetRef: "998877",
          })
          .pipe(Effect.result);
        expect(Result.isFailure(statusMismatch)).toBe(true);
        if (Result.isFailure(statusMismatch)) {
          expect(statusMismatch.failure.reason).toContain(
            "Post-rollback live verification mismatch",
          );
        }

        liveMicros = "75000000";
        const budgetMismatch = yield* adapter
          .rollbackChange({
            credentials: mccCreds,
            field: "dailyBudgetUsd",
            previousValueSnapshot: "customers/1234567890/campaignBudgets/445566|50000000",
            targetRef: "998877",
          })
          .pipe(Effect.result);
        expect(Result.isFailure(budgetMismatch)).toBe(true);
        if (Result.isFailure(budgetMismatch)) {
          expect(budgetMismatch.failure.reason).toContain(
            "Post-rollback live verification mismatch",
          );
        }

        criterionPresent = true;
        const criterionMismatch = yield* adapter
          .rollbackChange({
            credentials: mccCreds,
            field: "negativeKeyword",
            previousValueSnapshot:
              "removeCriterion:customers/1234567890/campaignCriteria/998877~777",
            targetRef: "998877",
          })
          .pipe(Effect.result);
        expect(Result.isFailure(criterionMismatch)).toBe(true);
        if (Result.isFailure(criterionMismatch)) {
          expect(criterionMismatch.failure.reason).toContain(
            "Post-rollback live verification mismatch",
          );
        }
      }),
  );

  it.live(
    "defaults Google conversionAction to 'all' (no extra GAQL query), honors persisted defaultAttributionWindow + attributionWindowSource, matches custom conversion actions case-insensitively, and populates campaign metadata",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_google_metrics_truth");
          const adAccountId = AdAccountId.make("ad_google_truth_1");
          const queries: string[] = [];
          const seenLoginHeaders: (string | undefined)[] = [];

          const onOutbound = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
            const bodyText = decodeRequestBody(request);
            queries.push(bodyText);
            seenLoginHeaders.push(request.headers["login-customer-id"]);

            if (bodyText.includes("FROM campaign WHERE campaign.status = 'ENABLED'")) {
              return jsonReply({
                results: [
                  {
                    campaign: { resourceName: "customers/4445556666/campaigns/701" },
                    campaignBudget: {
                      amountMicros: "85000000",
                      resourceName: "customers/4445556666/campaignBudgets/901",
                    },
                  },
                ],
              });
            }

            if (bodyText.includes("segments.conversion_action_name")) {
              return jsonReply({
                results: [
                  {
                    campaign: { id: "701" },
                    metrics: { conversions: 6, conversionsValue: 480 },
                    segments: { conversionActionName: "Website Sale", date: "2026-12-29" },
                  },
                  {
                    campaign: { id: "701" },
                    metrics: { conversions: 15, conversionsValue: 1200 },
                    segments: { conversionActionName: "Newsletter Signup", date: "2026-12-29" },
                  },
                ],
              });
            }

            return jsonReply({
              results: [
                {
                  campaign: {
                    id: "701",
                    name: "Launch Search",
                    status: "ENABLED",
                  },
                  campaignBudget: {
                    amountMicros: "85000000",
                    explicitlyShared: false,
                  },
                  metrics: {
                    allConversions: 11.5,
                    allConversionsValue: 920,
                    clicks: "140",
                    conversions: 8,
                    conversionsValue: 640,
                    costMicros: "42000000",
                    impressions: "5200",
                  },
                  segments: { date: "2026-12-29" },
                },
                {
                  campaign: {
                    id: "702",
                    name: "Paused Retargeting",
                    status: "PAUSED",
                  },
                  campaignBudget: {
                    amountMicros: "30000000",
                    explicitlyShared: true,
                  },
                  metrics: {
                    allConversions: 2,
                    allConversionsValue: 100,
                    clicks: "20",
                    conversions: 1,
                    conversionsValue: 50,
                    costMicros: "10000000",
                    impressions: "900",
                  },
                  segments: { date: "2026-12-29" },
                },
              ],
            });
          };

          const { runtime, sharedLayer } = yield* makeConnectionHarness({ onOutbound });
          const platformLayer = PlatformStoreMemory;
          const fullLayer = Layer.mergeAll(
            sharedLayer,
            platformLayer,
            AdAdapterRegistryLive.pipe(Layer.provide(sharedLayer)),
            SocialAdapterRegistryLive.pipe(Layer.provide(sharedLayer)),
          );

          yield* Effect.gen(function* () {
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const auth = yield* AuthService;
            const platformStore = yield* PlatformStore;
            const { ownerHeaders } = yield* seedConnectionWorkspace({
              prefix: "gtruth",
              workspaceId,
            });
            const sysHeaders = yield* auth.internalSystemHeaders("gtruth-test");
            const ownerRpcHeaders = Headers.fromInput(ownerHeaders);

            yield* vault.connectAdCredential({
              accountRefId: adAccountId,
              credentials: {
                accessToken: Redacted.make("tok_google_truth"),
                currency: "USD",
                externalAccountId: "444-555-6666",
                loginCustomerId: "777-888-9999",
              },
              expiresAtMs: null,
              network: "google",
              providerUserId: null,
              refreshToken: null,
              workspaceId,
            });
            yield* peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId,
                currency: "USD",
                defaultAttributionWindow: "data_driven",
                displayName: "Truthful Google Ads",
                externalAccountId: "4445556666",
                loginCustomerId: "7778889999",
                network: "google",
                vaultRef: `vault:${workspaceId}:${adAccountId}`,
                workspaceId,
              }),
              { headers: ownerRpcHeaders },
            );
            yield* runtime.control.drain;

            const summary = yield* syncWorkspaceMetricsOnce({
              parts: ["ads"],
              workspaceId,
            });
            expect(summary.adAccountsSpendSynced).toBe(1);
            expect(summary.paidCampaignRowsSynced).toBe(2);
            yield* runtime.control.drain;

            // Default "all" ran ZERO conversion_action_name secondary queries!
            expect(queries.some((query) => query.includes("conversion_action_name"))).toBe(false);
            expect(seenLoginHeaders.every((header) => header === "7778889999")).toBe(true);

            const analyticsView = yield* peal.WorkspaceAnalytics.get(workspaceId, {
              headers: sysHeaders,
            });
            const activeRow = analyticsView?.paidCampaigns[`${adAccountId}:701`];
            expect(activeRow).toMatchObject({
              allConversions: 11.5,
              attributionWindow: "data_driven",
              attributionWindowSource: "network_default",
              budgetLevel: "campaign",
              campaignName: "Launch Search",
              campaignStatus: "active",
              conversionAction: "all",
              conversionValueCents: 64_000,
              conversions: 8,
              dailyBudgetCents: 8500,
              spendCents: 4200,
            });

            const pausedRow = analyticsView?.paidCampaigns[`${adAccountId}:702`];
            expect(pausedRow).toMatchObject({
              budgetLevel: "shared",
              campaignName: "Paused Retargeting",
              campaignStatus: "paused",
              dailyBudgetCents: 3000,
            });

            // Daily snapshots also record attributionWindowSource: "network_default" and metadata
            const dailyPage = yield* platformStore.listAnalyticsSnapshots({
              adAccountId,
              limit: 10,
              scope: "paid_ad",
              workspaceId,
            });
            expect(dailyPage.items.length).toBeGreaterThan(0);
            const parsedDaily = Schema.decodeSync(PaidAdDailyMetricJson)(
              dailyPage.items[0]?.payloadJson ?? "",
            );
            expect(parsedDaily).toMatchObject({
              attributionWindow: "data_driven",
              attributionWindowSource: "network_default",
              conversionAction: "all",
            });

            // Custom conversionAction matches mixed-case "Website Sale" case-insensitively
            queries.length = 0;
            const googleAdapter = (yield* AdAdapterRegistry).get("google");
            const customRows = yield* googleAdapter.fetchCampaignSnapshots({
              attributionWindow: "data_driven",
              conversionAction: "website sale",
              credentials: {
                accessToken: Redacted.make("tok_google_truth"),
                currency: "USD",
                externalAccountId: "444-555-6666",
                loginCustomerId: "777-888-9999",
              },
            });
            expect(queries.some((query) => query.includes("segments.conversion_action_name"))).toBe(
              true,
            );
            expect(
              queries.some((query) => query.includes("segments.conversion_action_name =")),
            ).toBe(false);
            expect(customRows[0]).toMatchObject({
              allConversions: 11.5,
              attributionWindowSource: "network_default",
              conversionAction: "website sale",
              conversionValueUsdCents: 48_000,
              conversions: 6,
            });
          }).pipe(Effect.provide(fullLayer));
        }),
      ),
  );

  it.live(
    "aligns bare-ID Google ProposeAdChange commitment with canonical fetchRunningBudgets (no double-counting) and canonicalizes bare IDs in REST POST /v1/ads/change-sheets",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_google_commitment_align");
          const adAccountId = AdAccountId.make("ad_google_align_1");

          const onOutbound = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
            const bodyText = decodeRequestBody(request);
            if (request.url.includes("campaignBudgets:mutate")) {
              return jsonReply({
                results: [{ resourceName: "customers/1234567890/campaignBudgets/445566" }],
              });
            }
            if (bodyText.includes("WHERE campaign.resource_name =")) {
              return jsonReply({
                results: [
                  {
                    campaign: {
                      id: "998877",
                      name: "Brand Exact",
                      resourceName: "customers/1234567890/campaigns/998877",
                      status: "ENABLED",
                    },
                    campaignBudget: {
                      amountMicros: "50000000",
                      explicitlyShared: false,
                      resourceName: "customers/1234567890/campaignBudgets/445566",
                    },
                  },
                ],
              });
            }

            return jsonReply({ results: [] });
          };

          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({ onOutbound });

          yield* Effect.gen(function* () {
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const auth = yield* AuthService;
            const adAccounts = yield* AdAccount;
            const { ownerHeaders } = yield* seedConnectionWorkspace({
              prefix: "galign",
              workspaceId,
            });
            const sysHeaders = yield* auth.internalSystemHeaders("galign-test");
            const ownerRpcHeaders = Headers.fromInput(ownerHeaders);

            yield* vault.connectAdCredential({
              accountRefId: adAccountId,
              credentials: {
                accessToken: Redacted.make("tok_google_align"),
                currency: "USD",
                externalAccountId: "1234567890",
              },
              expiresAtMs: null,
              network: "google",
              providerUserId: null,
              refreshToken: null,
              workspaceId,
            });
            yield* peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId,
                currency: "USD",
                defaultAttributionWindow: "data_driven",
                displayName: "Aligned Google",
                externalAccountId: "1234567890",
                network: "google",
                vaultRef: `vault:${workspaceId}:${adAccountId}`,
                workspaceId,
              }),
              { headers: ownerRpcHeaders },
            );
            yield* peal.ConfigureAdAccountWrites(
              new ConfigureAdAccountWrites({
                adAccountId,
                dailyBudgetCapCents: 6000,
                enableWrites: true,
                monthlySpendCeilingCents: 200_000,
                workspaceId,
              }),
              { headers: ownerRpcHeaders },
            );
            // Running budgets sync uses canonical resource name from fetchRunningBudgets
            yield* peal.SyncAdAccountMonthSpend(
              new SyncAdAccountMonthSpend({
                adAccountId,
                currency: "USD",
                currentMonthSpendCents: 0,
                running: {
                  budgets: [
                    {
                      dailyBudgetCents: 5000,
                      targetRef: "customers/1234567890/campaigns/998877",
                    },
                  ],
                  readAtMs: 1_000,
                },
                workspaceId,
              }),
              { headers: sysHeaders },
            );
            yield* runtime.control.drain;

            // Direct domain proposal with bare numeric "998877"
            const proposalId = AdChangeProposalId.make("prop_google_bare_1");
            yield* peal.ProposeAdChange(
              new ProposeAdChange({
                adAccountId,
                campaignId: null,
                currentValue: "$50/day",
                estimatedDailySpendDeltaCents: 1000,
                field: "dailyBudgetUsd",
                kind: "updateBudget",
                linkedPostId: null,
                network: "google",
                proposalId,
                proposedDailyBudgetCents: 6000,
                proposedValue: "$60/day",
                rationale: "Raise brand exact budget",
                targetRef: "998877",
                workspaceId,
              }),
              { headers: ownerRpcHeaders },
            );
            yield* runtime.control.drain;

            // Approval fits under $2000/month ceiling (6000 * 31 = 186,000 <= 200,000) ONLY if
            // bare "998877" replaces canonical "customers/1234567890/campaigns/998877" instead of
            // double-counting (5000 + 6000 = 11000 * 31 = 341,000 > 200,000)!
            yield* peal.ApproveAdChange(
              new ApproveAdChange({
                adAccountId,
                expectedDailyBudgetCents: 6000,
                proposalId,
                workspaceId,
              }),
              { headers: ownerRpcHeaders },
            );

            const accountState = yield* adAccounts.get(AdAccount.ref(adAccountId));
            expect(accountState._tag).toBe("Connected");
            if (accountState._tag === "Connected") {
              expect(accountState.committedDailyBudgetCents).toBe(6000);
              expect(accountState.committedTargetBudgets[0]?.targetRef).toBe(
                "customers/1234567890/campaigns/998877",
              );
            }

            // REST POST /v1/ads/change-sheets canonicalizes bare IDs and rejects cross-account IDs with 400
            const restOk = yield* req("/v1/ads/change-sheets", {
              body: JSON.stringify({
                adAccountId,
                currency: "USD",
                currentValue: "Active",
                field: "status",
                kind: "pauseCampaign",
                network: "google",
                proposedValue: "PAUSED",
                rationale: "Pause campaign from REST",
                targetRef: "998877",
              }),
              headers: {
                ...ownerHeaders,
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(restOk.status).toBe(200);
            const restOkBody = yield* decodeJson(RestChangeSheetResponseSchema)(restOk);
            expect(restOkBody.data.targetRef).toBe("customers/1234567890/campaigns/998877");

            const restCross = yield* req("/v1/ads/change-sheets", {
              body: JSON.stringify({
                adAccountId,
                currency: "USD",
                currentValue: "Active",
                field: "status",
                kind: "pauseCampaign",
                network: "google",
                proposedValue: "PAUSED",
                rationale: "Cross account attempt",
                targetRef: "customers/9999999999/campaigns/998877",
              }),
              headers: {
                ...ownerHeaders,
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(restCross.status).toBe(400);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.effect(
    "reports profile_lookup_failed on MCC HTTP failures instead of no_accessible_ad_account or offering an MCC as direct, keeps TikTok default purchase value and X null conversionValue, and retries already-removed keyword rollbacks idempotently",
    () =>
      Effect.gen(function* () {
        // B3: 503 on manager details must fail with profile_lookup_failed (not offer MCC as direct)
        const failingDetailsHttp = yield* Effect.provide(
          PublicHttp,
          PublicHttpFake((request) => {
            if (request.url.includes("listAccessibleCustomers")) {
              return jsonReply({ resourceNames: ["customers/1110000000"] });
            }

            return { body: JSON.stringify({ error: "unavailable" }), status: 503 };
          }),
        );
        const failedDetails = yield* resolveAdAccountProfiles(
          failingDetailsHttp,
          "google",
          "tok",
          Option.none(),
        ).pipe(Effect.result);
        expect(Result.isFailure(failedDetails)).toBe(true);
        if (Result.isFailure(failedDetails)) {
          expect(failedDetails.failure.code).toBe("profile_lookup_failed");
        }

        // B3: 500 on customer_client must fail with profile_lookup_failed (not no_accessible_ad_account)
        const failingClientsHttp = yield* Effect.provide(
          PublicHttp,
          PublicHttpFake((request) => {
            if (request.url.includes("listAccessibleCustomers")) {
              return jsonReply({ resourceNames: ["customers/2220000000"] });
            }
            const body = decodeRequestBody(request);
            if (body.includes("FROM customer LIMIT 1")) {
              return jsonReply({
                results: [
                  {
                    customer: {
                      descriptiveName: "Agency MCC",
                      id: "2220000000",
                      manager: true,
                      status: "ENABLED",
                    },
                  },
                ],
              });
            }

            return { body: JSON.stringify({ error: "internal" }), status: 500 };
          }),
        );
        const failedClients = yield* resolveAdAccountProfiles(
          failingClientsHttp,
          "google",
          "tok",
          Option.none(),
        ).pipe(Effect.result);
        expect(Result.isFailure(failedClients)).toBe(true);
        if (Result.isFailure(failedClients)) {
          expect(failedClients.failure.code).toBe("profile_lookup_failed");
        }

        // B1: TikTok default conversionAction remains "purchase" so purchase value is never dropped
        expect(DEFAULT_AD_CONVERSION_ACTION.tiktok).toBe("purchase");
        expect(DEFAULT_AD_CONVERSION_ACTION.google).toBe("all");
        const tiktokClient = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                code: 0,
                data: {
                  list: [
                    {
                      dimensions: { campaign_id: "tt_1" },
                      metrics: {
                        campaign_name: "TikTok Sales",
                        clicks: "10",
                        complete_payment: "3",
                        conversion: "7",
                        impressions: "100",
                        spend: "100.00",
                        total_complete_payment_rate: "450.00",
                      },
                    },
                  ],
                  page_info: { page: 1, total_page: 1 },
                },
                message: "OK",
              }),
            ),
          ),
        );
        const tiktokRows = yield* makeTikTokAdsAdapter(tiktokClient).fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: DEFAULT_AD_CONVERSION_ACTION.tiktok,
          credentials: {
            accessToken: Redacted.make("tt_tok"),
            currency: "USD",
            externalAccountId: "7001",
          },
        });
        expect(tiktokRows[0]?.conversions).toBe(3);
        expect(tiktokRows[0]?.conversionValueUsdCents).toBe(45_000);

        // B2: X Ads returns null conversionValueUsdCents rather than a false 0
        const xClient = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                data: [{ entity_status: "ACTIVE", id: "xc_1", name: "X Brand" }],
              }),
            ),
          ),
        );
        const xRows = yield* makeXAdsAdapter(xClient, {
          consumerKey: "ck_1",
          consumerSecret: "cs_1",
          enabled: true,
        }).fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: DEFAULT_AD_CONVERSION_ACTION.x,
          credentials: {
            accessToken: Redacted.make("t:s"),
            currency: "USD",
            externalAccountId: "18ce54d4x5t",
          },
        });
        expect(xRows[0]?.conversionValueUsdCents).toBeNull();

        // Note 1: Retrying a negative-keyword rollback when criterion is already absent succeeds without mutating
        let sawMutate = false;
        const alreadyGoneClient = HttpClient.make((request) => {
          if (request.url.includes("campaignCriteria:mutate")) {
            sawMutate = true;
          }

          return Effect.succeed(
            HttpClientResponse.fromWeb(request, Response.json({ results: [] })),
          );
        });
        const idempotentRollback = yield* makeGoogleAdsAdapter(alreadyGoneClient).rollbackChange({
          credentials: {
            accessToken: Redacted.make("g_tok"),
            currency: "USD",
            externalAccountId: "1234567890",
          },
          field: "negativeKeyword",
          previousValueSnapshot: "removeCriterion:customers/1234567890/campaignCriteria/998877~777",
          targetRef: "998877",
        });
        expect(idempotentRollback).toEqual({ liveVerifiedValue: "REMOVED", reverted: true });
        expect(sawMutate).toBe(false);
      }),
  );
});
