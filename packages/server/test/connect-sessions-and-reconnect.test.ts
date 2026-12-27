import { describe, expect, it } from "@effect/vitest";
import {
  AdConnectSessionDto,
  BlueskyConnectionDto,
  ConnectSessionDto,
  CreateWorkspace,
  MarkNeedsReconnect,
  PealApi,
  ProfileDto,
  SetXAnalyticsOptIn,
  SyncAdAccountMonthSpend,
} from "@peal/domain";
import { AdAccountId, ApiKeyId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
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
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { blueskyIdentityReply } from "./connection-harness.ts";

const utf8Decoder = new TextDecoder();

const decodeRequestBody = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? utf8Decoder.decode(request.body.body) : "";

const extractOAuthCookie = (response: Response): string =>
  (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

const StartRespSchema = Schema.Struct({
  authorizationUrl: Schema.String,
  state: Schema.String,
});

const PublicConnectReadSchema = Schema.Struct({
  allowedAdNetworks: Schema.Array(Schema.String),
  allowedPlatforms: Schema.Array(Schema.String),
  connectLinkId: Schema.String,
  label: Schema.String,
  maxUses: Schema.Int,
  workspaceId: Schema.String,
});

const BlueskyCreateSessionBodySchema = Schema.fromJsonString(
  Schema.Struct({
    identifier: Schema.optional(Schema.String),
    password: Schema.optional(Schema.String),
  }),
);

const BlueskyDirectRespSchema = Schema.Struct({
  did: Schema.String,
  displayName: Schema.String,
  handle: Schema.String,
  platform: Schema.Literal("bluesky"),
  socialAccountId: Schema.String,
});

const readJsonAs = <S extends Schema.Decoder<unknown, never>>(
  response: Response,
  schema: S,
): Effect.Effect<S["Type"]> =>
  Effect.promise(() => response.json()).pipe(
    Effect.map((raw) => Schema.decodeUnknownSync(schema)(raw)),
  );

const makeHarness = (input: {
  readonly config?: Partial<ServerConfigValues>;
  readonly onOutbound?: Parameters<typeof PublicHttpFake>[0];
}) =>
  Effect.gen(function* () {
    const fakeHttp = PublicHttpFake(input.onOutbound ?? (() => ({ body: "{}", status: 200 })));
    const config = ServerConfigTest({
      apiUrl: "https://api.peal.social",
      appUrl: "https://app.peal.social",
      billingEnabled: true,
      ...input.config,
    });

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const baseInfra = Layer.mergeAll(
      config,
      fakeHttp,
      OperationalStoreMemory,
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

const seedOwnerWorkspace = (wsId: WorkspaceId, ownerId: UserId, prefix: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const store = yield* OperationalStore;
    const peal = yield* PealApi.Client;

    yield* store.upsertMembership({
      email: `${prefix}@peal.example`,
      mfaEnabled: true,
      name: "Connect Owner",
      role: "owner",
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* store.upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      tier: "free",
      workspaceId: wsId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: `${prefix}_person`,
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: `${prefix}_owner`,
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make(`key_${prefix}`),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "workspace:write", "workspace:publish"],
      secret: `sk_test_synthetic_${prefix}`,
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Connect Workspace",
        ownerId,
        slug: `ws-${prefix}`,
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      { headers: Headers.fromInput({ authorization: `Bearer ${prefix}_person` }) },
    );
  });

describe("PR-10: Public connect sessions, Bluesky REST connect & account reconnect reuse", () => {
  it.live(
    "D7a: POST /v1/connect-sessions issues a working visitor token, blocks premature finalize, and completes full OAuth + finalize end to end",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_d7a_social");
          const ownerId = UserId.make("usr_d7a_social");

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              metaAppId: Option.some("meta_d7a_app"),
              metaAppSecret: Option.some(Redacted.make("meta_d7a_secret")),
            },
            onOutbound: (outboundReq) => {
              const url = new URL(outboundReq.url);
              if (url.pathname.endsWith("/oauth/access_token")) {
                return {
                  body: JSON.stringify({
                    access_token: "ig_short_tok_d7a",
                    expires_in: 5_184_000,
                    token_type: "bearer",
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/me/accounts")) {
                return {
                  body: JSON.stringify({
                    data: [
                      {
                        access_token: "ig_page_tok_d7a",
                        id: "fb_page_d7a",
                        instagram_business_account: {
                          id: "ig_biz_d7a_1",
                          name: "Northstar IG",
                          username: "northstar_ig",
                        },
                        name: "Northstar Page",
                      },
                    ],
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/me")) {
                return {
                  body: JSON.stringify({ id: "meta_user_d7a", name: "Northstar Owner" }),
                  status: 200,
                };
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "d7a");
            yield* runtime.control.drain;

            const apiHeaders = {
              authorization: "Bearer sk_test_synthetic_d7a",
              "content-type": "application/json",
            };

            const profRes = yield* req("/v1/profiles", {
              body: JSON.stringify({ displayName: "Northstar Client", externalId: "ext_d7a" }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(profRes.status).toBe(200);
            const prof = yield* readJsonAs(profRes, Schema.Struct({ data: ProfileDto }));

            const sessRes = yield* req("/v1/connect-sessions", {
              body: JSON.stringify({
                platform: "instagram",
                profileId: prof.data.id,
                redirectUrl: "https://customer.example/callback",
              }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(sessRes.status).toBe(200);
            const sess = yield* readJsonAs(sessRes, Schema.Struct({ data: ConnectSessionDto }));
            expect(sess.data.connectUrl).toBe(`https://app.peal.social/connect/${sess.data.id}`);

            // Public visitor GET succeeds (no longer 404!)
            const pubGetRes = yield* req(`/api/public/connect/${sess.data.id}`);
            expect(pubGetRes.status).toBe(200);
            const pubGet = yield* readJsonAs(pubGetRes, PublicConnectReadSchema);
            expect(pubGet.allowedPlatforms).toEqual(["instagram"]);
            expect(pubGet.allowedAdNetworks).toEqual([]);
            expect(pubGet.label).toBe("Northstar Client");

            // Disallowed platform fails with 403
            const disallowedRes = yield* req(`/api/public/connect/${sess.data.id}/social/x/start`, {
              method: "POST",
            });
            expect(disallowedRes.status).toBe(403);

            // Finalizing before OAuth completes fails with 409 CONFLICT and leaves session pending
            const earlyFinRes = yield* req(`/v1/connect-sessions/${sess.data.id}/finalize`, {
              body: JSON.stringify({ selectedAccountIds: ["ig_biz_d7a_1"] }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(earlyFinRes.status).toBe(409);

            const stillPendingRes = yield* req(`/v1/connect-sessions/${sess.data.id}`, {
              headers: apiHeaders,
            });
            expect(stillPendingRes.status).toBe(200);
            const stillPending = yield* readJsonAs(
              stillPendingRes,
              Schema.Struct({ data: ConnectSessionDto }),
            );
            expect(stillPending.data.status).toBe("pending");

            // The ID opens the public connect link, so a key that may only read finds it in no log
            const auth = yield* AuthService;
            yield* auth.registerApiKey({
              apiKeyId: ApiKeyId.make("key_d7a_reader"),
              revoked: false,
              role: "editor",
              scopes: ["workspace:read"],
              secret: "sk_test_synthetic_d7a_reader",
              userId: ownerId,
              workspaceId: wsId,
            });
            const encodedRes = yield* req(
              `/V1//connect%2Dsessions/%63${sess.data.id.slice(1)}?expand=1`,
              { headers: apiHeaders },
            );
            expect(encodedRes.status).toBe(200);
            const stateRes = yield* req(`/api/enterprise/${wsId}/state`, {
              headers: { authorization: "Bearer sk_test_synthetic_d7a_reader" },
            });
            expect(stateRes.status).toBe(200);
            const stateText = yield* Effect.promise(() => stateRes.text());
            expect(stateText).toContain('"GET /v1/connect-sessions/[redacted]"');
            expect(stateText).toContain('"POST /v1/connect-sessions/[redacted]/finalize"');
            expect(stateText).toContain('"GET /V1/connect%2Dsessions/[redacted]"');
            expect(stateText).not.toContain(sess.data.id.slice(3));

            // Visitor starts OAuth on the allowed platform
            const startRes = yield* req(
              `/api/public/connect/${sess.data.id}/social/instagram/start`,
              { method: "POST" },
            );
            expect(startRes.status).toBe(200);
            const started = yield* readJsonAs(startRes, StartRespSchema);

            // OAuth callback completes, persists vault + domain, and revokes single-use visitor token
            const cbRes = yield* req(
              `/api/oauth/social/instagram/callback?code=ig_code_d7a&state=${encodeURIComponent(started.state)}`,
              { headers: { cookie: extractOAuthCookie(startRes) } },
            );
            expect(cbRes.status).toBe(302);
            const rawCbLocation = cbRes.headers.get("location") ?? "";
            expect(rawCbLocation.startsWith("https://customer.example/callback")).toBe(true);
            const cbLoc = new URL(rawCbLocation);
            const connectedAccountId = cbLoc.searchParams.get("accountId") ?? "";
            expect(connectedAccountId).toMatch(/^soc_instagram_/u);
            expect(cbLoc.searchParams.get("connected")).toBe("instagram");
            expect(cbLoc.searchParams.get("oauth_error")).toBeNull();
            yield* runtime.control.drain;

            // Provider oauth_error callback on a social connect session redirects to stored redirectUrl
            const errSessRes = yield* req("/v1/connect-sessions", {
              body: JSON.stringify({
                platform: "instagram",
                profileId: prof.data.id,
                redirectUrl: "https://customer.example/callback?flow=err",
              }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(errSessRes.status).toBe(200);
            const errSess = yield* readJsonAs(
              errSessRes,
              Schema.Struct({ data: ConnectSessionDto }),
            );
            const errStartRes = yield* req(
              `/api/public/connect/${errSess.data.id}/social/instagram/start`,
              { method: "POST" },
            );
            expect(errStartRes.status).toBe(200);
            const errStarted = yield* readJsonAs(errStartRes, StartRespSchema);
            const errCbRes = yield* req(
              `/api/oauth/social/instagram/callback?error=access_denied&state=${encodeURIComponent(errStarted.state)}`,
              { headers: { cookie: extractOAuthCookie(errStartRes) } },
            );
            expect(errCbRes.status).toBe(302);
            const errLocation = errCbRes.headers.get("location") ?? "";
            expect(errLocation.startsWith("https://customer.example/callback")).toBe(true);
            const errLocUrl = new URL(errLocation);
            expect(errLocUrl.searchParams.get("flow")).toBe("err");
            expect(errLocUrl.searchParams.get("oauth_error")).toBe("access_denied");
            expect(errLocUrl.searchParams.get("connected")).toBeNull();

            // Single-use visitor token was revoked after successful OAuth
            const replayGetRes = yield* req(`/api/public/connect/${sess.data.id}`);
            expect(replayGetRes.status).toBe(404);

            // Finalizing with the real connected account succeeds
            const finRes = yield* req(`/v1/connect-sessions/${sess.data.id}/finalize`, {
              body: JSON.stringify({ selectedAccountIds: [connectedAccountId] }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(finRes.status).toBe(200);
            const finalized = yield* readJsonAs(finRes, Schema.Struct({ data: ConnectSessionDto }));
            expect(finalized.data.status).toBe("completed");
            expect(finalized.data.selectedAccountIds).toEqual([connectedAccountId]);

            // Domain connection exists and is active
            const peal = yield* PealApi.Client;
            const connections = yield* peal.WorkspaceConnections.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer d7a_owner" }),
            });
            expect(connections?.connections[connectedAccountId]?.platform).toBe("instagram");
            expect(connections?.connections[connectedAccountId]?.status).toBe("active");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "D7b: POST /v1/ads/connections/sessions stores valid ConnectVisitorMetadataSchema so visitor ad OAuth start and callback succeed end to end",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_d7b_ads");
          const ownerId = UserId.make("usr_d7b_ads");

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              metaAppId: Option.some("meta_d7b_app"),
              metaAppSecret: Option.some(Redacted.make("meta_d7b_secret")),
            },
            onOutbound: (outboundReq) => {
              const url = new URL(outboundReq.url);
              if (url.pathname.endsWith("/oauth/access_token")) {
                return {
                  body: JSON.stringify({
                    access_token: "meta_ads_tok_d7b",
                    expires_in: 5_184_000,
                    token_type: "bearer",
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/me/adaccounts")) {
                return {
                  body: JSON.stringify({
                    data: [{ account_id: "77889900", id: "act_77889900", name: "Northstar Ads" }],
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/me")) {
                return {
                  body: JSON.stringify({ id: "meta_ads_user_d7b", name: "Ads Owner" }),
                  status: 200,
                };
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "d7b");
            yield* runtime.control.drain;

            const adSessRes = yield* req("/v1/ads/connections/sessions", {
              body: JSON.stringify({
                network: "meta",
                redirectUrl: "https://customer.example/ads-callback",
              }),
              headers: {
                authorization: "Bearer d7b_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(adSessRes.status).toBe(200);
            const adSess = yield* readJsonAs(
              adSessRes,
              Schema.Struct({ data: AdConnectSessionDto }),
            );

            // Visitor GET decodes allowedAdNetworks: ["meta"]
            const pubGetRes = yield* req(`/api/public/connect/${adSess.data.id}`);
            expect(pubGetRes.status).toBe(200);
            const pubGet = yield* readJsonAs(pubGetRes, PublicConnectReadSchema);
            expect(pubGet.allowedAdNetworks).toEqual(["meta"]);
            expect(pubGet.allowedPlatforms).toEqual([]);

            // Disallowed ad network returns 403
            const googleStartRes = yield* req(
              `/api/public/connect/${adSess.data.id}/ads/google/start`,
              { method: "POST" },
            );
            expect(googleStartRes.status).toBe(403);

            // Allowed ad network starts OAuth (previously returned 403!)
            const metaStartRes = yield* req(
              `/api/public/connect/${adSess.data.id}/ads/meta/start`,
              { method: "POST" },
            );
            expect(metaStartRes.status).toBe(200);
            const started = yield* readJsonAs(metaStartRes, StartRespSchema);

            // Callback connects Meta Ads account and revokes single-use visitor token
            const cbRes = yield* req(
              `/api/oauth/ads/meta/callback?code=meta_ad_code_d7b&state=${encodeURIComponent(started.state)}`,
              { headers: { cookie: extractOAuthCookie(metaStartRes) } },
            );
            expect(cbRes.status).toBe(302);
            const rawAdCbLocation = cbRes.headers.get("location") ?? "";
            expect(rawAdCbLocation.startsWith("https://customer.example/ads-callback")).toBe(true);
            const cbLoc = new URL(rawAdCbLocation);
            const adAccountId = cbLoc.searchParams.get("accountId") ?? "";
            expect(adAccountId).toMatch(/^ad_meta_/u);
            expect(cbLoc.searchParams.get("connected")).toBe("meta");
            expect(cbLoc.searchParams.get("oauth_error")).toBeNull();
            yield* runtime.control.drain;

            // Provider oauth_error callback on an ad connect session redirects to stored redirectUrl
            const adErrSessRes = yield* req("/v1/ads/connections/sessions", {
              body: JSON.stringify({
                network: "meta",
                redirectUrl: "https://customer.example/ads-callback?source=embed",
              }),
              headers: {
                authorization: "Bearer d7b_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(adErrSessRes.status).toBe(200);
            const adErrSess = yield* readJsonAs(
              adErrSessRes,
              Schema.Struct({ data: AdConnectSessionDto }),
            );
            const adErrStartRes = yield* req(
              `/api/public/connect/${adErrSess.data.id}/ads/meta/start`,
              { method: "POST" },
            );
            expect(adErrStartRes.status).toBe(200);
            const adErrStarted = yield* readJsonAs(adErrStartRes, StartRespSchema);
            const adErrCbRes = yield* req(
              `/api/oauth/ads/meta/callback?error=user_cancelled&state=${encodeURIComponent(adErrStarted.state)}`,
              { headers: { cookie: extractOAuthCookie(adErrStartRes) } },
            );
            expect(adErrCbRes.status).toBe(302);
            const adErrLocation = adErrCbRes.headers.get("location") ?? "";
            expect(adErrLocation.startsWith("https://customer.example/ads-callback")).toBe(true);
            const adErrLocUrl = new URL(adErrLocation);
            expect(adErrLocUrl.searchParams.get("source")).toBe("embed");
            expect(adErrLocUrl.searchParams.get("oauth_error")).toBe("user_cancelled");
            expect(adErrLocUrl.searchParams.get("connected")).toBeNull();

            const peal = yield* PealApi.Client;
            const adsView = yield* peal.WorkspaceAds.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer d7b_owner" }),
            });
            expect(adsView?.accounts[adAccountId]?.network).toBe("meta");
            expect(adsView?.accounts[adAccountId]?.status).toBe("connectedReadOnly");

            // Single-use visitor token cannot be reused
            const replayGetRes = yield* req(`/api/public/connect/${adSess.data.id}`);
            expect(replayGetRes.status).toBe(404);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "D7c & D8: Bluesky REST and OAuth routes verify credentials against Bluesky, store JWTs, register in domain, and reuse IDs on reconnect at the plan limit",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_d7c_bsky");
          const ownerId = UserId.make("usr_d7c_bsky");
          let bskyTokenSeq = 0;

          const { req, runtime, sharedLayer } = yield* makeHarness({
            onOutbound: (outboundReq) => {
              if (outboundReq.url === "https://bsky.social/xrpc/com.atproto.server.createSession") {
                const body = Schema.decodeSync(BlueskyCreateSessionBodySchema)(
                  decodeRequestBody(outboundReq),
                );
                if (body.password !== "bsky-app-pass-valid") {
                  return { body: JSON.stringify({ error: "AuthenticationRequired" }), status: 401 };
                }
                bskyTokenSeq += 1;
                const isSecond = body.identifier?.includes("bob") === true;
                return {
                  body: JSON.stringify({
                    accessJwt: `bsky_jwt_${String(bskyTokenSeq)}`,
                    did: isSecond ? "did:plc:bobfourth" : "did:plc:aliceprimary",
                    handle: isSecond ? "bob.bsky.social" : "alice.bsky.social",
                    refreshJwt: `bsky_refresh_${String(bskyTokenSeq)}`,
                  }),
                  status: 200,
                };
              }
              return (
                blueskyIdentityReply(outboundReq, [
                  {
                    did: "did:plc:aliceprimary",
                    handle: "alice.bsky.social",
                    pds: "https://bsky.social",
                  },
                  {
                    did: "did:plc:bobfourth",
                    handle: "bob.bsky.social",
                    pds: "https://bsky.social",
                  },
                ]) ?? { body: "{}", status: 404 }
              );
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "d7c");
            yield* runtime.control.drain;

            const vault = yield* TokenVault;
            const store = yield* OperationalStore;
            const peal = yield* PealApi.Client;

            // Pre-seed 2 social accounts so Free plan (limit 3) has 1 slot remaining
            for (const index of [1, 2]) {
              yield* vault.storeSocialCredential({
                accountRefId: `soc_x_seed_${String(index)}`,
                credentials: {
                  accessToken: Redacted.make(`x_seed_tok_${String(index)}`),
                  externalAccountId: `x_seed_ext_${String(index)}`,
                  handle: `@seed${String(index)}`,
                },
                expiresAtMs: null,
                platform: "x",
                refreshToken: null,
                scopes: "tweet.read",
                workspaceId: wsId,
                xAnalyticsOptIn: false,
              });
            }

            const apiHeaders = {
              authorization: "Bearer sk_test_synthetic_d7c",
              "content-type": "application/json",
            };

            // Invalid app password fails with 401 and consumes 0 slots
            const invalidRes = yield* req("/v1/connections/bluesky/app-password", {
              body: JSON.stringify({
                appPassword: "bsky-app-pass-wrong",
                identifier: "alice.bsky.social",
              }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(invalidRes.status).toBe(401);
            const countAfterInvalid = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAfterInvalid).toBe(2);

            // Valid REST Bluesky connect takes slot 3 of 3, stores JWT (not password), registers in domain
            const connectRes = yield* req("/v1/connections/bluesky/app-password", {
              body: JSON.stringify({
                appPassword: "bsky-app-pass-valid",
                identifier: "@alice.bsky.social",
              }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(connectRes.status).toBe(200);
            const firstBsky = yield* readJsonAs(
              connectRes,
              Schema.Struct({ data: BlueskyConnectionDto }),
            );
            expect(firstBsky.data.externalAccountId).toBe("did:plc:aliceprimary");
            expect(firstBsky.data.handle).toBe("alice.bsky.social");
            yield* runtime.control.drain;

            const storedFirst = yield* vault.getSocialCredential(firstBsky.data.id, {
              platform: "bluesky",
              workspaceId: wsId,
            });
            expect(Redacted.value(storedFirst.credentials.accessToken)).toBe("bsky_jwt_1");
            expect(Redacted.value(storedFirst.credentials.accessToken)).not.toBe(
              "bsky-app-pass-valid",
            );

            const domainConns = yield* peal.WorkspaceConnections.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer d7c_owner" }),
            });
            expect(domainConns?.connections[firstBsky.data.id]?.status).toBe("active");
            const countAfterFirst = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAfterFirst).toBe(3);

            // Connecting a 4th distinct Bluesky DID at plan limit (3/3) fails with 403 on BOTH routes
            const fourthRestRes = yield* req("/v1/connections/bluesky/app-password", {
              body: JSON.stringify({
                appPassword: "bsky-app-pass-valid",
                identifier: "bob.bsky.social",
              }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(fourthRestRes.status).toBe(403);

            const fourthDirectRes = yield* req(`/api/oauth/${wsId}/social/bluesky/connect`, {
              body: JSON.stringify({
                appPassword: "bsky-app-pass-valid",
                identifier: "bob.bsky.social",
              }),
              headers: {
                authorization: "Bearer d7c_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(fourthDirectRes.status).toBe(403);
            const countAfterFourth = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAfterFourth).toBe(3);

            // Reconnecting the EXISTING Bluesky DID at plan limit (3/3) SUCCEEDS and reuses the same ID on BOTH routes
            const reconnectRestRes = yield* req("/v1/connections/bluesky/app-password", {
              body: JSON.stringify({
                appPassword: "bsky-app-pass-valid",
                identifier: "alice.bsky.social",
              }),
              headers: apiHeaders,
              method: "POST",
            });
            expect(reconnectRestRes.status).toBe(200);
            const reconnectedRest = yield* readJsonAs(
              reconnectRestRes,
              Schema.Struct({ data: BlueskyConnectionDto }),
            );
            expect(reconnectedRest.data.id).toBe(firstBsky.data.id);

            const reconnectDirectRes = yield* req(`/api/oauth/${wsId}/social/bluesky/connect`, {
              body: JSON.stringify({
                appPassword: "bsky-app-pass-valid",
                identifier: "alice.bsky.social",
              }),
              headers: {
                authorization: "Bearer d7c_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(reconnectDirectRes.status).toBe(201);
            const reconnectedDirect = yield* readJsonAs(
              reconnectDirectRes,
              BlueskyDirectRespSchema,
            );
            expect(reconnectedDirect.socialAccountId).toBe(firstBsky.data.id);
            const countAfterReconn = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAfterReconn).toBe(3);

            const storedLatest = yield* vault.getSocialCredential(firstBsky.data.id, {
              platform: "bluesky",
              workspaceId: wsId,
            });
            expect(Redacted.value(storedLatest.credentials.accessToken)).not.toBe("bsky_jwt_1");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "D8: Social & Ads OAuth callbacks reuse existing account IDs, allow reconnecting at the plan limit, and block new accounts at the plan limit",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_d8_reconnect");
          const ownerId = UserId.make("usr_d8_reconnect");

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              metaAppId: Option.some("meta_d8_app"),
              metaAppSecret: Option.some(Redacted.make("meta_d8_secret")),
              tiktokClientKey: Option.some("tt_d8_key"),
              tiktokClientSecret: Option.some(Redacted.make("tt_d8_secret")),
              xClientId: Option.some("x_d8_cid"),
              xClientSecret: Option.some(Redacted.make("x_d8_secret")),
            },
            onOutbound: (outboundReq) => {
              const url = new URL(outboundReq.url);
              const body = decodeRequestBody(outboundReq);

              if (url.hostname === "api.x.com" && url.pathname === "/2/oauth2/token") {
                const code = new URLSearchParams(body).get("code") ?? "";
                return {
                  body: JSON.stringify({
                    access_token: `x_tok_${code}`,
                    expires_in: 7200,
                    refresh_token: `x_ref_${code}`,
                    scope: "tweet.read tweet.write users.read media.write offline.access",
                  }),
                  status: 200,
                };
              }
              if (url.hostname === "api.x.com" && url.pathname === "/2/users/me") {
                const authHeader = outboundReq.headers["authorization"] ?? "";
                const isOther = authHeader.includes("x_tok_code_x_other");
                return {
                  body: JSON.stringify({
                    data: {
                      id: isOther ? "x_ext_brand_new" : "x_ext_primary",
                      name: isOther ? "Other X" : "Primary X",
                      username: isOther ? "other_x" : "primary_x",
                    },
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/oauth/access_token")) {
                const form = new URLSearchParams(body);
                const grantType = form.get("grant_type") ?? url.searchParams.get("grant_type");
                if (grantType === "fb_exchange_token") {
                  const shortTok =
                    form.get("fb_exchange_token") ??
                    url.searchParams.get("fb_exchange_token") ??
                    "";
                  return {
                    body: JSON.stringify({
                      access_token: `long_${shortTok}`,
                      expires_in: 5_184_000,
                      token_type: "bearer",
                    }),
                    status: 200,
                  };
                }
                const code = form.get("code") ?? "";
                return {
                  body: JSON.stringify({
                    access_token: `meta_tok_${code}`,
                    expires_in: 5_184_000,
                    token_type: "bearer",
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/me/adaccounts")) {
                return {
                  body: JSON.stringify({
                    data: [{ account_id: "99887766", id: "act_99887766", name: "Reusable Ads" }],
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/me/accounts")) {
                return {
                  body: JSON.stringify({
                    data: [
                      {
                        access_token: "ig_reconn_page_tok",
                        id: "fb_page_reconn",
                        instagram_business_account: {
                          id: "ig_ext_primary",
                          name: "Primary IG",
                          username: "primary_ig",
                        },
                        name: "Primary Page",
                      },
                    ],
                  }),
                  status: 200,
                };
              }
              if (url.pathname.endsWith("/me")) {
                return { body: JSON.stringify({ id: "meta_u_d8", name: "Owner" }), status: 200 };
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "d8");
            yield* runtime.control.drain;

            const vault = yield* TokenVault;
            const store = yield* OperationalStore;
            const peal = yield* PealApi.Client;
            const auth = yield* AuthService;
            const ownerHeaders = {
              authorization: "Bearer d8_owner",
              "content-type": "application/json",
            };

            // 1. Connect X account #1 via OAuth
            const xStart1 = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: "{}",
              headers: ownerHeaders,
              method: "POST",
            });
            expect(xStart1.status).toBe(200);
            const xS1 = yield* readJsonAs(xStart1, StartRespSchema);
            const xCb1 = yield* req(
              `/api/oauth/social/x/callback?code=code_x_1&state=${encodeURIComponent(xS1.state)}`,
              { headers: { cookie: extractOAuthCookie(xStart1) } },
            );
            expect(xCb1.status).toBe(302);
            const xAccountId =
              new URL(xCb1.headers.get("location") ?? "").searchParams.get("accountId") ?? "";
            expect(xAccountId).toMatch(/^soc_x_/u);
            yield* runtime.control.drain;

            // Opt into X analytics so we can verify reconnect preserves it
            yield* peal.SetXAnalyticsOptIn(
              new SetXAnalyticsOptIn({
                enabled: true,
                socialAccountId: SocialAccountId.make(xAccountId),
                workspaceId: wsId,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer d8_owner" }) },
            );
            yield* vault.updateXAnalyticsOptIn({
              workspaceId: wsId,
              socialAccountId: xAccountId,
              enabled: true,
            });

            // 2. Connect Instagram account #2 via OAuth
            const igStart1 = yield* req(`/api/oauth/${wsId}/social/instagram/start`, {
              body: "{}",
              headers: ownerHeaders,
              method: "POST",
            });
            expect(igStart1.status).toBe(200);
            const igS1 = yield* readJsonAs(igStart1, StartRespSchema);
            const igCb1 = yield* req(
              `/api/oauth/social/instagram/callback?code=code_ig_1&state=${encodeURIComponent(igS1.state)}`,
              { headers: { cookie: extractOAuthCookie(igStart1) } },
            );
            expect(igCb1.status).toBe(302);
            const igAccountId =
              new URL(igCb1.headers.get("location") ?? "").searchParams.get("accountId") ?? "";
            expect(igAccountId).toMatch(/^soc_instagram_/u);
            yield* runtime.control.drain;

            // 3. Seed 3rd social account to hit Free plan limit (3/3)
            yield* vault.storeSocialCredential({
              accountRefId: "soc_youtube_slot_3",
              credentials: {
                accessToken: Redacted.make("yt_tok_slot3"),
                externalAccountId: "yt_ext_slot3",
                handle: "@yt_slot3",
              },
              expiresAtMs: null,
              platform: "youtube",
              refreshToken: null,
              scopes: "youtube",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
            const countAtLimit = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAtLimit).toBe(3);

            // Starting a brand-new platform (TikTok) at 3/3 is blocked with 403
            const ttBlocked = yield* req(`/api/oauth/${wsId}/social/tiktok/start`, {
              body: "{}",
              headers: ownerHeaders,
              method: "POST",
            });
            expect(ttBlocked.status).toBe(403);

            // Bogus reconnectAccountId is rejected with 404 (cannot bypass plan limit)
            const bogusReconnect = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: JSON.stringify({ reconnectAccountId: "soc_x_does_not_exist" }),
              headers: ownerHeaders,
              method: "POST",
            });
            expect(bogusReconnect.status).toBe(404);

            // Explicit reconnectAccountId starts OAuth at 3/3, but authorizing a DIFFERENT X user still hits plan_limit_reached at callback!
            const xStartBypassAttempt = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: JSON.stringify({ reconnectAccountId: xAccountId }),
              headers: ownerHeaders,
              method: "POST",
            });
            expect(xStartBypassAttempt.status).toBe(200);
            const xSBypass = yield* readJsonAs(xStartBypassAttempt, StartRespSchema);
            const xCbBypass = yield* req(
              `/api/oauth/social/x/callback?code=code_x_other&state=${encodeURIComponent(xSBypass.state)}`,
              { headers: { cookie: extractOAuthCookie(xStartBypassAttempt) } },
            );
            expect(xCbBypass.status).toBe(302);
            expect(xCbBypass.headers.get("location") ?? "").toContain(
              "oauth_error=plan_limit_reached",
            );
            const countAfterBypass = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAfterBypass).toBe(3);

            // Explicit reconnectAccountId authorizing the SAME X account succeeds at 3/3, reuses xAccountId, rotates token, preserves xAnalyticsOptIn
            const xStartReconnect = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: JSON.stringify({ reconnectAccountId: xAccountId }),
              headers: ownerHeaders,
              method: "POST",
            });
            expect(xStartReconnect.status).toBe(200);
            const xSReconn = yield* readJsonAs(xStartReconnect, StartRespSchema);
            const xCbReconnect = yield* req(
              `/api/oauth/social/x/callback?code=code_x_reconn&state=${encodeURIComponent(xSReconn.state)}`,
              { headers: { cookie: extractOAuthCookie(xStartReconnect) } },
            );
            expect(xCbReconnect.status).toBe(302);
            const xReconnLoc = new URL(xCbReconnect.headers.get("location") ?? "");
            expect(xReconnLoc.searchParams.get("oauth_error")).toBeNull();
            expect(xReconnLoc.searchParams.get("accountId")).toBe(xAccountId);
            const countAfterXReconn = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAfterXReconn).toBe(3);

            const xStoredAfter = yield* vault.getSocialCredential(xAccountId, {
              platform: "x",
              workspaceId: wsId,
            });
            expect(Redacted.value(xStoredAfter.credentials.accessToken)).toBe(
              "x_tok_code_x_reconn",
            );
            expect(xStoredAfter.xAnalyticsOptIn).toBe(true);

            // Mark Instagram needsReconnect -> starting OAuth WITHOUT reconnectAccountId also works at 3/3 and reuses igAccountId
            yield* peal.MarkNeedsReconnect(
              new MarkNeedsReconnect({
                reason: "Token expired",
                socialAccountId: SocialAccountId.make(igAccountId),
                workspaceId: wsId,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer d8_owner" }) },
            );
            yield* runtime.control.drain;

            const igStartReconnect = yield* req(`/api/oauth/${wsId}/social/instagram/start`, {
              body: "{}",
              headers: ownerHeaders,
              method: "POST",
            });
            expect(igStartReconnect.status).toBe(200);
            const igSReconn = yield* readJsonAs(igStartReconnect, StartRespSchema);
            const igCbReconnect = yield* req(
              `/api/oauth/social/instagram/callback?code=code_ig_reconn&state=${encodeURIComponent(igSReconn.state)}`,
              { headers: { cookie: extractOAuthCookie(igStartReconnect) } },
            );
            expect(igCbReconnect.status).toBe(302);
            const igReconnLoc = new URL(igCbReconnect.headers.get("location") ?? "");
            expect(igReconnLoc.searchParams.get("oauth_error")).toBeNull();
            expect(igReconnLoc.searchParams.get("accountId")).toBe(igAccountId);
            yield* runtime.control.drain;

            const connsAfter = yield* peal.WorkspaceConnections.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer d8_owner" }),
            });
            expect(connsAfter?.connections[igAccountId]?.status).toBe("active");
            const countAfterIgReconn = yield* store.countWorkspaceTokens(wsId, "social");
            expect(countAfterIgReconn).toBe(3);

            // 4. Ads OAuth reconnect reuses the existing adAccountId and preserves accumulated monthly spend!
            const adStart1 = yield* req(`/api/oauth/${wsId}/ads/meta/start`, {
              body: "{}",
              headers: ownerHeaders,
              method: "POST",
            });
            expect(adStart1.status).toBe(200);
            const adS1 = yield* readJsonAs(adStart1, StartRespSchema);
            const adCb1 = yield* req(
              `/api/oauth/ads/meta/callback?code=code_ad_1&state=${encodeURIComponent(adS1.state)}`,
              { headers: { cookie: extractOAuthCookie(adStart1) } },
            );
            expect(adCb1.status).toBe(302);
            const adAccountId =
              new URL(adCb1.headers.get("location") ?? "").searchParams.get("accountId") ?? "";
            expect(adAccountId).toMatch(/^ad_meta_/u);
            yield* runtime.control.drain;

            const sysHeaders = yield* auth.internalSystemHeaders("d8-ad-spend-seed");
            yield* peal.SyncAdAccountMonthSpend(
              new SyncAdAccountMonthSpend({
                adAccountId: AdAccountId.make(adAccountId),
                currentMonthSpendCents: 4200,
                workspaceId: wsId,
              }),
              { headers: sysHeaders },
            );
            yield* runtime.control.drain;

            const adStart2 = yield* req(`/api/oauth/${wsId}/ads/meta/start`, {
              body: "{}",
              headers: ownerHeaders,
              method: "POST",
            });
            expect(adStart2.status).toBe(200);
            const adS2 = yield* readJsonAs(adStart2, StartRespSchema);
            const adCb2 = yield* req(
              `/api/oauth/ads/meta/callback?code=code_ad_2&state=${encodeURIComponent(adS2.state)}`,
              { headers: { cookie: extractOAuthCookie(adStart2) } },
            );
            expect(adCb2.status).toBe(302);
            const adReconnLoc = new URL(adCb2.headers.get("location") ?? "");
            expect(adReconnLoc.searchParams.get("oauth_error")).toBeNull();
            expect(adReconnLoc.searchParams.get("accountId")).toBe(adAccountId);
            yield* runtime.control.drain;

            const adCountAfter = yield* store.countWorkspaceTokens(wsId, "ad");
            expect(adCountAfter).toBe(1);
            const adStoredAfter = yield* vault.getAdCredential(adAccountId, {
              network: "meta",
              workspaceId: wsId,
            });
            expect(Redacted.value(adStoredAfter.credentials.accessToken)).toBe(
              "long_meta_tok_code_ad_2",
            );

            const adsAfter = yield* peal.WorkspaceAds.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer d8_owner" }),
            });
            expect(adsAfter?.accounts[adAccountId]?.currentMonthSpendCents).toBe(4200);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );
});
