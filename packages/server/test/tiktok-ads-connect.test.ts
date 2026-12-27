import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, CreateWorkspace, DisconnectAdAccount, PealApi } from "@peal/domain";
import { AdAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import type * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  AdAdapterRegistryLive,
  AdExecutorLive,
  SocialAdapterRegistryLive,
} from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const utf8Decoder = new TextDecoder();

const decodeRequestBody = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";

const StartRespSchema = Schema.Struct({
  authorizationUrl: Schema.String,
  state: Schema.String,
});

const ProvidersRespSchema = Schema.Struct({
  ads: Schema.Struct({
    google: Schema.Struct({
      configured: Schema.Boolean,
      developerTokenConfigured: Schema.Boolean,
    }),
    meta: Schema.Struct({
      configured: Schema.Boolean,
      developerTokenConfigured: Schema.Boolean,
    }),
    tiktok: Schema.Struct({
      configured: Schema.Boolean,
      developerTokenConfigured: Schema.Boolean,
    }),
  }),
});

const ApiErrorRespSchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    message: Schema.String,
  }),
});

const TikTokTokenBodySchema = Schema.fromJsonString(
  Schema.Struct({
    app_id: Schema.String,
    auth_code: Schema.String,
    secret: Schema.String,
  }),
);

const TikTokRevokeBodySchema = Schema.fromJsonString(
  Schema.Struct({
    access_token: Schema.String,
    app_id: Schema.String,
    secret: Schema.String,
  }),
);

const StringArrayJson = Schema.fromJsonString(Schema.Array(Schema.String));

const readJsonAs = <S extends Schema.Decoder<unknown, never>>(
  response: Response,
  schema: S,
): Effect.Effect<S["Type"]> =>
  Effect.promise(() => response.json()).pipe(
    Effect.map((raw) => Schema.decodeUnknownSync(schema)(raw)),
  );

const extractStateCookie = (response: Response): string => {
  const raw = response.headers.get("set-cookie") ?? "";
  const pair = raw.split(";")[0]?.trim() ?? "";

  return pair;
};

interface FakeAdvertiserSpec {
  readonly currency?: string;
  readonly errorCode?: number;
  readonly name?: string;
}

interface FakeTokenGrant {
  readonly accessToken: string;
  readonly advertiserIds: readonly string[];
  readonly errorCode?: number;
  readonly killPreviousTokens?: boolean;
}

interface FakeTikTokState {
  readonly advertiserInfoCalls: Array<{
    readonly accessToken: string | null;
    readonly advertiserIds: readonly string[];
  }>;
  readonly exchangeCalls: Array<{
    readonly appId: string;
    readonly authCode: string;
    readonly secret: string;
  }>;
  readonly liveTokens: Set<string>;
  readonly revokeCalls: Array<{
    readonly accessTokenBody: string;
    readonly accessTokenHeader: string | null;
    readonly appId: string;
    readonly secret: string;
  }>;
}

const makeFakeTikTok = (options: {
  readonly advertisers: Readonly<Record<string, FakeAdvertiserSpec>>;
  readonly grants: readonly FakeTokenGrant[];
  readonly onRevoke?: (
    token: string,
  ) => FakeHttpReply | Effect.Effect<FakeHttpReply, HttpClientError.HttpClientError>;
}) => {
  const state: FakeTikTokState = {
    advertiserInfoCalls: [],
    exchangeCalls: [],
    liveTokens: new Set<string>(),
    revokeCalls: [],
  };
  let grantIndex = 0;

  const onOutbound = (
    request: HttpClientRequest.HttpClientRequest,
  ): FakeHttpReply | Effect.Effect<FakeHttpReply, HttpClientError.HttpClientError> => {
    const parsed = new URL(request.url);
    if (parsed.hostname !== "business-api.tiktok.com") {
      return { body: "{}", status: 404 };
    }

    if (parsed.pathname === "/open_api/v1.3/oauth2/access_token/") {
      const payload = Schema.decodeSync(TikTokTokenBodySchema)(decodeRequestBody(request));
      state.exchangeCalls.push({
        appId: payload.app_id,
        authCode: payload.auth_code,
        secret: payload.secret,
      });
      const grant = options.grants[grantIndex];
      grantIndex += 1;
      if (grant === undefined) {
        return {
          body: JSON.stringify({ code: 40_110, message: "No grant configured" }),
          status: 200,
        };
      }
      if (grant.errorCode !== undefined) {
        return {
          body: JSON.stringify({
            code: grant.errorCode,
            message: "Invalid authorization code",
          }),
          status: 200,
        };
      }
      if (grant.killPreviousTokens === true) {
        state.liveTokens.clear();
      }
      state.liveTokens.add(grant.accessToken);

      return {
        body: JSON.stringify({
          code: 0,
          data: {
            access_token: grant.accessToken,
            advertiser_ids: grant.advertiserIds,
          },
          message: "OK",
        }),
        status: 200,
      };
    }

    if (parsed.pathname === "/open_api/v1.3/advertiser/info/") {
      const tokenHeader = request.headers["access-token"] ?? null;
      const rawIds = parsed.searchParams.get("advertiser_ids") ?? "[]";
      const ids = Schema.decodeSync(StringArrayJson)(rawIds);
      state.advertiserInfoCalls.push({ accessToken: tokenHeader, advertiserIds: ids });

      if (tokenHeader === null || !state.liveTokens.has(tokenHeader)) {
        return {
          body: JSON.stringify({ code: 40_105, message: "Access token is invalid" }),
          status: 200,
        };
      }

      const list: Array<{
        readonly advertiser_id: string;
        readonly currency?: string;
        readonly name?: string;
      }> = [];
      for (const id of ids) {
        const spec = options.advertisers[id];
        if (spec === undefined) {
          continue;
        }
        if (spec.errorCode !== undefined) {
          return {
            body: JSON.stringify({ code: spec.errorCode, message: "Advertiser refused" }),
            status: 200,
          };
        }
        list.push({
          advertiser_id: id,
          ...(spec.currency !== undefined ? { currency: spec.currency } : {}),
          ...(spec.name !== undefined ? { name: spec.name } : {}),
        });
      }

      return {
        body: JSON.stringify({
          code: 0,
          data: { list },
          message: "OK",
        }),
        status: 200,
      };
    }

    if (parsed.pathname === "/open_api/v1.3/oauth2/revoke_token/") {
      const payload = Schema.decodeSync(TikTokRevokeBodySchema)(decodeRequestBody(request));
      const tokenHeader = request.headers["access-token"] ?? null;
      state.revokeCalls.push({
        accessTokenBody: payload.access_token,
        accessTokenHeader: tokenHeader,
        appId: payload.app_id,
        secret: payload.secret,
      });
      if (options.onRevoke !== undefined) {
        return options.onRevoke(payload.access_token);
      }
      if (!state.liveTokens.has(payload.access_token)) {
        return {
          body: JSON.stringify({ code: 40_105, message: "Token already invalid" }),
          status: 200,
        };
      }
      state.liveTokens.delete(payload.access_token);

      return {
        body: JSON.stringify({ code: 0, message: "OK" }),
        status: 200,
      };
    }

    return { body: "{}", status: 404 };
  };

  return { onOutbound, state };
};

const TIKTOK_ADS_CONFIG: Partial<ServerConfigValues> = {
  tiktokAdsAppId: Option.some("tt_ads_app_1"),
  tiktokAdsAppSecret: Option.some(Redacted.make("tt_ads_secret_1")),
};

const makeHarness = (input: {
  readonly config?: Partial<ServerConfigValues>;
  readonly onOutbound?: Parameters<typeof PublicHttpFake>[0];
  readonly wrapOpStore?: (base: OperationalStoreShape) => OperationalStoreShape;
}) =>
  Effect.gen(function* () {
    const fakeHttp = PublicHttpFake(input.onOutbound ?? (() => ({ body: "{}", status: 200 })));
    const config = ServerConfigTest({
      apiUrl: "https://api.peal.social",
      appUrl: "https://app.peal.social",
      ...input.config,
    });

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const storeLayer =
      input.wrapOpStore !== undefined
        ? Layer.effect(OperationalStore, Effect.map(OperationalStore, input.wrapOpStore)).pipe(
            Layer.provide(OperationalStoreMemory),
          )
        : OperationalStoreMemory;
    const baseInfra = Layer.mergeAll(
      config,
      fakeHttp,
      storeLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
      AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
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
      AdExecutorLive,
    ).pipe(Layer.provide(fullInfra));
    const appLayer = Layer.mergeAll(
      fullInfra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const sharedCtx = yield* Layer.build(appLayer);
    const sharedLayer = Layer.succeedContext(sharedCtx);
    const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const request = (path: string, init?: RequestInit) =>
      Effect.promise(() => handler(new Request(`https://api.peal.social${path}`, init)));

    return { req: request, runtime, sharedLayer };
  });

const seedOwnerWorkspace = (wsId: WorkspaceId, ownerId: UserId, tokenPrefix: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const store = yield* OperationalStore;
    const peal = yield* PealApi.Client;

    yield* store.upsertMembership({
      email: `${tokenPrefix}@peal.example`,
      mfaEnabled: true,
      name: "TikTok Ads Owner",
      role: "owner",
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: `${tokenPrefix}_person`,
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: `${tokenPrefix}_owner`,
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Northstar Ads WS",
        ownerId,
        slug: `ws-${tokenPrefix}`,
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      { headers: Headers.fromInput({ authorization: `Bearer ${tokenPrefix}_person` }) },
    );
  });

const startTikTokAdAuth = (
  request: (path: string, init?: RequestInit) => Effect.Effect<Response>,
  wsId: WorkspaceId,
  bearerToken: string,
) =>
  Effect.gen(function* () {
    const response = yield* request(`/api/oauth/${wsId}/ads/tiktok/start`, {
      body: JSON.stringify({ returnTo: `https://app.peal.social/ws-${wsId}/ads` }),
      headers: {
        authorization: `Bearer ${bearerToken}`,
        "content-type": "application/json",
      },
      method: "POST",
    });
    expect(response.status).toBe(200);
    const body = yield* readJsonAs(response, StartRespSchema);
    const cookie = extractStateCookie(response);

    return { authorizationUrl: body.authorizationUrl, cookie, state: body.state };
  });

describe("TikTok Ads OAuth connect, sibling repair, and disconnect revocation", () => {
  it.live("builds the TikTok portal start URL with exact app_id, redirect_uri, and state", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_tt_start");
        const ownerId = UserId.make("usr_tt_start");
        const { req, runtime, sharedLayer } = yield* makeHarness({
          config: TIKTOK_ADS_CONFIG,
        });

        yield* Effect.gen(function* () {
          yield* seedOwnerWorkspace(wsId, ownerId, "ttstart");
          yield* runtime.control.drain;

          const providersRes = yield* req("/api/oauth/providers");
          expect(providersRes.status).toBe(200);
          const providers = yield* readJsonAs(providersRes, ProvidersRespSchema);
          expect(providers.ads.tiktok.configured).toBe(true);

          const started = yield* startTikTokAdAuth(req, wsId, "ttstart_owner");
          const parsed = new URL(started.authorizationUrl);

          expect(parsed.hostname).toBe("business-api.tiktok.com");
          expect(parsed.pathname).toBe("/portal/auth");
          expect([...parsed.searchParams.keys()].toSorted()).toEqual([
            "app_id",
            "redirect_uri",
            "state",
          ]);
          expect(parsed.searchParams.get("app_id")).toBe("tt_ads_app_1");
          expect(parsed.searchParams.get("redirect_uri")).toBe(
            "https://api.peal.social/api/oauth/ads/tiktok/callback",
          );
          expect(parsed.searchParams.get("state")).toBe(started.state);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live(
    "uses auth_code rather than code on callback and falls back past a 40300 advertiser",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_tt_cb");
          const ownerId = UserId.make("usr_tt_cb");
          const fake = makeFakeTikTok({
            advertisers: {
              adv_closed: { errorCode: 40_300 },
              adv_open: { currency: "EUR", name: "Northstar EU Ads" },
            },
            grants: [
              {
                accessToken: "tt_tok_synthetic_001",
                advertiserIds: ["adv_closed", "adv_open"],
              },
            ],
          });

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: TIKTOK_ADS_CONFIG,
            onOutbound: fake.onOutbound,
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "ttcb");
            yield* runtime.control.drain;

            const started = yield* startTikTokAdAuth(req, wsId, "ttcb_owner");
            const cbRes = yield* req(
              `/api/oauth/ads/tiktok/callback?code=ignored_code_val&auth_code=real_auth_code_1&state=${encodeURIComponent(started.state)}`,
              {
                headers: { cookie: started.cookie },
              },
            );
            expect(cbRes.status).toBe(302);
            const location = new URL(cbRes.headers.get("location") ?? "");
            expect(location.searchParams.get("connected")).toBe("tiktok");
            const accountId = location.searchParams.get("accountId") ?? "";
            expect(accountId.startsWith("ad_tiktok_")).toBe(true);

            expect(fake.state.exchangeCalls).toEqual([
              {
                appId: "tt_ads_app_1",
                authCode: "real_auth_code_1",
                secret: "tt_ads_secret_1",
              },
            ]);

            const vault = yield* TokenVault;
            const stored = yield* vault.getAdCredential(accountId, { workspaceId: wsId });
            expect(stored.network).toBe("tiktok");
            expect(stored.credentials.externalAccountId).toBe("adv_open");
            expect(stored.credentials.currency).toBe("EUR");
            expect(Redacted.value(stored.credentials.accessToken)).toBe("tt_tok_synthetic_001");
            expect(stored.expiresAtMs).toBeNull();
            expect(stored.refreshToken).toBeNull();

            const peal = yield* PealApi.Client;
            yield* runtime.control.drain;
            const ads = yield* peal.WorkspaceAds.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer ttcb_owner" }),
            });
            expect(ads).not.toBeNull();
            if (ads === null) {
              return;
            }
            expect(Object.keys(ads.accounts)).toEqual([accountId]);
            expect(ads.accounts[accountId]?.displayName).toBe("Northstar EU Ads");
            expect(ads.accounts[accountId]?.currency).toBe("EUR");
            expect(ads.accounts[accountId]?.network).toBe("tiktok");
            expect(ads.accounts[accountId]?.status).toBe("connectedReadOnly");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "repairs sibling token when a second authorization kills the old token, then revokes only when the last account disconnects",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_tt_repair");
          const ownerId = UserId.make("usr_tt_repair");
          const fake = makeFakeTikTok({
            advertisers: {
              adv_one: { currency: "USD", name: "Northstar US" },
              adv_two: { currency: "GBP", name: "Northstar UK" },
            },
            grants: [
              {
                accessToken: "tt_tok_synthetic_old",
                advertiserIds: ["adv_one", "adv_two"],
              },
              {
                accessToken: "tt_tok_synthetic_new",
                advertiserIds: ["adv_one", "adv_two"],
                killPreviousTokens: true,
              },
            ],
          });

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: TIKTOK_ADS_CONFIG,
            onOutbound: fake.onOutbound,
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "ttrep");
            yield* runtime.control.drain;

            const start1 = yield* startTikTokAdAuth(req, wsId, "ttrep_owner");
            const cb1 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=code_1&state=${encodeURIComponent(start1.state)}`,
              { headers: { cookie: start1.cookie } },
            );
            expect(cb1.status).toBe(302);
            const acc1Id = new URL(cb1.headers.get("location") ?? "").searchParams.get("accountId");
            expect(acc1Id).not.toBeNull();

            const start2 = yield* startTikTokAdAuth(req, wsId, "ttrep_owner");
            const cb2 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=code_2&state=${encodeURIComponent(start2.state)}`,
              { headers: { cookie: start2.cookie } },
            );
            expect(cb2.status).toBe(302);
            const acc2Id = new URL(cb2.headers.get("location") ?? "").searchParams.get("accountId");
            expect(acc2Id).not.toBeNull();
            expect(acc2Id).not.toBe(acc1Id);

            const vault = yield* TokenVault;
            const stored1 = yield* vault.getAdCredential(acc1Id ?? "", { workspaceId: wsId });
            const stored2 = yield* vault.getAdCredential(acc2Id ?? "", { workspaceId: wsId });
            expect(stored1.credentials.externalAccountId).toBe("adv_one");
            expect(stored2.credentials.externalAccountId).toBe("adv_two");
            // Sibling account was repaired to the new token because the old token was killed.
            expect(Redacted.value(stored1.credentials.accessToken)).toBe("tt_tok_synthetic_new");
            expect(Redacted.value(stored2.credentials.accessToken)).toBe("tt_tok_synthetic_new");

            const peal = yield* PealApi.Client;
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer ttrep_owner" });

            // Disconnect first account -> second still shares the token -> zero revoke calls.
            yield* peal.DisconnectAdAccount(
              new DisconnectAdAccount({
                adAccountId: AdAccountId.make(acc1Id ?? ""),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            expect(fake.state.revokeCalls).toHaveLength(0);

            // Disconnect last account -> token unused everywhere -> exactly one revoke call.
            yield* peal.DisconnectAdAccount(
              new DisconnectAdAccount({
                adAccountId: AdAccountId.make(acc2Id ?? ""),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            expect(fake.state.revokeCalls).toEqual([
              {
                accessTokenBody: "tt_tok_synthetic_new",
                accessTokenHeader: "tt_tok_synthetic_new",
                appId: "tt_ads_app_1",
                secret: "tt_ads_secret_1",
              },
            ]);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "leaves sibling token untouched when a second authorization keeps the old token valid",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_tt_keep");
          const ownerId = UserId.make("usr_tt_keep");
          const fake = makeFakeTikTok({
            advertisers: {
              adv_one: { currency: "USD", name: "Northstar Alpha" },
              adv_two: { currency: "USD", name: "Northstar Beta" },
            },
            grants: [
              {
                accessToken: "tt_tok_synthetic_first",
                advertiserIds: ["adv_one", "adv_two"],
              },
              {
                accessToken: "tt_tok_synthetic_second",
                advertiserIds: ["adv_one", "adv_two"],
                killPreviousTokens: false,
              },
            ],
          });

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: TIKTOK_ADS_CONFIG,
            onOutbound: fake.onOutbound,
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "ttkeep");
            yield* runtime.control.drain;

            const start1 = yield* startTikTokAdAuth(req, wsId, "ttkeep_owner");
            const cb1 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=code_a&state=${encodeURIComponent(start1.state)}`,
              { headers: { cookie: start1.cookie } },
            );
            const acc1Id = new URL(cb1.headers.get("location") ?? "").searchParams.get("accountId");

            const start2 = yield* startTikTokAdAuth(req, wsId, "ttkeep_owner");
            const cb2 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=code_b&state=${encodeURIComponent(start2.state)}`,
              { headers: { cookie: start2.cookie } },
            );
            const acc2Id = new URL(cb2.headers.get("location") ?? "").searchParams.get("accountId");

            const vault = yield* TokenVault;
            const stored1 = yield* vault.getAdCredential(acc1Id ?? "", { workspaceId: wsId });
            const stored2 = yield* vault.getAdCredential(acc2Id ?? "", { workspaceId: wsId });
            expect(Redacted.value(stored1.credentials.accessToken)).toBe("tt_tok_synthetic_first");
            expect(Redacted.value(stored2.credentials.accessToken)).toBe("tt_tok_synthetic_second");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live("does not revoke a token still held by another workspace", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const wsA = WorkspaceId.make("ws_tt_cross_a");
        const wsB = WorkspaceId.make("ws_tt_cross_b");
        const ownerA = UserId.make("usr_tt_cross_a");
        const ownerB = UserId.make("usr_tt_cross_b");
        const fake = makeFakeTikTok({
          advertisers: {
            adv_shared: { currency: "USD", name: "Shared Advertiser" },
          },
          grants: [
            {
              accessToken: "tt_tok_synthetic_shared_ws",
              advertiserIds: ["adv_shared"],
            },
            {
              accessToken: "tt_tok_synthetic_shared_ws",
              advertiserIds: ["adv_shared"],
            },
          ],
        });

        const { req, runtime, sharedLayer } = yield* makeHarness({
          config: TIKTOK_ADS_CONFIG,
          onOutbound: fake.onOutbound,
        });

        yield* Effect.gen(function* () {
          yield* seedOwnerWorkspace(wsA, ownerA, "ttwsa");
          yield* seedOwnerWorkspace(wsB, ownerB, "ttwsb");
          yield* runtime.control.drain;

          const startA = yield* startTikTokAdAuth(req, wsA, "ttwsa_owner");
          const cbA = yield* req(
            `/api/oauth/ads/tiktok/callback?auth_code=ws_a_code&state=${encodeURIComponent(startA.state)}`,
            { headers: { cookie: startA.cookie } },
          );
          const accA = new URL(cbA.headers.get("location") ?? "").searchParams.get("accountId");

          const startB = yield* startTikTokAdAuth(req, wsB, "ttwsb_owner");
          const cbB = yield* req(
            `/api/oauth/ads/tiktok/callback?auth_code=ws_b_code&state=${encodeURIComponent(startB.state)}`,
            { headers: { cookie: startB.cookie } },
          );
          const accB = new URL(cbB.headers.get("location") ?? "").searchParams.get("accountId");

          const peal = yield* PealApi.Client;
          yield* peal.DisconnectAdAccount(
            new DisconnectAdAccount({
              adAccountId: AdAccountId.make(accA ?? ""),
              workspaceId: wsA,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer ttwsa_owner" }) },
          );
          expect(fake.state.revokeCalls).toHaveLength(0);

          yield* peal.DisconnectAdAccount(
            new DisconnectAdAccount({
              adAccountId: AdAccountId.make(accB ?? ""),
              workspaceId: wsB,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer ttwsb_owner" }) },
          );
          expect(fake.state.revokeCalls).toHaveLength(1);
          expect(fake.state.revokeCalls[0]?.accessTokenBody).toBe("tt_tok_synthetic_shared_ws");
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live(
    "completes disconnect and deletes the stored row when revoke returns an error or the store check fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_tt_rev_err");
          const ownerId = UserId.make("usr_tt_rev_err");
          let failWorkspaceScan = false;
          const fake = makeFakeTikTok({
            advertisers: {
              adv_err: { currency: "USD", name: "Err Account" },
              adv_scan: { currency: "USD", name: "Scan Fail Account" },
            },
            grants: [
              {
                accessToken: "tt_tok_synthetic_err",
                advertiserIds: ["adv_err"],
              },
              {
                accessToken: "tt_tok_synthetic_scan",
                advertiserIds: ["adv_scan"],
              },
            ],
            onRevoke: () => ({
              body: JSON.stringify({ code: 50_000, message: "Internal error" }),
              status: 500,
            }),
          });

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: TIKTOK_ADS_CONFIG,
            onOutbound: fake.onOutbound,
            wrapOpStore: (base) => ({
              ...base,
              listDistinctTokenWorkspaces: Effect.suspend(() =>
                failWorkspaceScan
                  ? Effect.fail(new OperationalStoreError({ reason: "db unavailable" }))
                  : base.listDistinctTokenWorkspaces,
              ),
            }),
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "tterr");
            yield* runtime.control.drain;

            const start1 = yield* startTikTokAdAuth(req, wsId, "tterr_owner");
            const cb1 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=err_code&state=${encodeURIComponent(start1.state)}`,
              { headers: { cookie: start1.cookie } },
            );
            const acc1 = new URL(cb1.headers.get("location") ?? "").searchParams.get("accountId");

            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer tterr_owner" });

            yield* peal.DisconnectAdAccount(
              new DisconnectAdAccount({
                adAccountId: AdAccountId.make(acc1 ?? ""),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            expect(fake.state.revokeCalls).toHaveLength(1);
            const maybeCredentialAfterError = yield* vault
              .getAdCredential(acc1 ?? "", { workspaceId: wsId })
              .pipe(Effect.option);
            expect(Option.isNone(maybeCredentialAfterError)).toBe(true);

            // Now connect a second account and make the cross-workspace check fail: never revoke!
            const start2 = yield* startTikTokAdAuth(req, wsId, "tterr_owner");
            const cb2 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=scan_code&state=${encodeURIComponent(start2.state)}`,
              { headers: { cookie: start2.cookie } },
            );
            const acc2 = new URL(cb2.headers.get("location") ?? "").searchParams.get("accountId");

            failWorkspaceScan = true;
            yield* peal.DisconnectAdAccount(
              new DisconnectAdAccount({
                adAccountId: AdAccountId.make(acc2 ?? ""),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            expect(fake.state.revokeCalls).toHaveLength(1);
            const maybeCredentialAfterScanFailure = yield* vault
              .getAdCredential(acc2 ?? "", { workspaceId: wsId })
              .pipe(Effect.option);
            expect(Option.isNone(maybeCredentialAfterScanFailure)).toBe(true);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.effect(
    "completes disconnect and deletes the stored row when revoke never replies (5s timeout)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_tt_hang");
          const ownerId = UserId.make("usr_tt_hang");
          const accId = AdAccountId.make("ad_tiktok_hang01");
          const revokeStarted = yield* Deferred.make<void>();
          const fake = makeFakeTikTok({
            advertisers: {},
            grants: [],
            onRevoke: () =>
              Deferred.succeed(revokeStarted, undefined).pipe(Effect.andThen(Effect.never)),
          });

          const { runtime, sharedLayer } = yield* makeHarness({
            config: TIKTOK_ADS_CONFIG,
            onOutbound: fake.onOutbound,
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "tthang");
            yield* runtime.control.drain;

            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const auth = yield* AuthService;
            const sysHeaders = yield* auth.internalSystemHeaders("tiktok-hang-test");

            yield* vault.storeAdCredential({
              accountRefId: accId,
              credentials: {
                accessToken: Redacted.make("tt_tok_synthetic_hang"),
                currency: "USD",
                externalAccountId: "adv_hang",
              },
              expiresAtMs: null,
              network: "tiktok",
              providerUserId: null,
              refreshToken: null,
              workspaceId: wsId,
            });
            yield* peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId: accId,
                currency: "USD",
                defaultAttributionWindow: "1d_view_7d_click",
                displayName: "Hanging Revoke Account",
                externalAccountId: "adv_hang",
                network: "tiktok",
                vaultRef: `vault:${wsId}:${accId}`,
                workspaceId: wsId,
              }),
              { headers: sysHeaders },
            );

            const disconnectFiber = yield* Effect.forkChild(
              peal.DisconnectAdAccount(
                new DisconnectAdAccount({ adAccountId: accId, workspaceId: wsId }),
                { headers: Headers.fromInput({ authorization: "Bearer tthang_owner" }) },
              ),
            );
            yield* Deferred.await(revokeStarted);
            expect(fake.state.revokeCalls).toHaveLength(1);
            // Keep the bound below PublicHttp's 15s DEFAULT_TIMEOUT_MS so a missing or raised 5s
            // TIKTOK_REVOKE_BUDGET still fails this test.
            for (
              let elapsedSeconds = 0;
              elapsedSeconds < 10 && disconnectFiber.pollUnsafe() === undefined;
              elapsedSeconds += 1
            ) {
              yield* TestClock.adjust("1 second");
              yield* Effect.yieldNow;
            }
            expect(disconnectFiber.pollUnsafe()).toBeDefined();
            yield* Fiber.join(disconnectFiber);

            const maybeCredential = yield* vault
              .getAdCredential(accId, { workspaceId: wsId })
              .pipe(Effect.option);
            expect(Option.isNone(maybeCredential)).toBe(true);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "handles cancelled callback (no auth_code), 40110 exchange failure, and empty advertiser list without storing tokens",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_tt_fail");
          const ownerId = UserId.make("usr_tt_fail");
          const fake = makeFakeTikTok({
            advertisers: {},
            grants: [
              {
                accessToken: "",
                advertiserIds: [],
                errorCode: 40_110,
              },
              {
                accessToken: "tt_tok_synthetic_empty",
                advertiserIds: [],
              },
            ],
          });

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: TIKTOK_ADS_CONFIG,
            onOutbound: fake.onOutbound,
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "ttfail");
            yield* runtime.control.drain;

            // 1. Missing auth_code -> access_denied
            const start1 = yield* startTikTokAdAuth(req, wsId, "ttfail_owner");
            const cb1 = yield* req(
              `/api/oauth/ads/tiktok/callback?state=${encodeURIComponent(start1.state)}`,
              { headers: { cookie: start1.cookie } },
            );
            expect(cb1.status).toBe(302);
            expect(new URL(cb1.headers.get("location") ?? "").searchParams.get("oauth_error")).toBe(
              "access_denied",
            );

            // 2. Return code 40110 -> token_exchange_failed (no retry)
            const start2 = yield* startTikTokAdAuth(req, wsId, "ttfail_owner");
            const cb2 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=bad_code_40110&state=${encodeURIComponent(start2.state)}`,
              { headers: { cookie: start2.cookie } },
            );
            expect(cb2.status).toBe(302);
            expect(new URL(cb2.headers.get("location") ?? "").searchParams.get("oauth_error")).toBe(
              "token_exchange_failed",
            );
            expect(fake.state.exchangeCalls).toHaveLength(1);

            // 3. Empty advertiser list -> no_accessible_ad_account
            const start3 = yield* startTikTokAdAuth(req, wsId, "ttfail_owner");
            const cb3 = yield* req(
              `/api/oauth/ads/tiktok/callback?auth_code=empty_list_code&state=${encodeURIComponent(start3.state)}`,
              { headers: { cookie: start3.cookie } },
            );
            expect(cb3.status).toBe(302);
            expect(new URL(cb3.headers.get("location") ?? "").searchParams.get("oauth_error")).toBe(
              "no_accessible_ad_account",
            );

            const store = yield* OperationalStore;
            const storedTokens = yield* store.listWorkspaceTokens(wsId, "ad");
            expect(storedTokens).toHaveLength(0);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "returns configured=false, 503 on start, and 403 FEATURE_DISABLED on ad connect session when TikTok Ads is not configured",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_tt_unconf");
          const ownerId = UserId.make("usr_tt_unconf");
          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              tiktokAdsAppId: Option.none(),
              tiktokAdsAppSecret: Option.none(),
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "ttunconf");
            yield* runtime.control.drain;

            const providersRes = yield* req("/api/oauth/providers");
            expect(providersRes.status).toBe(200);
            const providers = yield* readJsonAs(providersRes, ProvidersRespSchema);
            expect(providers.ads.tiktok.configured).toBe(false);

            const startRes = yield* req(`/api/oauth/${wsId}/ads/tiktok/start`, {
              body: "{}",
              headers: {
                authorization: "Bearer ttunconf_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(startRes.status).toBe(503);

            const sessionRes = yield* req("/v1/ads/connections/sessions", {
              body: JSON.stringify({
                network: "tiktok",
                redirectUrl: "https://app.peal.example/ads/connected",
              }),
              headers: {
                authorization: "Bearer ttunconf_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(sessionRes.status).toBe(403);
            const errBody = yield* readJsonAs(sessionRes, ApiErrorRespSchema);
            expect(errBody.error.code).toBe("FEATURE_DISABLED");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );
});
