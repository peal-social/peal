import { DEFAULT_API_VERSION as DISTILLED_LINKEDIN_VERSION } from "@distilled.cloud/linkedin/Credentials";
import { DEFAULT_API_VERSION as DISTILLED_META_VERSION } from "@distilled.cloud/meta-business/Credentials";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  PealApi,
} from "@peal/domain";
import { AdAccountId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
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
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import {
  resolveDataDeletionSiteOrigin,
  signMetaSignedRequest,
  verifyMetaSignedRequest,
} from "../src/http/MetaDataDeletionRoutes.ts";
import { canPostFirstComment } from "../src/http/oauth/descriptors.ts";
import {
  LINKEDIN_PAGE_SCOPES,
  LINKEDIN_PROFILE_SCOPES,
  canAutoRefreshSocialToken,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
  resolveSocialProfiles,
} from "../src/http/OAuthConnectRoutes.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";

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
  }),
  social: Schema.Struct({
    linkedin: Schema.Struct({
      configured: Schema.Boolean,
      mode: Schema.String,
      pagesConfigured: Schema.Boolean,
      profileConfigured: Schema.Boolean,
    }),
    youtube: Schema.Struct({
      configured: Schema.Boolean,
      firstCommentEnabled: Schema.Boolean,
      mode: Schema.String,
    }),
  }),
});

const DeletionRespSchema = Schema.Struct({
  confirmation_code: Schema.String,
  url: Schema.String,
});

const DeauthorizeRespSchema = Schema.Struct({
  ok: Schema.Boolean,
});

const DeletionStatusGetSchema = Schema.Struct({
  accounts_disconnected: Schema.optional(Schema.Finite),
  completed_at: Schema.optional(Schema.NullOr(Schema.String)),
  confirmation_code: Schema.optional(Schema.String),
  ok: Schema.Boolean,
  provider: Schema.optional(Schema.String),
  received_at: Schema.optional(Schema.String),
  status: Schema.String,
  url: Schema.optional(Schema.String),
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
      name: "OAuth Readiness Owner",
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
        name: "OAuth Readiness WS",
        ownerId,
        slug: `ws-${tokenPrefix}`,
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      { headers: Headers.fromInput({ authorization: `Bearer ${tokenPrefix}_person` }) },
    );
  });

describe("OAuth production readiness: scopes, LinkedIn split, API versions, and Meta/Threads data deletion", () => {
  it.live(
    "issues production scopes for X (media.write), TikTok (user.info.profile + video.upload), and aligns Meta OAuth URLs to Graph API v27.0",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_oauth_scopes");
          const ownerId = UserId.make("usr_oauth_scopes");
          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              metaAppId: Option.some("meta_app_1"),
              metaAppSecret: Option.some(Redacted.make("meta_secret_1")),
              tiktokClientKey: Option.some("tt_key_1"),
              tiktokClientSecret: Option.some(Redacted.make("tt_secret_1")),
              xClientId: Option.some("x_client_1"),
              xClientSecret: Option.some(Redacted.make("x_secret_1")),
              youtubeClientId: Option.some("yt_client_1"),
              youtubeClientSecret: Option.some(Redacted.make("yt_secret_1")),
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "scopes");
            yield* runtime.control.drain;

            const ownerAuth = {
              authorization: "Bearer scopes_owner",
              "content-type": "application/json",
            };

            // X includes media.write for /2/media/upload*
            const xRes = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(xRes.status).toBe(200);
            const xStart = yield* readJsonAs(xRes, StartRespSchema);
            const xUrl = new URL(xStart.authorizationUrl);
            expect(xUrl.searchParams.get("scope")).toBe(
              "tweet.read tweet.write users.read media.write offline.access",
            );
            expect(xUrl.searchParams.get("code_challenge_method")).toBe("S256");

            // TikTok Login Kit for Web uses confidential flow (client_key + client_secret + state, no Base64URL PKCE)
            const ttRes = yield* req(`/api/oauth/${wsId}/social/tiktok/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(ttRes.status).toBe(200);
            const ttStart = yield* readJsonAs(ttRes, StartRespSchema);
            const ttUrl = new URL(ttStart.authorizationUrl);
            expect(ttUrl.searchParams.get("client_key")).toBe("tt_key_1");
            expect(ttUrl.searchParams.get("scope")).toBe(
              "user.info.basic,user.info.profile,video.publish,video.upload,video.list",
            );
            expect(ttUrl.searchParams.get("code_challenge_method")).toBeNull();

            // Facebook, Instagram, and Meta Ads OAuth URLs match @distilled.cloud/meta-business version (v27.0)
            for (const path of [
              `/api/oauth/${wsId}/social/facebook/start`,
              `/api/oauth/${wsId}/social/instagram/start`,
              `/api/oauth/${wsId}/ads/meta/start`,
            ]) {
              const response = yield* req(path, {
                body: "{}",
                headers: ownerAuth,
                method: "POST",
              });
              expect(response.status).toBe(200);
              const started = yield* readJsonAs(response, StartRespSchema);
              const authUrl = new URL(started.authorizationUrl);
              expect(authUrl.protocol).toBe("https:");
              expect(authUrl.hostname).toBe("www.facebook.com");
              expect(authUrl.pathname).toBe(`/${DISTILLED_META_VERSION}/dialog/oauth`);
              if (path.includes("/social/facebook/")) {
                const fbScopes = authUrl.searchParams.get("scope") ?? "";
                expect(fbScopes).toBe(
                  "pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,read_insights",
                );
                expect(fbScopes).not.toContain("pages_read_user_engagement");
              }
              if (path.includes("/social/instagram/")) {
                expect(authUrl.searchParams.get("scope")).toBe(
                  "instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_insights,pages_show_list,pages_read_engagement",
                );
              }
              if (path.includes("/ads/meta/")) {
                expect(authUrl.searchParams.get("scope")).toBe(
                  "ads_read,ads_management,pages_show_list,pages_read_engagement,pages_manage_ads",
                );
              }
            }

            // Default YOUTUBE_FIRST_COMMENT_ENABLED=false omits youtube.force-ssl
            const ytRes = yield* req(`/api/oauth/${wsId}/social/youtube/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(ytRes.status).toBe(200);
            const ytStart = yield* readJsonAs(ytRes, StartRespSchema);
            const ytUrl = new URL(ytStart.authorizationUrl);
            expect(ytUrl.hostname).toBe("accounts.google.com");
            expect(ytUrl.searchParams.get("scope")).toBe(
              "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
            );

            // /api/oauth/providers reports firstCommentEnabled=false by default
            const defaultProvidersRes = yield* req("/api/oauth/providers");
            expect(defaultProvidersRes.status).toBe(200);
            const defaultProviders = yield* readJsonAs(defaultProvidersRes, ProvidersRespSchema);
            expect(defaultProviders.social.youtube.configured).toBe(true);
            expect(defaultProviders.social.youtube.firstCommentEnabled).toBe(false);

            // Mismatched loginKind for another platform fails closed with 400
            const badKindRes = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: JSON.stringify({ loginKind: "linkedinPage" }),
              headers: ownerAuth,
              method: "POST",
            });
            expect(badKindRes.status).toBe(400);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "gates youtube.force-ssl behind YOUTUBE_FIRST_COMMENT_ENABLED across start URL, callback fallback without scope, and /api/oauth/providers",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsOff = WorkspaceId.make("ws_yt_gate_off");
          const ownerOff = UserId.make("usr_yt_gate_off");

          // 1. Flag OFF: start URL and callback fallback (when Google omits `scope`) must exclude youtube.force-ssl
          const offHarness = yield* makeHarness({
            config: {
              youtubeClientId: Option.some("yt_gate_cid"),
              youtubeClientSecret: Option.some(Redacted.make("yt_gate_sec")),
              youtubeFirstCommentEnabled: false,
            },
            onOutbound: (outboundReq) => {
              if (outboundReq.url === "https://oauth2.googleapis.com/token") {
                // Intentionally omit `scope` to exercise callback fallback
                return {
                  body: JSON.stringify({
                    access_token: "yt_access_no_scope",
                    expires_in: 3600,
                    refresh_token: "yt_refresh_no_scope",
                  }),
                  status: 200,
                };
              }
              if (outboundReq.url.startsWith("https://www.googleapis.com/youtube/v3/channels")) {
                return {
                  body: JSON.stringify({
                    items: [
                      {
                        id: "UC_gate_off_01",
                        snippet: { customUrl: "@northstaryt", title: "Northstar YT" },
                      },
                    ],
                  }),
                  status: 200,
                };
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsOff, ownerOff, "ytgateoff");
            yield* offHarness.runtime.control.drain;

            const providersOffRes = yield* offHarness.req("/api/oauth/providers");
            expect(providersOffRes.status).toBe(200);
            const providersOff = yield* readJsonAs(providersOffRes, ProvidersRespSchema);
            expect(providersOff.social.youtube.firstCommentEnabled).toBe(false);

            const ownerAuth = {
              authorization: "Bearer ytgateoff_owner",
              "content-type": "application/json",
            };
            const startOffRes = yield* offHarness.req(`/api/oauth/${wsOff}/social/youtube/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(startOffRes.status).toBe(200);
            const startOff = yield* readJsonAs(startOffRes, StartRespSchema);
            const startOffUrl = new URL(startOff.authorizationUrl);
            expect(startOffUrl.searchParams.get("scope")).toBe(
              "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
            );

            const stateCookie = (startOffRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const cbRes = yield* offHarness.req(
              `/api/oauth/social/youtube/callback?code=yt_code_1&state=${encodeURIComponent(startOff.state)}`,
              { headers: { cookie: stateCookie } },
            );
            expect(cbRes.status).toBe(302);
            const location = new URL(cbRes.headers.get("location") ?? "https://app.peal.social");
            const accountId = location.searchParams.get("accountId") ?? "";
            expect(accountId).toMatch(/^soc_youtube_/u);

            const vault = yield* TokenVault;
            const stored = yield* vault.getSocialCredential(accountId);
            expect(stored.scopes).toBe(
              "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
            );
            expect(stored.scopes).not.toContain("youtube.force-ssl");
            expect(canPostFirstComment("youtube", stored.scopes)).toBe(false);
          }).pipe(Effect.provide(offHarness.sharedLayer));

          // 2. Flag ON: start URL includes youtube.force-ssl and /api/oauth/providers reports firstCommentEnabled=true
          const wsOn = WorkspaceId.make("ws_yt_gate_on");
          const ownerOn = UserId.make("usr_yt_gate_on");
          const onHarness = yield* makeHarness({
            config: {
              youtubeClientId: Option.some("yt_gate_cid"),
              youtubeClientSecret: Option.some(Redacted.make("yt_gate_sec")),
              youtubeFirstCommentEnabled: true,
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsOn, ownerOn, "ytgateon");
            yield* onHarness.runtime.control.drain;

            const providersOnRes = yield* onHarness.req("/api/oauth/providers");
            expect(providersOnRes.status).toBe(200);
            const providersOn = yield* readJsonAs(providersOnRes, ProvidersRespSchema);
            expect(providersOn.social.youtube.firstCommentEnabled).toBe(true);

            const startOnRes = yield* onHarness.req(`/api/oauth/${wsOn}/social/youtube/start`, {
              body: "{}",
              headers: {
                authorization: "Bearer ytgateon_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(startOnRes.status).toBe(200);
            const startOn = yield* readJsonAs(startOnRes, StartRespSchema);
            const startOnUrl = new URL(startOn.authorizationUrl);
            expect(startOnUrl.searchParams.get("scope")).toBe(
              "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl",
            );
          }).pipe(Effect.provide(onHarness.sharedLayer));
        }),
      ),
  );

  it.effect("signs in to TikTok through the address its app was approved with", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const approved = "https://app.peal.social/connect/tiktok/callback";
        const exchanged: string[] = [];
        const harness = yield* makeHarness({
          config: {
            tiktokClientKey: Option.some("tt_key"),
            tiktokClientSecret: Option.some(Redacted.make("tt_secret")),
            tiktokRedirectUri: Option.some(approved),
          },
          onOutbound: (request) => {
            if (request.url.endsWith("/v2/oauth/token/")) {
              const form = new URLSearchParams(decodeRequestBody(request));
              exchanged.push(form.get("redirect_uri") ?? "");
              return {
                body: JSON.stringify({
                  access_token: "tt_token",
                  expires_in: 86_400,
                  open_id: "o1",
                }),
                status: 200,
              };
            }
            return {
              body: JSON.stringify({
                data: { user: { display_name: "Northstar", open_id: "o1", username: "northstar" } },
              }),
              status: 200,
            };
          },
        });

        yield* Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_tt_approved");
          yield* seedOwnerWorkspace(workspaceId, UserId.make("usr_tt_approved"), "ttapproved");
          yield* harness.runtime.control.drain;
          const started = yield* harness.req(`/api/oauth/${workspaceId}/social/tiktok/start`, {
            body: "{}",
            headers: {
              authorization: "Bearer ttapproved_owner",
              "content-type": "application/json",
            },
            method: "POST",
          });
          const { authorizationUrl, state } = yield* readJsonAs(started, StartRespSchema);
          expect(new URL(authorizationUrl).searchParams.get("redirect_uri")).toBe(approved);

          // TikTok returns to the approved address, which passes everything on to the usual one.
          const query = `?code=tt_code&state=${encodeURIComponent(state)}`;
          const returned = yield* harness.req(`/connect/tiktok/callback${query}`);
          expect(returned.status).toBe(302);
          expect(returned.headers.get("location")).toBe(
            `https://api.peal.social/api/oauth/social/tiktok/callback${query}`,
          );

          const cookie = (started.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
          const finished = yield* harness.req(`/api/oauth/social/tiktok/callback${query}`, {
            headers: { cookie },
          });
          expect(finished.headers.get("location")).toContain("connected=tiktok");
          expect(exchanged).toEqual([approved]);
        }).pipe(Effect.provide(harness.sharedLayer));
      }),
    ),
  );

  it("checks canPostFirstComment whole-token scopes across platforms and separators", () => {
    // Facebook requires exact pages_manage_engagement token
    expect(
      canPostFirstComment(
        "facebook",
        "pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,pages_read_user_content",
      ),
    ).toBe(true);
    expect(canPostFirstComment("facebook", "pages_show_list pages_manage_engagement")).toBe(true);
    expect(canPostFirstComment("facebook", "pages_show_list,  pages_manage_engagement\t")).toBe(
      true,
    );
    expect(
      canPostFirstComment("facebook", "pages_show_list,pages_read_engagement,pages_manage_posts"),
    ).toBe(false);
    expect(canPostFirstComment("facebook", "pages_manage_engagement_extra")).toBe(false);
    expect(canPostFirstComment("facebook", "")).toBe(false);

    // YouTube requires exact youtube.force-ssl URL token
    expect(
      canPostFirstComment(
        "youtube",
        "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl",
      ),
    ).toBe(true);
    expect(
      canPostFirstComment(
        "youtube",
        "https://www.googleapis.com/auth/youtube.upload,https://www.googleapis.com/auth/youtube.force-ssl",
      ),
    ).toBe(true);
    expect(
      canPostFirstComment(
        "youtube",
        "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
      ),
    ).toBe(false);
    expect(
      canPostFirstComment("youtube", "https://www.googleapis.com/auth/youtube.force-ssl.readonly"),
    ).toBe(false);
    expect(canPostFirstComment("youtube", "youtube.force-ssl")).toBe(false);
    expect(canPostFirstComment("youtube", "")).toBe(false);

    // Instagram requires exact instagram_manage_comments token
    expect(canPostFirstComment("instagram", "instagram_basic,instagram_manage_comments")).toBe(
      true,
    );
    expect(canPostFirstComment("instagram", "instagram_basic,instagram_content_publish")).toBe(
      false,
    );
    expect(canPostFirstComment("instagram", "")).toBe(false);

    // All other platforms are not gated by this helper
    for (const platform of ["linkedin", "x", "bluesky", "threads", "tiktok"] as const) {
      expect(canPostFirstComment(platform, "")).toBe(true);
      expect(canPostFirstComment(platform, "publish")).toBe(true);
    }
  });

  it.live(
    "splits LinkedIn Personal Profile vs Company Page OAuth scopes, dedicated app credentials, organizationAcls resolution, and token refresh",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_li_split");
          const ownerId = UserId.make("usr_li_split");
          const outboundCalls = yield* Ref.make<
            readonly {
              readonly body: string;
              readonly linkedinVersion: string | undefined;
              readonly restliVersion: string | undefined;
              readonly url: string;
            }[]
          >([]);

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              linkedinClientId: Option.some("li_personal_cid"),
              linkedinClientSecret: Option.some(Redacted.make("li_personal_sec")),
              linkedinPagesClientId: Option.some("li_pages_cid"),
              linkedinPagesClientSecret: Option.some(Redacted.make("li_pages_sec")),
            },
            onOutbound: (outboundReq) =>
              Effect.gen(function* () {
                const body = decodeRequestBody(outboundReq);
                yield* Ref.update(outboundCalls, (items) => [
                  ...items,
                  {
                    body,
                    linkedinVersion: outboundReq.headers["linkedin-version"],
                    restliVersion: outboundReq.headers["x-restli-protocol-version"],
                    url: outboundReq.url,
                  },
                ]);

                if (outboundReq.url === "https://www.linkedin.com/oauth/v2/accessToken") {
                  const params = new URLSearchParams(body);
                  if (params.get("grant_type") === "refresh_token") {
                    const clientId = params.get("client_id") ?? "";
                    return {
                      body: JSON.stringify({
                        access_token: `refreshed_for_${clientId}`,
                        expires_in: 5_184_000,
                        refresh_token: `new_refresh_for_${clientId}`,
                      }),
                      status: 200,
                    };
                  }

                  const code = params.get("code");
                  if (code === "code_personal") {
                    return {
                      body: JSON.stringify({
                        access_token: "li_personal_access",
                        expires_in: 5_184_000,
                        refresh_token: "li_personal_refresh",
                        scope: LINKEDIN_PROFILE_SCOPES,
                      }),
                      status: 200,
                    };
                  }
                  return {
                    body: JSON.stringify({
                      access_token: "li_page_access",
                      expires_in: 5_184_000,
                      refresh_token: "li_page_refresh",
                      scope: LINKEDIN_PAGE_SCOPES,
                    }),
                    status: 200,
                  };
                }

                if (outboundReq.url === "https://api.linkedin.com/v2/userinfo") {
                  return {
                    body: JSON.stringify({ name: "Ada Lovelace", sub: "member_42" }),
                    status: 200,
                  };
                }

                if (
                  outboundReq.url.startsWith(
                    "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee",
                  )
                ) {
                  return {
                    body: JSON.stringify({
                      elements: [
                        {
                          organization: "urn:li:organization:987654",
                          role: "ADMINISTRATOR",
                          state: "APPROVED",
                        },
                      ],
                    }),
                    status: 200,
                  };
                }

                if (outboundReq.url === "https://api.linkedin.com/rest/organizations/987654") {
                  return {
                    body: JSON.stringify({
                      id: 987654,
                      localizedName: "Peal Labs",
                      vanityName: "peal-labs",
                    }),
                    status: 200,
                  };
                }

                return { body: "{}", status: 404 };
              }),
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "lisplit");
            yield* runtime.control.drain;

            const providersRes = yield* req("/api/oauth/providers");
            expect(providersRes.status).toBe(200);
            const providers = yield* readJsonAs(providersRes, ProvidersRespSchema);
            expect(providers.social.linkedin.configured).toBe(true);
            expect(providers.social.linkedin.profileConfigured).toBe(true);
            expect(providers.social.linkedin.pagesConfigured).toBe(true);

            const ownerAuth = {
              authorization: "Bearer lisplit_owner",
              "content-type": "application/json",
            };

            // 1. Default LinkedIn flow requests ONLY personal profile scopes & personal app client_id
            const personalStartRes = yield* req(`/api/oauth/${wsId}/social/linkedin/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(personalStartRes.status).toBe(200);
            const personalStart = yield* readJsonAs(personalStartRes, StartRespSchema);
            const personalAuthUrl = new URL(personalStart.authorizationUrl);
            expect(personalAuthUrl.searchParams.get("client_id")).toBe("li_personal_cid");
            expect(personalAuthUrl.searchParams.get("scope")).toBe(
              "openid profile w_member_social",
            );
            expect(personalAuthUrl.searchParams.get("scope")).not.toContain("organization");

            const personalCookie =
              (personalStartRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const personalCbRes = yield* req(
              `/api/oauth/social/linkedin/callback?code=code_personal&state=${encodeURIComponent(personalStart.state)}`,
              { headers: { cookie: personalCookie } },
            );
            expect(personalCbRes.status).toBe(302);
            const personalLocation = new URL(
              personalCbRes.headers.get("location") ?? "https://app.peal.social",
            );
            const personalAccountId = personalLocation.searchParams.get("accountId") ?? "";
            expect(personalAccountId).toMatch(/^soc_linkedin_/u);

            // 2. linkedinPage flow uses dedicated LINKEDIN_PAGES_CLIENT_ID and Community Management API scopes (no openid)
            const pageStartRes = yield* req(`/api/oauth/${wsId}/social/linkedin/start`, {
              body: JSON.stringify({ loginKind: "linkedinPage" }),
              headers: ownerAuth,
              method: "POST",
            });
            expect(pageStartRes.status).toBe(200);
            const pageStart = yield* readJsonAs(pageStartRes, StartRespSchema);
            const pageAuthUrl = new URL(pageStart.authorizationUrl);
            expect(pageAuthUrl.searchParams.get("client_id")).toBe("li_pages_cid");
            expect(pageAuthUrl.searchParams.get("scope")).toBe(
              "rw_organization_admin r_organization_social w_organization_social",
            );
            expect(pageAuthUrl.searchParams.get("scope")).not.toContain("openid");

            const pageCookie = (pageStartRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const pageCbRes = yield* req(
              `/api/oauth/social/linkedin/callback?code=code_page&state=${encodeURIComponent(pageStart.state)}`,
              { headers: { cookie: pageCookie } },
            );
            expect(pageCbRes.status).toBe(302);
            const pageLocation = new URL(
              pageCbRes.headers.get("location") ?? "https://app.peal.social",
            );
            const pageAccountId = pageLocation.searchParams.get("accountId") ?? "";
            expect(pageAccountId).toMatch(/^soc_linkedin_/u);

            yield* runtime.control.drain;

            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const connectionsView = yield* peal.WorkspaceConnections.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer lisplit_owner" }),
            });

            const personalDomain = connectionsView?.connections[personalAccountId];
            expect(personalDomain?.displayName).toBe("Ada Lovelace");
            expect(personalDomain?.platform).toBe("linkedin");
            expect(personalDomain?.status).toBe("active");

            const pageDomain = connectionsView?.connections[pageAccountId];
            expect(pageDomain?.displayName).toBe("Peal Labs");
            expect(pageDomain?.handle).toBe("@peal-labs");
            expect(pageDomain?.platform).toBe("linkedin");
            expect(pageDomain?.status).toBe("active");

            // Verify token exchange & LinkedIn REST version headers
            const callsAfterConnect = yield* Ref.get(outboundCalls);
            const tokenExchangeCalls = callsAfterConnect.filter(
              (call) => call.url === "https://www.linkedin.com/oauth/v2/accessToken",
            );
            expect(tokenExchangeCalls[0]?.body).toContain("client_id=li_personal_cid");
            expect(tokenExchangeCalls[0]?.body).toContain("client_secret=li_personal_sec");
            expect(tokenExchangeCalls[1]?.body).toContain("client_id=li_pages_cid");
            expect(tokenExchangeCalls[1]?.body).toContain("client_secret=li_pages_sec");

            const aclCall = callsAfterConnect.find((call) =>
              call.url.includes("/rest/organizationAcls?q=roleAssignee"),
            );
            expect(aclCall?.linkedinVersion).toBe(DISTILLED_LINKEDIN_VERSION);
            expect(aclCall?.restliVersion).toBe("2.0.0");

            // 3. Vault stores urn:li:person:... vs urn:li:organization:... and token refresh routes each to its own app
            const storedPersonal = yield* vault.getSocialCredential(personalAccountId);
            const storedPage = yield* vault.getSocialCredential(pageAccountId);
            expect(storedPersonal.credentials.externalAccountId).toBe("urn:li:person:member_42");
            expect(storedPersonal.scopes).toBe(LINKEDIN_PROFILE_SCOPES);
            expect(storedPage.credentials.externalAccountId).toBe("urn:li:organization:987654");
            expect(storedPage.scopes).toBe(LINKEDIN_PAGE_SCOPES);

            const canRefreshPersonal = yield* canAutoRefreshSocialToken(storedPersonal, Date.now());
            const canRefreshPage = yield* canAutoRefreshSocialToken(storedPage, Date.now());
            expect(canRefreshPersonal).toBe(true);
            expect(canRefreshPage).toBe(true);

            const refreshedPersonal = yield* refreshSocialOAuthToken(storedPersonal);
            expect(Redacted.value(refreshedPersonal.accessToken)).toBe(
              "refreshed_for_li_personal_cid",
            );

            const refreshedPage = yield* refreshSocialOAuthToken(storedPage);
            expect(Redacted.value(refreshedPage.accessToken)).toBe("refreshed_for_li_pages_cid");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.effect(
    "fails closed for linkedinPage when LINKEDIN_PAGES_* is unset (separate app required) and when no administered org is returned",
    () =>
      Effect.gen(function* () {
        const fakeEmptyOrgHttp = PublicHttpFake((request) => {
          if (request.url.includes("/rest/organizationAcls")) {
            return { body: JSON.stringify({ elements: [] }), status: 200 };
          }
          return { body: "{}", status: 404 };
        });

        const config = ServerConfigTest({
          linkedinClientId: Option.some("li_shared_cid"),
          linkedinClientSecret: Option.some(Redacted.make("li_shared_sec")),
          linkedinPagesClientId: Option.none(),
          linkedinPagesClientSecret: Option.none(),
        });

        const layer = Layer.mergeAll(
          config,
          fakeEmptyOrgHttp,
          TokenVaultLive.pipe(Layer.provide(Layer.mergeAll(config, OperationalStoreMemory))),
        );

        yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;

          const error = yield* resolveSocialProfiles(
            publicHttp,
            "linkedin",
            "tok_page",
            {},
            "linkedinPage",
          ).pipe(Effect.flip);
          expect(error.code).toBe("no_linkedin_organization");

          // Must NOT fall back to LINKEDIN_CLIENT_ID when refreshing an organization token.
          const refreshErr = yield* refreshSocialOAuthToken({
            accountRefId: "soc_li_org_fallback",
            credentials: {
              accessToken: Redacted.make("old_tok"),
              externalAccountId: "urn:li:organization:555111",
              handle: "@fallbackorg",
            },
            expiresAtMs: Date.now() + 60_000,
            platform: "linkedin",
            refreshToken: Redacted.make("org_refresh_tok"),
            scopes: LINKEDIN_PAGE_SCOPES,
            workspaceId: "ws_fallback",
            xAnalyticsOptIn: false,
          }).pipe(Effect.flip);
          expect(refreshErr.code).toBe("unconfigured_credentials");
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "verifies Meta & Threads signed_request HMAC-SHA256 callbacks, revokes/marks only matching credentials, and fails closed on invalid requests",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsTarget = WorkspaceId.make("ws_meta_del_target");
          const wsOther = WorkspaceId.make("ws_meta_del_other");
          const ownerTarget = UserId.make("usr_meta_del_target");
          const ownerOther = UserId.make("usr_meta_del_other");
          const metaSecret = "meta_app_secret_super_strong_value";
          const threadsSecret = "threads_app_secret_distinct_value";

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              metaAppId: Option.some("meta_app_id"),
              metaAppSecret: Option.some(Redacted.make(metaSecret)),
              threadsAppId: Option.some("threads_app_id"),
              threadsAppSecret: Option.some(Redacted.make(threadsSecret)),
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsTarget, ownerTarget, "metatarget");
            yield* seedOwnerWorkspace(wsOther, ownerOther, "metaother");
            yield* runtime.control.drain;

            const auth = yield* AuthService;
            const vault = yield* TokenVault;
            const store = yield* OperationalStore;
            const peal = yield* PealApi.Client;
            const sysHeaders = yield* auth.internalSystemHeaders("test-seed");

            // Seed target Facebook, target Meta Ads, target Threads, and an UNRELATED workspace's Facebook account
            const fbTargetId = SocialAccountId.make("soc_facebook_target");
            const fbOtherId = SocialAccountId.make("soc_facebook_other");
            const metaAdTargetId = AdAccountId.make("ad_meta_target");
            const threadsTargetId = SocialAccountId.make("soc_threads_target");
            const fbDeauthId = SocialAccountId.make("soc_facebook_deauth");

            for (const item of [
              {
                extId: "meta_uid_100",
                handle: "@targetfb",
                id: fbTargetId,
                platform: "facebook" as const,
                ws: wsTarget,
              },
              {
                extId: "meta_uid_other_999",
                handle: "@otherfb",
                id: fbOtherId,
                platform: "facebook" as const,
                ws: wsOther,
              },
              {
                extId: "threads_uid_200",
                handle: "@targetthreads",
                id: threadsTargetId,
                platform: "threads" as const,
                ws: wsTarget,
              },
              {
                extId: "meta_uid_deauth_300",
                handle: "@deauthfb",
                id: fbDeauthId,
                platform: "facebook" as const,
                ws: wsTarget,
              },
            ]) {
              yield* vault.storeSocialCredential({
                accountRefId: item.id,
                credentials: {
                  accessToken: Redacted.make(`tok_${item.id}`),
                  externalAccountId: item.extId,
                  handle: item.handle,
                },
                expiresAtMs: null,
                platform: item.platform,
                providerUserId: item.extId,
                refreshToken: Redacted.make(`ref_${item.id}`),
                scopes: "pages_manage_posts",
                workspaceId: item.ws,
                xAnalyticsOptIn: false,
              });
              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: item.handle,
                  externalAccountId: item.extId,
                  handle: item.handle,
                  loginKind: null,
                  platform: item.platform,
                  socialAccountId: item.id,
                  tokenExpiresAt: null,
                  vaultRef: `vault:${item.ws}:${item.id}`,
                  workspaceId: item.ws,
                }),
                { headers: sysHeaders },
              );
            }

            yield* vault.storeAdCredential({
              accountRefId: metaAdTargetId,
              credentials: {
                accessToken: Redacted.make("tok_ad_meta"),
                externalAccountId: "meta_uid_100",
              },
              expiresAtMs: null,
              network: "meta",
              providerUserId: "meta_uid_100",
              refreshToken: Redacted.make("ref_ad_meta"),
              workspaceId: wsTarget,
            });
            yield* peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId: metaAdTargetId,
                defaultAttributionWindow: "1d_view_7d_click",
                displayName: "Target Meta Ads",
                externalAccountId: "meta_uid_100",
                network: "meta",
                vaultRef: `vault:${wsTarget}:${metaAdTargetId}`,
                workspaceId: wsTarget,
              }),
              { headers: sysHeaders },
            );
            yield* runtime.control.drain;

            // 1. GET endpoints without ?code return 200 ready (Meta URL validator safe),
            //    while unknown confirmation codes return 404 not_found instead of false receipt.
            const getFbReadyRes = yield* req("/api/data-deletion/facebook");
            expect(getFbReadyRes.status).toBe(200);
            const getFbReady = yield* readJsonAs(getFbReadyRes, DeletionStatusGetSchema);
            expect(getFbReady.ok).toBe(true);
            expect(getFbReady.status).toBe("ready");
            expect(getFbReady.url).toBe("https://peal.social/legal/data-deletion");

            const getFbUnknownRes = yield* req("/api/data-deletion/facebook?code=del_fb_check123");
            expect(getFbUnknownRes.status).toBe(404);
            const getFbUnknown = yield* readJsonAs(getFbUnknownRes, DeletionStatusGetSchema);
            expect(getFbUnknown.ok).toBe(false);
            expect(getFbUnknown.status).toBe("not_found");
            expect(getFbUnknown.confirmation_code).toBe("del_fb_check123");

            const getThreadsRes = yield* req("/api/data-deletion/threads");
            expect(getThreadsRes.status).toBe(200);
            const getThreads = yield* readJsonAs(getThreadsRes, DeletionStatusGetSchema);
            expect(getThreads.ok).toBe(true);
            expect(getThreads.status).toBe("ready");
            expect(getThreads.url).toBe("https://peal.social/legal/data-deletion");

            const fbDeauthGetRes = yield* req("/api/data-deletion/facebook/deauthorize");
            const threadsDeauthGetRes = yield* req("/api/data-deletion/threads/deauthorize");
            expect(fbDeauthGetRes.status).toBe(200);
            expect(threadsDeauthGetRes.status).toBe(200);

            // 2. Fail-closed checks: missing body, bad signature, tampered payload, unsupported algorithm
            const missingRes = yield* req("/api/data-deletion/facebook", {
              body: "",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            });
            expect(missingRes.status).toBe(400);

            const wrongSecretSig = yield* signMetaSignedRequest(
              { issued_at: 1_797_000_000, user_id: "meta_uid_100" },
              "wrong_secret",
            );
            const badSigRes = yield* req("/api/data-deletion/facebook", {
              body: new URLSearchParams({ signed_request: wrongSecretSig }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            });
            expect(badSigRes.status).toBe(401);

            const badAlgoSig = yield* signMetaSignedRequest(
              { algorithm: "MD5", user_id: "meta_uid_100" },
              metaSecret,
            );
            const badAlgoRes = yield* req("/api/data-deletion/facebook", {
              body: JSON.stringify({ signed_request: badAlgoSig }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(badAlgoRes.status).toBe(400);

            // Threads endpoint rejects META_APP_SECRET signature when distinct THREADS_APP_SECRET is configured
            const metaSignedForThreads = yield* signMetaSignedRequest(
              { user_id: "threads_uid_200" },
              metaSecret,
            );
            const wrongThreadsSecretRes = yield* req("/api/data-deletion/threads", {
              body: JSON.stringify({ signed_request: metaSignedForThreads }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(wrongThreadsSecretRes.status).toBe(401);

            // 3. Valid Facebook data deletion (form-urlencoded) revokes target FB + Meta Ads, isolates other tenant
            const validFbDel = yield* signMetaSignedRequest(
              { issued_at: 1_797_000_100, user_id: "meta_uid_100" },
              metaSecret,
            );
            const fbDelRes = yield* req("/api/data-deletion/facebook", {
              body: new URLSearchParams({ signed_request: validFbDel }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            });
            expect(fbDelRes.status).toBe(200);
            const fbDel = yield* readJsonAs(fbDelRes, DeletionRespSchema);
            expect(fbDel.confirmation_code).toMatch(/^delfb[0-9a-f]{24}$/u);
            expect(fbDel.url).toBe(
              `https://peal.social/legal/data-deletion?code=${fbDel.confirmation_code}`,
            );

            yield* runtime.control.drain;

            // Target credentials purged & disconnected; other workspace's FB credential untouched!
            const fbTargetTokenAfter = yield* store.getEncryptedToken(fbTargetId);
            const metaAdTargetTokenAfter = yield* store.getEncryptedToken(metaAdTargetId);
            const fbOtherTokenAfter = yield* store.getEncryptedToken(fbOtherId);
            expect(fbTargetTokenAfter).toBeNull();
            expect(metaAdTargetTokenAfter).toBeNull();
            expect(fbOtherTokenAfter).not.toBeNull();

            const targetConns = yield* peal.WorkspaceConnections.get(wsTarget, {
              headers: Headers.fromInput({ authorization: "Bearer metatarget_owner" }),
            });
            expect(targetConns?.connections[fbTargetId]).toBeUndefined();

            const targetAds = yield* peal.WorkspaceAds.get(wsTarget, {
              headers: Headers.fromInput({ authorization: "Bearer metatarget_owner" }),
            });
            expect(targetAds?.accounts[metaAdTargetId]?.status).toBe("disconnected");

            const otherConns = yield* peal.WorkspaceConnections.get(wsOther, {
              headers: Headers.fromInput({ authorization: "Bearer metaother_owner" }),
            });
            expect(otherConns?.connections[fbOtherId]?.status).toBe("active");

            // 4. Valid Facebook deauthorize marks social account needsReconnect & purges token
            const validFbDeauth = yield* signMetaSignedRequest(
              { user_id: "meta_uid_deauth_300" },
              metaSecret,
            );
            const fbDeauthRes = yield* req("/api/data-deletion/facebook/deauthorize", {
              body: JSON.stringify({ signed_request: validFbDeauth }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(fbDeauthRes.status).toBe(200);
            const fbDeauthBody = yield* readJsonAs(fbDeauthRes, DeauthorizeRespSchema);
            expect(fbDeauthBody.ok).toBe(true);
            yield* runtime.control.drain;

            const fbDeauthTokenAfter = yield* store.getEncryptedToken(fbDeauthId);
            expect(fbDeauthTokenAfter).toBeNull();
            const afterDeauthConns = yield* peal.WorkspaceConnections.get(wsTarget, {
              headers: Headers.fromInput({ authorization: "Bearer metatarget_owner" }),
            });
            expect(afterDeauthConns?.connections[fbDeauthId]?.status).toBe("needsReconnect");

            // 4b. Deauthorize audit event must never store raw ASID, and a subsequent Data Deletion
            //     callback for the same user MUST still disconnect the previously deauthorized account.
            const deauthAuditEvents = yield* store.listAuditEvents(wsTarget);
            const deauthEvent = deauthAuditEvents.find(
              (evt) => evt.action === "compliance.meta.deauthorized" && evt.targetId === fbDeauthId,
            );
            expect(deauthEvent).toBeDefined();
            expect(deauthEvent?.metadataJson).not.toContain("meta_uid_deauth_300");

            const followUpDelReq = yield* signMetaSignedRequest(
              { user_id: "meta_uid_deauth_300" },
              metaSecret,
            );
            const followUpDelRes = yield* req("/api/data-deletion/facebook", {
              body: JSON.stringify({ signed_request: followUpDelReq }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(followUpDelRes.status).toBe(200);
            yield* runtime.control.drain;

            const afterFollowUpDelConns = yield* peal.WorkspaceConnections.get(wsTarget, {
              headers: Headers.fromInput({ authorization: "Bearer metatarget_owner" }),
            });
            expect(afterFollowUpDelConns?.connections[fbDeauthId]).toBeUndefined();

            // 5. Valid Threads data deletion (JSON) with THREADS_APP_SECRET revokes matching Threads account
            const validThreadsDel = yield* signMetaSignedRequest(
              { user_id: "threads_uid_200" },
              threadsSecret,
            );
            const threadsDelRes = yield* req("/api/data-deletion/threads", {
              body: JSON.stringify({ signed_request: validThreadsDel }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(threadsDelRes.status).toBe(200);
            const threadsDel = yield* readJsonAs(threadsDelRes, DeletionRespSchema);
            expect(threadsDel.confirmation_code).toMatch(/^delth[0-9a-f]{24}$/u);
            expect(threadsDel.url).toBe(
              `https://peal.social/legal/data-deletion?code=${threadsDel.confirmation_code}`,
            );
            yield* runtime.control.drain;

            const threadsTargetTokenAfter = yield* store.getEncryptedToken(threadsTargetId);
            expect(threadsTargetTokenAfter).toBeNull();
            const afterThreadsConns = yield* peal.WorkspaceConnections.get(wsTarget, {
              headers: Headers.fromInput({ authorization: "Bearer metatarget_owner" }),
            });
            expect(afterThreadsConns?.connections[threadsTargetId]).toBeUndefined();

            const auditEvents = yield* store.listAuditEvents(wsTarget);
            expect(
              auditEvents.some(
                (evt) =>
                  evt.action === "compliance.meta.data_deletion" && evt.targetId === fbTargetId,
              ),
            ).toBe(true);
            expect(
              auditEvents.some(
                (evt) =>
                  evt.action === "compliance.meta.deauthorized" && evt.targetId === fbDeauthId,
              ),
            ).toBe(true);
            expect(
              auditEvents.some(
                (evt) =>
                  evt.action === "compliance.threads.data_deletion" &&
                  evt.targetId === threadsTargetId,
              ),
            ).toBe(true);

            // 6. Unknown user_id still returns Meta-compliant 200 confirmation payload (Meta App Review probe)
            const unknownUserReq = yield* signMetaSignedRequest(
              { user_id: "meta_reviewer_probe_999" },
              metaSecret,
            );
            const probeRes = yield* req("/api/data-deletion/facebook", {
              body: new URLSearchParams({ signed_request: unknownUserReq }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            });
            expect(probeRes.status).toBe(200);
            const probeBody = yield* readJsonAs(probeRes, DeletionRespSchema);
            expect(probeBody.confirmation_code).toMatch(/^delfb/u);

            const probeStatusRes = yield* req(
              `/api/data-deletion/status?code=${encodeURIComponent(probeBody.confirmation_code)}`,
            );
            expect(probeStatusRes.status).toBe(200);
            const probeStatus = yield* readJsonAs(probeStatusRes, DeletionStatusGetSchema);
            expect(probeStatus.ok).toBe(true);
            expect(probeStatus.status).toBe("pending_purge");
            expect(probeStatus.accounts_disconnected).toBe(0);
            expect(probeStatus.completed_at).toBeNull();
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "fails closed with 401 when META_APP_SECRET or THREADS_APP_SECRET is unconfigured (no cross-app fallback)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // Case A: neither META_APP_SECRET nor THREADS_APP_SECRET configured -> 401 fail-closed
          const unconfigured = yield* makeHarness({
            config: {
              metaAppSecret: Option.none(),
              threadsAppSecret: Option.none(),
            },
          });

          const signedDummy = yield* signMetaSignedRequest({ user_id: "u_1" }, "any_secret");
          const uncfgFb = yield* unconfigured.req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signedDummy }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(uncfgFb.status).toBe(401);

          const uncfgThreads = yield* unconfigured.req("/api/data-deletion/threads/deauthorize", {
            body: JSON.stringify({ signed_request: signedDummy }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(uncfgThreads.status).toBe(401);

          // Case B: only META_APP_SECRET configured -> Threads MUST NOT fall back to META_APP_SECRET
          const fallbackSecret = "shared_meta_secret_for_threads_fallback";
          const fallbackHarness = yield* makeHarness({
            config: {
              appUrl: "https://staging-app.peal.social",
              metaAppSecret: Option.some(Redacted.make(fallbackSecret)),
              threadsAppSecret: Option.none(),
            },
          });

          const signedFallback = yield* signMetaSignedRequest(
            { user_id: "threads_u_fallback" },
            fallbackSecret,
          );
          const threadsFallbackRes = yield* fallbackHarness.req("/api/data-deletion/threads", {
            body: new URLSearchParams({ signed_request: signedFallback }).toString(),
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          });
          expect(threadsFallbackRes.status).toBe(401);

          // Direct helper verification: round-trip verify + staging/prod/self-hosted origin resolution
          const verified = yield* verifyMetaSignedRequest(signedFallback, fallbackSecret);
          expect(verified.userId).toBe("threads_u_fallback");
          expect(resolveDataDeletionSiteOrigin("https://app.peal.social")).toBe(
            "https://peal.social",
          );
          expect(resolveDataDeletionSiteOrigin("https://staging-app.peal.social")).toBe(
            "https://staging.peal.social",
          );
          expect(resolveDataDeletionSiteOrigin("https://social.mycompany.example")).toBe(
            "https://social.mycompany.example",
          );
        }),
      ),
  );

  it.live(
    "captures Meta Facebook ASID (/me?fields=id) on Facebook Page, Instagram Business, and Meta Ads OAuth connect, preserves it across token refresh, and deletes/deauthorizes all three on signed_request without touching other users",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsTarget = WorkspaceId.make("ws_meta_asid_target");
          const wsOther = WorkspaceId.make("ws_meta_asid_other");
          const ownerTarget = UserId.make("usr_meta_asid_target");
          const ownerOther = UserId.make("usr_meta_asid_other");
          const metaSecret = "meta_asid_app_secret_value";
          const threadsSecret = "threads_asid_app_secret_value";
          const meLookupAuthHeaders = yield* Ref.make<readonly (string | undefined)[]>([]);

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              metaAppId: Option.some("meta_asid_app"),
              metaAppSecret: Option.some(Redacted.make(metaSecret)),
              threadsAppId: Option.some("threads_asid_app"),
              threadsAppSecret: Option.some(Redacted.make(threadsSecret)),
            },
            onOutbound: (outboundReq) =>
              Effect.gen(function* () {
                const body = decodeRequestBody(outboundReq);
                const authHeader = outboundReq.headers["authorization"];

                if (
                  outboundReq.url ===
                  `https://graph.facebook.com/${DISTILLED_META_VERSION}/oauth/access_token`
                ) {
                  const params = new URLSearchParams(body);
                  if (params.get("grant_type") === "fb_exchange_token") {
                    const exch = params.get("fb_exchange_token") ?? "";
                    if (exch.startsWith("short_999")) {
                      return {
                        body: JSON.stringify({
                          access_token: "ll_user_999",
                          expires_in: 5_184_000,
                        }),
                        status: 200,
                      };
                    }
                    if (exch === "ll_user_999" || exch === "ll_user_999_rotated") {
                      return {
                        body: JSON.stringify({
                          access_token:
                            exch === "ll_user_999"
                              ? "ll_user_999_rotated"
                              : "ll_user_999_worker_rotated",
                          expires_in: 5_184_000,
                        }),
                        status: 200,
                      };
                    }
                    if (exch.startsWith("short_888")) {
                      return {
                        body: JSON.stringify({
                          access_token: "ll_user_888",
                          expires_in: 5_184_000,
                        }),
                        status: 200,
                      };
                    }
                  }

                  const code = params.get("code") ?? "";
                  return {
                    body: JSON.stringify({
                      access_token: code.includes("999") ? "short_999_tok" : "short_888_tok",
                      expires_in: 3600,
                    }),
                    status: 200,
                  };
                }

                if (
                  outboundReq.url ===
                  `https://graph.facebook.com/${DISTILLED_META_VERSION}/me?fields=id`
                ) {
                  yield* Ref.update(meLookupAuthHeaders, (items) => [...items, authHeader]);
                  if (authHeader === "Bearer ll_user_999") {
                    return { body: JSON.stringify({ id: "fb_user_999" }), status: 200 };
                  }
                  if (authHeader === "Bearer ll_user_888") {
                    return { body: JSON.stringify({ id: "fb_user_other_888" }), status: 200 };
                  }
                  return { body: "{}", status: 401 };
                }

                if (
                  outboundReq.url.startsWith(
                    `https://graph.facebook.com/${DISTILLED_META_VERSION}/me/accounts`,
                  )
                ) {
                  const isTarget =
                    authHeader === "Bearer ll_user_999" ||
                    authHeader === "Bearer ll_user_999_rotated";
                  return {
                    body: JSON.stringify({
                      data: isTarget
                        ? [
                            {
                              access_token:
                                authHeader === "Bearer ll_user_999_rotated"
                                  ? "page_tok_123_rotated"
                                  : "page_tok_123",
                              id: "page_123",
                              instagram_business_account: {
                                id: "ig_456",
                                name: "Target IG",
                                username: "targetig",
                              },
                              name: "Target Page",
                            },
                          ]
                        : [
                            {
                              access_token: "page_tok_other",
                              id: "page_other",
                              instagram_business_account: {
                                id: "ig_other",
                                name: "Other IG",
                                username: "otherig",
                              },
                              name: "Other Page",
                            },
                          ],
                    }),
                    status: 200,
                  };
                }

                if (
                  outboundReq.url.startsWith(
                    `https://graph.facebook.com/${DISTILLED_META_VERSION}/me/adaccounts`,
                  )
                ) {
                  const isTarget = authHeader === "Bearer ll_user_999";
                  return {
                    body: JSON.stringify({
                      data: isTarget
                        ? [{ account_id: "789", id: "act_789", name: "Target Meta Ads" }]
                        : [{ account_id: "888", id: "act_888", name: "Other Meta Ads" }],
                    }),
                    status: 200,
                  };
                }

                if (outboundReq.url === "https://graph.threads.net/oauth/access_token") {
                  return {
                    body: JSON.stringify({
                      access_token: "th_short_555",
                      expires_in: 3600,
                      user_id: "threads_user_555",
                    }),
                    status: 200,
                  };
                }

                if (outboundReq.url.startsWith("https://graph.threads.net/access_token")) {
                  return {
                    body: JSON.stringify({
                      access_token: "th_long_555",
                      expires_in: 5_184_000,
                    }),
                    status: 200,
                  };
                }

                if (outboundReq.url.startsWith("https://graph.threads.net/refresh_access_token")) {
                  return {
                    body: JSON.stringify({
                      access_token: "th_long_555_rotated",
                      expires_in: 5_184_000,
                    }),
                    status: 200,
                  };
                }

                if (outboundReq.url.startsWith("https://graph.threads.net/v1.0/me")) {
                  return {
                    body: JSON.stringify({
                      id: "threads_user_555",
                      name: "Target Threads",
                      username: "targetthreads",
                    }),
                    status: 200,
                  };
                }

                return { body: "{}", status: 404 };
              }),
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsTarget, ownerTarget, "asidtarget");
            yield* seedOwnerWorkspace(wsOther, ownerOther, "asidother");
            yield* runtime.control.drain;

            const connectViaOAuth = (input: {
              readonly bearer: string;
              readonly callbackPath: string;
              readonly code: string;
              readonly startPath: string;
            }) =>
              Effect.gen(function* () {
                const startRes = yield* req(input.startPath, {
                  body: "{}",
                  headers: {
                    authorization: `Bearer ${input.bearer}`,
                    "content-type": "application/json",
                  },
                  method: "POST",
                });
                expect(startRes.status).toBe(200);
                const started = yield* readJsonAs(startRes, StartRespSchema);
                const cookie = (startRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
                const cbRes = yield* req(
                  `${input.callbackPath}?code=${encodeURIComponent(input.code)}&state=${encodeURIComponent(started.state)}`,
                  { headers: { cookie } },
                );
                expect(cbRes.status).toBe(302);
                const location = new URL(
                  cbRes.headers.get("location") ?? "https://app.peal.social",
                );
                const accountId = location.searchParams.get("accountId") ?? "";
                expect(accountId.length).toBeGreaterThan(0);

                return accountId;
              });

            // Connect Facebook Page (page_123), Instagram Business (ig_456), Meta Ads (act_789), and Threads for fb_user_999
            const fb999Id = yield* connectViaOAuth({
              bearer: "asidtarget_owner",
              callbackPath: "/api/oauth/social/facebook/callback",
              code: "code_fb_999",
              startPath: `/api/oauth/${wsTarget}/social/facebook/start`,
            });
            const ig999Id = yield* connectViaOAuth({
              bearer: "asidtarget_owner",
              callbackPath: "/api/oauth/social/instagram/callback",
              code: "code_ig_999",
              startPath: `/api/oauth/${wsTarget}/social/instagram/start`,
            });
            const ad999Id = yield* connectViaOAuth({
              bearer: "asidtarget_owner",
              callbackPath: "/api/oauth/ads/meta/callback",
              code: "code_ad_999",
              startPath: `/api/oauth/${wsTarget}/ads/meta/start`,
            });
            const th555Id = yield* connectViaOAuth({
              bearer: "asidtarget_owner",
              callbackPath: "/api/oauth/social/threads/callback",
              code: "code_th_555",
              startPath: `/api/oauth/${wsTarget}/social/threads/start`,
            });

            // Connect another user's Facebook Page, Instagram Business, and Meta Ads (fb_user_other_888)
            const fb888Id = yield* connectViaOAuth({
              bearer: "asidother_owner",
              callbackPath: "/api/oauth/social/facebook/callback",
              code: "code_fb_888",
              startPath: `/api/oauth/${wsOther}/social/facebook/start`,
            });
            const ig888Id = yield* connectViaOAuth({
              bearer: "asidother_owner",
              callbackPath: "/api/oauth/social/instagram/callback",
              code: "code_ig_888",
              startPath: `/api/oauth/${wsOther}/social/instagram/start`,
            });
            const ad888Id = yield* connectViaOAuth({
              bearer: "asidother_owner",
              callbackPath: "/api/oauth/ads/meta/callback",
              code: "code_ad_888",
              startPath: `/api/oauth/${wsOther}/ads/meta/start`,
            });
            yield* runtime.control.drain;

            // Verify /me?fields=id used the Facebook User Access Token (never Page tokens)
            const meHeaders = yield* Ref.get(meLookupAuthHeaders);
            expect(meHeaders).toHaveLength(6);
            expect(meHeaders.filter((h) => h === "Bearer ll_user_999")).toHaveLength(3);
            expect(meHeaders.filter((h) => h === "Bearer ll_user_888")).toHaveLength(3);

            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;

            // Verify persisted externalAccountId vs providerUserId (ASID) on all stored tokens
            const fb999Cred = yield* vault.getSocialCredential(fb999Id);
            const ig999Cred = yield* vault.getSocialCredential(ig999Id);
            const ad999Cred = yield* vault.getAdCredential(ad999Id);
            const th555Cred = yield* vault.getSocialCredential(th555Id);
            expect(fb999Cred.credentials.externalAccountId).toBe("page_123");
            expect(fb999Cred.providerUserId).toBe("fb_user_999");
            expect(ig999Cred.credentials.externalAccountId).toBe("ig_456");
            expect(ig999Cred.providerUserId).toBe("fb_user_999");
            expect(ad999Cred.credentials.externalAccountId).toBe("789");
            expect(ad999Cred.providerUserId).toBe("fb_user_999");
            expect(th555Cred.credentials.externalAccountId).toBe("threads_user_555");
            expect(th555Cred.providerUserId).toBe("threads_user_555");

            // Verify token refresh preserves providerUserId for Facebook, Instagram, Meta Ads, and Threads
            const rotatedFb = yield* refreshSocialOAuthToken(fb999Cred);
            const rotatedIg = yield* refreshSocialOAuthToken(ig999Cred);
            const rotatedAd = yield* refreshAdOAuthToken(ad999Cred);
            const rotatedTh = yield* refreshSocialOAuthToken(th555Cred);
            expect(rotatedFb.providerUserId).toBe("fb_user_999");
            expect(rotatedIg.providerUserId).toBe("fb_user_999");
            expect(rotatedAd.providerUserId).toBe("fb_user_999");
            expect(rotatedTh.providerUserId).toBe("threads_user_555");

            // Persist refreshed credentials back through TokenVault and verify providerUserId stays intact
            yield* vault.storeSocialCredential({
              ...fb999Cred,
              credentials: {
                ...fb999Cred.credentials,
                accessToken: rotatedFb.accessToken,
              },
              expiresAtMs: rotatedFb.expiresAtMs,
              providerUserId: rotatedFb.providerUserId ?? null,
              refreshToken: rotatedFb.refreshToken,
            });
            yield* vault.storeSocialCredential({
              ...ig999Cred,
              credentials: {
                ...ig999Cred.credentials,
                accessToken: rotatedIg.accessToken,
              },
              expiresAtMs: rotatedIg.expiresAtMs,
              providerUserId: rotatedIg.providerUserId ?? null,
              refreshToken: rotatedIg.refreshToken,
            });
            yield* vault.storeAdCredential({
              ...ad999Cred,
              credentials: {
                ...ad999Cred.credentials,
                accessToken: rotatedAd.accessToken,
              },
              expiresAtMs: Date.now() + 60_000,
              providerUserId: rotatedAd.providerUserId ?? null,
              refreshToken: rotatedAd.refreshToken,
            });

            // Verify background TokenHealthWorker rotation ALSO preserves providerUserId
            const healthSummary = yield* runTokenHealthOnce();
            expect(healthSummary.refreshedCount).toBe(1);
            const ad999AfterWorker = yield* vault.getAdCredential(ad999Id);
            expect(Redacted.value(ad999AfterWorker.credentials.accessToken)).toBe(
              "ll_user_999_worker_rotated",
            );
            expect(ad999AfterWorker.providerUserId).toBe("fb_user_999");

            const fb999RowBeforeDel = yield* store.getEncryptedToken(fb999Id);
            const ig999RowBeforeDel = yield* store.getEncryptedToken(ig999Id);
            const ad999RowBeforeDel = yield* store.getEncryptedToken(ad999Id);
            expect(fb999RowBeforeDel?.providerUserId).toBe("fb_user_999");
            expect(ig999RowBeforeDel?.providerUserId).toBe("fb_user_999");
            expect(ad999RowBeforeDel?.providerUserId).toBe("fb_user_999");

            // Sending a Page ID (instead of the Facebook ASID) must NOT match tokens with an authoritative providerUserId
            const pageIdSigned = yield* signMetaSignedRequest(
              { issued_at: 1_797_099_999, user_id: "page_123" },
              metaSecret,
            );
            const pageIdDelRes = yield* req("/api/data-deletion/facebook", {
              body: new URLSearchParams({ signed_request: pageIdSigned }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            });
            expect(pageIdDelRes.status).toBe(200);
            const fb999AfterPageIdProbe = yield* store.getEncryptedToken(fb999Id);
            expect(fb999AfterPageIdProbe).not.toBeNull();

            // 1. Meta Data Deletion with Facebook ASID fb_user_999 deletes ALL THREE (Page + IG + Meta Ads)
            //    without touching fb_user_other_888 or Threads!
            const delSigned = yield* signMetaSignedRequest(
              { issued_at: 1_797_100_000, user_id: "fb_user_999" },
              metaSecret,
            );
            const delRes = yield* req("/api/data-deletion/facebook", {
              body: new URLSearchParams({ signed_request: delSigned }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            });
            expect(delRes.status).toBe(200);
            const delBody = yield* readJsonAs(delRes, DeletionRespSchema);
            expect(delBody.confirmation_code).toMatch(/^delfb/u);
            yield* runtime.control.drain;

            const fb999AfterDel = yield* store.getEncryptedToken(fb999Id);
            const ig999AfterDel = yield* store.getEncryptedToken(ig999Id);
            const ad999AfterDel = yield* store.getEncryptedToken(ad999Id);
            const th555AfterDel = yield* store.getEncryptedToken(th555Id);
            const fb888AfterDel = yield* store.getEncryptedToken(fb888Id);
            const ig888AfterDel = yield* store.getEncryptedToken(ig888Id);
            const ad888AfterDel = yield* store.getEncryptedToken(ad888Id);
            expect(fb999AfterDel).toBeNull();
            expect(ig999AfterDel).toBeNull();
            expect(ad999AfterDel).toBeNull();
            // Threads & other user's 3 tokens remain untouched
            expect(th555AfterDel).not.toBeNull();
            expect(fb888AfterDel).not.toBeNull();
            expect(ig888AfterDel).not.toBeNull();
            expect(ad888AfterDel).not.toBeNull();

            const targetConnsAfterDel = yield* peal.WorkspaceConnections.get(wsTarget, {
              headers: Headers.fromInput({ authorization: "Bearer asidtarget_owner" }),
            });
            expect(targetConnsAfterDel?.connections[fb999Id]).toBeUndefined();
            expect(targetConnsAfterDel?.connections[ig999Id]).toBeUndefined();
            expect(targetConnsAfterDel?.connections[th555Id]?.status).toBe("active");

            const targetAdsAfterDel = yield* peal.WorkspaceAds.get(wsTarget, {
              headers: Headers.fromInput({ authorization: "Bearer asidtarget_owner" }),
            });
            expect(targetAdsAfterDel?.accounts[ad999Id]?.status).toBe("disconnected");

            // 2. Meta Deauthorize with fb_user_other_888 marks ALL THREE (Page + IG needsReconnect, Ad disconnected)
            //    and purges tokens, still leaving Threads untouched
            const deauthSigned = yield* signMetaSignedRequest(
              { issued_at: 1_797_100_100, user_id: "fb_user_other_888" },
              metaSecret,
            );
            const deauthRes = yield* req("/api/data-deletion/facebook/deauthorize", {
              body: JSON.stringify({ signed_request: deauthSigned }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(deauthRes.status).toBe(200);
            const deauthBody = yield* readJsonAs(deauthRes, DeauthorizeRespSchema);
            expect(deauthBody.ok).toBe(true);
            yield* runtime.control.drain;

            const fb888AfterDeauth = yield* store.getEncryptedToken(fb888Id);
            const ig888AfterDeauth = yield* store.getEncryptedToken(ig888Id);
            const ad888AfterDeauth = yield* store.getEncryptedToken(ad888Id);
            const th555AfterDeauth = yield* store.getEncryptedToken(th555Id);
            expect(fb888AfterDeauth).toBeNull();
            expect(ig888AfterDeauth).toBeNull();
            expect(ad888AfterDeauth).toBeNull();
            expect(th555AfterDeauth).not.toBeNull();

            const otherConnsAfterDeauth = yield* peal.WorkspaceConnections.get(wsOther, {
              headers: Headers.fromInput({ authorization: "Bearer asidother_owner" }),
            });
            expect(otherConnsAfterDeauth?.connections[fb888Id]?.status).toBe("needsReconnect");
            expect(otherConnsAfterDeauth?.connections[ig888Id]?.status).toBe("needsReconnect");

            const otherAdsAfterDeauth = yield* peal.WorkspaceAds.get(wsOther, {
              headers: Headers.fromInput({ authorization: "Bearer asidother_owner" }),
            });
            expect(otherAdsAfterDeauth?.accounts[ad888Id]?.status).toBe("disconnected");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "accepts optional loginKind on public connect links and fail-safe defaults omitted LinkedIn loginKind to linkedinPage on Pages-only deployments",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // Case A: Dual LinkedIn app deployment + public connect link loginKind forwarding
          const wsDual = WorkspaceId.make("ws_li_pub_dual");
          const ownerDual = UserId.make("usr_li_pub_dual");
          const dual = yield* makeHarness({
            config: {
              linkedinClientId: Option.some("li_pub_personal_cid"),
              linkedinClientSecret: Option.some(Redacted.make("li_pub_personal_sec")),
              linkedinPagesClientId: Option.some("li_pub_pages_cid"),
              linkedinPagesClientSecret: Option.some(Redacted.make("li_pub_pages_sec")),
              xClientId: Option.some("x_pub_cid"),
              xClientSecret: Option.some(Redacted.make("x_pub_sec")),
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsDual, ownerDual, "lipubdual");
            yield* dual.runtime.control.drain;

            const store = yield* OperationalStore;
            const rawConnectToken = "con_linkedin_login_kind_dual_token";
            const tokenHash = yield* sha256Hex(rawConnectToken);
            yield* store.saveVisitorToken({
              expiresAtMs: Date.now() + 3_600_000,
              kind: "connect",
              metadataJson: JSON.stringify({
                allowedAdNetworks: [],
                allowedPlatforms: ["linkedin", "x"],
                label: "Client LinkedIn Connect",
                maxUses: 5,
              }),
              resourceId: "clk_li_dual",
              revoked: false,
              tokenHash,
              workspaceId: wsDual,
            });

            // Empty body defaults to personal profile
            const pubDefaultRes = yield* dual.req(
              `/api/public/connect/${rawConnectToken}/social/linkedin/start`,
              { method: "POST" },
            );
            expect(pubDefaultRes.status).toBe(200);
            const pubDefault = yield* readJsonAs(pubDefaultRes, StartRespSchema);
            const pubDefaultUrl = new URL(pubDefault.authorizationUrl);
            expect(pubDefaultUrl.searchParams.get("client_id")).toBe("li_pub_personal_cid");
            expect(pubDefaultUrl.searchParams.get("scope")).toBe(LINKEDIN_PROFILE_SCOPES);

            // Explicit linkedinPage uses dedicated Pages app + Community Management scopes + page state prefix
            const pubPageRes = yield* dual.req(
              `/api/public/connect/${rawConnectToken}/social/linkedin/start`,
              {
                body: JSON.stringify({ loginKind: "linkedinPage" }),
                headers: { "content-type": "application/json" },
                method: "POST",
              },
            );
            expect(pubPageRes.status).toBe(200);
            const pubPage = yield* readJsonAs(pubPageRes, StartRespSchema);
            const pubPageUrl = new URL(pubPage.authorizationUrl);
            expect(pubPageUrl.searchParams.get("client_id")).toBe("li_pub_pages_cid");
            expect(pubPageUrl.searchParams.get("scope")).toBe(LINKEDIN_PAGE_SCOPES);
            expect(pubPage.state).toMatch(/^ost_linkedinPage_/u);

            // Invalid loginKind value fails closed with 400
            const pubBadValueRes = yield* dual.req(
              `/api/public/connect/${rawConnectToken}/social/linkedin/start`,
              {
                body: JSON.stringify({ loginKind: "notAValidKind" }),
                headers: { "content-type": "application/json" },
                method: "POST",
              },
            );
            expect(pubBadValueRes.status).toBe(400);

            // Mismatched platform loginKind fails closed with 400
            const pubMismatchRes = yield* dual.req(
              `/api/public/connect/${rawConnectToken}/social/x/start`,
              {
                body: JSON.stringify({ loginKind: "linkedinPage" }),
                headers: { "content-type": "application/json" },
                method: "POST",
              },
            );
            expect(pubMismatchRes.status).toBe(400);
          }).pipe(Effect.provide(dual.sharedLayer));

          // Case B: Pages-only deployment (LINKEDIN_CLIENT_ID/SECRET unset, LINKEDIN_PAGES_* set)
          const wsPagesOnly = WorkspaceId.make("ws_li_pages_only");
          const ownerPagesOnly = UserId.make("usr_li_pages_only");
          const pagesOnly = yield* makeHarness({
            config: {
              linkedinClientId: Option.none(),
              linkedinClientSecret: Option.none(),
              linkedinPagesClientId: Option.some("li_only_pages_cid"),
              linkedinPagesClientSecret: Option.some(Redacted.make("li_only_pages_sec")),
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsPagesOnly, ownerPagesOnly, "lipagesonly");
            yield* pagesOnly.runtime.control.drain;

            const providersRes = yield* pagesOnly.req("/api/oauth/providers");
            expect(providersRes.status).toBe(200);
            const providers = yield* readJsonAs(providersRes, ProvidersRespSchema);
            expect(providers.social.linkedin.configured).toBe(true);
            expect(providers.social.linkedin.profileConfigured).toBe(false);
            expect(providers.social.linkedin.pagesConfigured).toBe(true);

            // Owner start with omitted loginKind fail-safe defaults to linkedinPage instead of 503
            const ownerDefaultRes = yield* pagesOnly.req(
              `/api/oauth/${wsPagesOnly}/social/linkedin/start`,
              {
                body: "{}",
                headers: {
                  authorization: "Bearer lipagesonly_owner",
                  "content-type": "application/json",
                },
                method: "POST",
              },
            );
            expect(ownerDefaultRes.status).toBe(200);
            const ownerDefault = yield* readJsonAs(ownerDefaultRes, StartRespSchema);
            const ownerDefaultUrl = new URL(ownerDefault.authorizationUrl);
            expect(ownerDefaultUrl.searchParams.get("client_id")).toBe("li_only_pages_cid");
            expect(ownerDefaultUrl.searchParams.get("scope")).toBe(LINKEDIN_PAGE_SCOPES);
            expect(ownerDefault.state).toMatch(/^ost_linkedinPage_/u);

            // Explicit linkedinProfile request still fails with 503 when personal app creds are unset
            const ownerExplicitProfileRes = yield* pagesOnly.req(
              `/api/oauth/${wsPagesOnly}/social/linkedin/start`,
              {
                body: JSON.stringify({ loginKind: "linkedinProfile" }),
                headers: {
                  authorization: "Bearer lipagesonly_owner",
                  "content-type": "application/json",
                },
                method: "POST",
              },
            );
            expect(ownerExplicitProfileRes.status).toBe(503);

            // Public connect link with omitted loginKind also fail-safe defaults to linkedinPage
            const store = yield* OperationalStore;
            const rawPagesOnlyToken = "con_linkedin_pages_only_token";
            const pagesOnlyHash = yield* sha256Hex(rawPagesOnlyToken);
            yield* store.saveVisitorToken({
              expiresAtMs: Date.now() + 3_600_000,
              kind: "connect",
              metadataJson: JSON.stringify({
                allowedAdNetworks: [],
                allowedPlatforms: ["linkedin"],
                label: "Pages-only Connect",
                maxUses: 5,
              }),
              resourceId: "clk_li_pages_only",
              revoked: false,
              tokenHash: pagesOnlyHash,
              workspaceId: wsPagesOnly,
            });

            const pubPagesOnlyRes = yield* pagesOnly.req(
              `/api/public/connect/${rawPagesOnlyToken}/social/linkedin/start`,
              { method: "POST" },
            );
            expect(pubPagesOnlyRes.status).toBe(200);
            const pubPagesOnly = yield* readJsonAs(pubPagesOnlyRes, StartRespSchema);
            const pubPagesOnlyUrl = new URL(pubPagesOnly.authorizationUrl);
            expect(pubPagesOnlyUrl.searchParams.get("client_id")).toBe("li_only_pages_cid");
            expect(pubPagesOnlyUrl.searchParams.get("scope")).toBe(LINKEDIN_PAGE_SCOPES);
            expect(pubPagesOnly.state).toMatch(/^ost_linkedinPage_/u);
          }).pipe(Effect.provide(pagesOnly.sharedLayer));
        }),
      ),
  );

  it.effect(
    "connects Google Ads OAuth and executes v26 adapter calls without GOOGLE_ADS_DEVELOPER_TOKEN (GCP project-level access)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const seenHeaders: Array<{ readonly hasDevToken: boolean; readonly url: string }> = [];

          const gads = yield* makeHarness({
            config: {
              googleAdsClientId: Option.some("gads_gcp_cid"),
              googleAdsClientSecret: Option.some(Redacted.make("gads_gcp_secret")),
              googleAdsDeveloperToken: Option.none(),
            },
            onOutbound: (request) => {
              const parsed = new URL(request.url);
              seenHeaders.push({
                hasDevToken: request.headers["developer-token"] !== undefined,
                url: request.url,
              });

              if (parsed.hostname === "oauth2.googleapis.com" && parsed.pathname === "/token") {
                return {
                  body: JSON.stringify({
                    access_token: "gads_access_no_devtok",
                    expires_in: 3600,
                    refresh_token: "gads_refresh_no_devtok",
                    scope: "https://www.googleapis.com/auth/adwords",
                  }),
                  status: 200,
                };
              }

              if (
                parsed.hostname === "googleads.googleapis.com" &&
                parsed.pathname === "/v26/customers:listAccessibleCustomers"
              ) {
                return {
                  body: JSON.stringify({
                    resourceNames: ["customers/4171460697"],
                  }),
                  status: 200,
                };
              }

              if (
                parsed.hostname === "googleads.googleapis.com" &&
                parsed.pathname === "/v26/customers/4171460697/googleAds:search"
              ) {
                const bodyText =
                  request.body._tag === "Uint8Array"
                    ? new TextDecoder().decode(request.body.body)
                    : "";
                if (bodyText.includes("customer.currency_code")) {
                  return {
                    body: JSON.stringify({
                      results: [
                        {
                          customer: {
                            currencyCode: "USD",
                            descriptiveName: "Google Ads 4171460697",
                          },
                        },
                      ],
                    }),
                    status: 200,
                  };
                }

                return {
                  body: JSON.stringify({
                    results: [
                      {
                        campaign: {
                          id: "9001",
                          name: "Launch Search",
                          status: "ENABLED",
                        },
                        metrics: {
                          clicks: "42",
                          conversions: 3,
                          costMicros: "15000000",
                          impressions: "1200",
                        },
                      },
                    ],
                  }),
                  status: 200,
                };
              }

              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const adAdapters = yield* AdAdapterRegistry;
            const wsId = WorkspaceId.make("ws_gads_no_devtok");
            const ownerId = UserId.make("usr_gads_nodev");

            yield* seedOwnerWorkspace(wsId, ownerId, "gadsnodev");
            yield* gads.runtime.control.drain;

            const providersRes = yield* gads.req("/api/oauth/providers");
            expect(providersRes.status).toBe(200);
            const providers = yield* readJsonAs(providersRes, ProvidersRespSchema);
            expect(providers.ads.google.configured).toBe(true);
            expect(providers.ads.google.developerTokenConfigured).toBe(false);

            const startRes = yield* gads.req(`/api/oauth/${wsId}/ads/google/start`, {
              body: "{}",
              headers: {
                authorization: "Bearer gadsnodev_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(startRes.status).toBe(200);
            const started = yield* readJsonAs(startRes, StartRespSchema);
            const cookie = (startRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

            const cbRes = yield* gads.req(
              `/api/oauth/ads/google/callback?code=gads_gcp_code&state=${encodeURIComponent(started.state)}`,
              { headers: { cookie } },
            );
            expect(cbRes.status).toBe(302);
            yield* gads.runtime.control.drain;

            const adsView = yield* peal.WorkspaceAds.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer gadsnodev_owner" }),
            });
            const connected = Object.values(adsView?.accounts ?? {}).find(
              (account) => account.network === "google",
            );
            expect(connected?.displayName).toContain("4171460697");
            expect(connected?.currency).toBe("USD");
            expect(connected?.status).toBe("connectedReadOnly");

            const vault = yield* TokenVault;
            const adCreds = yield* vault.listWorkspaceAdCredentials(wsId);
            expect(
              adCreds.some(
                (credential) =>
                  credential.credentials.externalAccountId === "4171460697" &&
                  credential.credentials.currency === "USD",
              ),
            ).toBe(true);

            const snapshots = yield* adAdapters.get("google").fetchCampaignSnapshots({
              attributionWindow: "30d_click",
              conversionAction: "purchase",
              credentials: {
                accessToken: Redacted.make("gads_access_no_devtok"),
                currency: "USD",
                externalAccountId: "4171460697",
              },
            });
            expect(snapshots.length).toBe(1);
            expect(snapshots[0]?.campaignName).toBe("Launch Search");

            const googleApiCalls = seenHeaders.filter(
              (h) => new URL(h.url).hostname === "googleads.googleapis.com",
            );
            expect(googleApiCalls.length).toBeGreaterThanOrEqual(2);
            expect(googleApiCalls.every((h) => !h.hasDevToken)).toBe(true);
          }).pipe(Effect.provide(gads.sharedLayer));
        }),
      ),
  );
});

const PutByoXRespSchema = Schema.Struct({
  clientId: Schema.String,
  configured: Schema.Boolean,
  connectionsOnOtherClient: Schema.Finite,
});

const GetByoXRespSchema = Schema.Struct({
  clientId: Schema.NullOr(Schema.String),
  configured: Schema.Boolean,
  connectionsOnOtherClient: Schema.optional(Schema.Finite),
  updatedAtIso: Schema.NullOr(Schema.String),
});

const DeleteByoXRespSchema = Schema.Struct({
  configured: Schema.Boolean,
});

const expectedBasicAuthHeader = (clientId: string, clientSecret: string): string =>
  `Basic ${Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64")}`;

describe("BYO X issuing client tracking and refresh safety", () => {
  it.live(
    "refreshes a platform-issued X token with the platform client even after a BYO X app is added (scenario 1)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_byo_x_plat_refresh");
          const ownerId = UserId.make("usr_byo_x_plat_refresh");
          const refreshCalls: Array<{
            readonly authorization: string | undefined;
            readonly body: string;
          }> = [];

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              xClientId: Option.some("x_plat_client_1"),
              xClientSecret: Option.some(Redacted.make("x_plat_secret_1")),
            },
            onOutbound: (outboundReq) => {
              const body = decodeRequestBody(outboundReq);
              if (outboundReq.url === "https://api.x.com/2/oauth2/token") {
                const params = new URLSearchParams(body);
                if (params.get("grant_type") === "refresh_token") {
                  refreshCalls.push({
                    authorization: outboundReq.headers["authorization"],
                    body,
                  });
                  return {
                    body: JSON.stringify({
                      access_token: "x_plat_access_rotated",
                      expires_in: 7200,
                      refresh_token: "x_plat_refresh_rotated",
                    }),
                    status: 200,
                  };
                }

                return {
                  body: JSON.stringify({
                    access_token: "x_plat_access_1",
                    expires_in: 600,
                    refresh_token: "x_plat_refresh_1",
                    scope: "tweet.read tweet.write users.read media.write offline.access",
                  }),
                  status: 200,
                };
              }

              if (outboundReq.url === "https://api.x.com/2/users/me") {
                return {
                  body: JSON.stringify({
                    data: { id: "x_ext_1", name: "Platform X User", username: "platx" },
                  }),
                  status: 200,
                };
              }

              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "byoplat");
            yield* runtime.control.drain;

            const ownerAuth = {
              authorization: "Bearer byoplat_owner",
              "content-type": "application/json",
            };

            const startRes = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(startRes.status).toBe(200);
            const started = yield* readJsonAs(startRes, StartRespSchema);
            const cookie = (startRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

            const cbRes = yield* req(
              `/api/oauth/social/x/callback?code=x_code_plat&state=${encodeURIComponent(started.state)}`,
              { headers: { cookie } },
            );
            expect(cbRes.status).toBe(302);
            const accountId =
              new URL(cbRes.headers.get("location") ?? "https://app.peal.social").searchParams.get(
                "accountId",
              ) ?? "";
            yield* runtime.control.drain;

            const vault = yield* TokenVault;
            const beforeAdd = yield* vault.getSocialCredential(accountId, {
              platform: "x",
              workspaceId: wsId,
            });
            expect(beforeAdd.oauthClientId).toBe("x_plat_client_1");

            // Add a first BYO X app — platform-issued account keeps working and is counted in connectionsOnOtherClient
            const putRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              body: JSON.stringify({
                clientId: "byo_x_client_first",
                clientSecret: "byo_x_secret_first_1234",
              }),
              headers: ownerAuth,
              method: "PUT",
            });
            expect(putRes.status).toBe(200);
            const putBody = yield* readJsonAs(putRes, PutByoXRespSchema);
            expect(putBody.connectionsOnOtherClient).toBe(1);
            yield* runtime.control.drain;

            const peal = yield* PealApi.Client;
            const connsAfterPut = yield* peal.WorkspaceConnections.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer byoplat_owner" }),
            });
            expect(connsAfterPut?.connections[accountId]?.status).toBe("active");

            // Refresh must carry the platform client_id and platform Basic auth header, NOT BYO
            const summary = yield* runTokenHealthOnce();
            yield* runtime.control.drain;

            expect(summary.refreshedCount).toBe(1);
            expect(refreshCalls).toHaveLength(1);
            const refreshParams = new URLSearchParams(refreshCalls[0]?.body ?? "");
            expect(refreshParams.get("client_id")).toBe("x_plat_client_1");
            expect(refreshCalls[0]?.authorization).toBe(
              expectedBasicAuthHeader("x_plat_client_1", "x_plat_secret_1"),
            );

            const afterRefresh = yield* vault.getSocialCredential(accountId, {
              platform: "x",
              workspaceId: wsId,
            });
            expect(afterRefresh.oauthClientId).toBe("x_plat_client_1");
            expect(Redacted.value(afterRefresh.credentials.accessToken)).toBe(
              "x_plat_access_rotated",
            );
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "marks BYO-issued X accounts needsReconnect with one owner email and makes zero X requests when BYO is removed (scenario 2)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_byo_x_removed");
          const ownerId = UserId.make("usr_byo_x_removed");
          const xRefreshRequests: string[] = [];

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              xClientId: Option.some("x_plat_client_2"),
              xClientSecret: Option.some(Redacted.make("x_plat_secret_2")),
            },
            onOutbound: (outboundReq) => {
              const body = decodeRequestBody(outboundReq);
              if (outboundReq.url === "https://api.x.com/2/oauth2/token") {
                const params = new URLSearchParams(body);
                if (params.get("grant_type") === "refresh_token") {
                  xRefreshRequests.push(body);
                  return { body: JSON.stringify({ error: "invalid_client" }), status: 401 };
                }
                return {
                  body: JSON.stringify({
                    access_token: "x_byo_access_1",
                    expires_in: 600,
                    refresh_token: "x_byo_refresh_1",
                    scope: "tweet.read tweet.write users.read media.write offline.access",
                  }),
                  status: 200,
                };
              }
              if (outboundReq.url === "https://api.x.com/2/users/me") {
                return {
                  body: JSON.stringify({
                    data: { id: "x_ext_byo_1", name: "BYO X User", username: "byox1" },
                  }),
                  status: 200,
                };
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "byorm");
            yield* runtime.control.drain;

            const ownerAuth = {
              authorization: "Bearer byorm_owner",
              "content-type": "application/json",
            };

            const putRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              body: JSON.stringify({
                clientId: "byo_x_client_a",
                clientSecret: "byo_x_secret_a_1234",
              }),
              headers: ownerAuth,
              method: "PUT",
            });
            expect(putRes.status).toBe(200);

            const startRes = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            const started = yield* readJsonAs(startRes, StartRespSchema);
            const cookie = (startRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const cbRes = yield* req(
              `/api/oauth/social/x/callback?code=x_code_byo&state=${encodeURIComponent(started.state)}`,
              { headers: { cookie } },
            );
            expect(cbRes.status).toBe(302);
            const accountId =
              new URL(cbRes.headers.get("location") ?? "https://app.peal.social").searchParams.get(
                "accountId",
              ) ?? "";
            yield* runtime.control.drain;

            const delRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              headers: { authorization: "Bearer byorm_owner" },
              method: "DELETE",
            });
            expect(delRes.status).toBe(200);
            const delBody = yield* readJsonAs(delRes, DeleteByoXRespSchema);
            expect(delBody.configured).toBe(false);
            yield* runtime.control.drain;

            const peal = yield* PealApi.Client;
            const conns = yield* peal.WorkspaceConnections.get(wsId, {
              headers: Headers.fromInput({ authorization: "Bearer byorm_owner" }),
            });
            expect(conns?.connections[accountId]?.status).toBe("needsReconnect");

            const vault = yield* TokenVault;
            const stored = yield* vault.getSocialCredential(accountId, {
              platform: "x",
              workspaceId: wsId,
            });
            const directRefresh = yield* refreshSocialOAuthToken(stored).pipe(Effect.exit);
            expect(Exit.isFailure(directRefresh)).toBe(true);

            // Running TokenHealthWorker makes zero X requests and does not duplicate the owner email
            yield* runTokenHealthOnce();
            yield* runtime.control.drain;

            expect(xRefreshRequests).toHaveLength(0);
            const mailer = yield* Mailer;
            const sentEmails = yield* mailer.getSentEmails;
            expect(sentEmails).toHaveLength(1);
            expect(sentEmails[0]?.email.kind).toBe("accountReconnectRequired");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "replaces BYO A with BYO B marking only A-issued accounts, and rotates secret without reconnect (scenarios 3 & 4)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_byo_x_swap");
          const ownerId = UserId.make("usr_byo_x_swap");
          const refreshAuthHeaders: Array<string | undefined> = [];

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              xClientId: Option.some("x_plat_client_3"),
              xClientSecret: Option.some(Redacted.make("x_plat_secret_3")),
            },
            onOutbound: (outboundReq) => {
              if (outboundReq.url === "https://api.x.com/2/oauth2/token") {
                refreshAuthHeaders.push(outboundReq.headers["authorization"]);
                return {
                  body: JSON.stringify({
                    access_token: "x_secret_rotated_access",
                    expires_in: 7200,
                    refresh_token: "x_secret_rotated_refresh",
                  }),
                  status: 200,
                };
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "byoswap");
            yield* runtime.control.drain;

            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;
            const mailer = yield* Mailer;
            const nowMs = yield* Clock.currentTimeMillis;
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer byoswap_owner" });
            const ownerAuth = {
              authorization: "Bearer byoswap_owner",
              "content-type": "application/json",
            };

            const accPlat = SocialAccountId.make("soc_x_plat_swap");
            const accByoA = SocialAccountId.make("soc_x_byoa_swap");

            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Platform X",
                externalAccountId: "ext_x_plat_swap",
                handle: "@plat_swap",
                loginKind: null,
                platform: "x",
                socialAccountId: accPlat,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs + 7_200_000),
                vaultRef: `vault:${wsId}:${accPlat}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accPlat,
              credentials: {
                accessToken: Redacted.make("acc_plat_swap"),
                externalAccountId: "ext_x_plat_swap",
                handle: "@plat_swap",
              },
              expiresAtMs: nowMs + 7_200_000,
              oauthClientId: "x_plat_client_3",
              platform: "x",
              refreshToken: Redacted.make("ref_plat_swap"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });

            // Configure BYO A and connect accByoA with it
            const putA = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              body: JSON.stringify({
                clientId: "byo_client_alpha",
                clientSecret: "byo_secret_alpha_v1",
              }),
              headers: ownerAuth,
              method: "PUT",
            });
            expect(putA.status).toBe(200);

            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "BYO A X",
                externalAccountId: "ext_x_byoa_swap",
                handle: "@byoa_swap",
                loginKind: null,
                platform: "x",
                socialAccountId: accByoA,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs + 600_000),
                vaultRef: `vault:${wsId}:${accByoA}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accByoA,
              credentials: {
                accessToken: Redacted.make("acc_byoa_swap"),
                externalAccountId: "ext_x_byoa_swap",
                handle: "@byoa_swap",
              },
              expiresAtMs: nowMs + 600_000,
              oauthClientId: "byo_client_alpha",
              platform: "x",
              refreshToken: Redacted.make("ref_byoa_swap"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
            yield* runtime.control.drain;

            // Scenario 4: Same client ID, new secret -> nothing marked, refresh uses new secret
            const rotateSecretRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              body: JSON.stringify({
                clientId: "byo_client_alpha",
                clientSecret: "byo_secret_alpha_v2",
              }),
              headers: ownerAuth,
              method: "PUT",
            });
            expect(rotateSecretRes.status).toBe(200);
            const rotateBody = yield* readJsonAs(rotateSecretRes, PutByoXRespSchema);
            expect(rotateBody.connectionsOnOtherClient).toBe(1);
            const getAfterRotate = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              headers: ownerAuth,
              method: "GET",
            });
            expect(getAfterRotate.status).toBe(200);
            const getAfterRotateBody = yield* readJsonAs(getAfterRotate, GetByoXRespSchema);
            expect(getAfterRotateBody.connectionsOnOtherClient).toBe(1);
            yield* runtime.control.drain;

            const connsAfterSecretRotate = yield* peal.WorkspaceConnections.get(wsId, {
              headers: ownerHeaders,
            });
            expect(connsAfterSecretRotate?.connections[accByoA]?.status).toBe("active");
            expect(connsAfterSecretRotate?.connections[accPlat]?.status).toBe("active");
            expect((yield* mailer.getSentEmails).length).toBe(0);

            const refreshSummary = yield* runTokenHealthOnce();
            yield* runtime.control.drain;
            expect(refreshSummary.refreshedCount).toBe(1);
            expect(refreshAuthHeaders).toEqual([
              expectedBasicAuthHeader("byo_client_alpha", "byo_secret_alpha_v2"),
            ]);

            // Scenario 3: Replace BYO A with BYO B -> ONLY accByoA marked needsReconnect, accPlat stays active
            const putB = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              body: JSON.stringify({
                clientId: "byo_client_beta",
                clientSecret: "byo_secret_beta_v1",
              }),
              headers: ownerAuth,
              method: "PUT",
            });
            expect(putB.status).toBe(200);
            const putBBody = yield* readJsonAs(putB, PutByoXRespSchema);
            expect(putBBody.connectionsOnOtherClient).toBe(2);
            const getAfterPutB = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              headers: ownerAuth,
              method: "GET",
            });
            expect(getAfterPutB.status).toBe(200);
            const getAfterPutBBody = yield* readJsonAs(getAfterPutB, GetByoXRespSchema);
            expect(getAfterPutBBody.connectionsOnOtherClient).toBe(2);
            yield* runtime.control.drain;

            const connsAfterSwap = yield* peal.WorkspaceConnections.get(wsId, {
              headers: ownerHeaders,
            });
            expect(connsAfterSwap?.connections[accByoA]?.status).toBe("needsReconnect");
            expect(connsAfterSwap?.connections[accPlat]?.status).toBe("active");

            // Disconnecting an X account on an older client lowers the GET count.
            yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({
                socialAccountId: accPlat,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.deleteCredential(wsId, accPlat);
            yield* runtime.control.drain;
            const getAfterDisconnect = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              headers: ownerAuth,
              method: "GET",
            });
            expect(getAfterDisconnect.status).toBe(200);
            const getAfterDisconnectBody = yield* readJsonAs(getAfterDisconnect, GetByoXRespSchema);
            expect(getAfterDisconnectBody.connectionsOnOtherClient).toBe(1);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live("omits connectionsOnOtherClient from GET byo-app when listing social tokens fails", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const wsId = WorkspaceId.make("ws_byo_get_token_err");
        const ownerId = UserId.make("usr_byo_get_token_err");
        let failTokenList = false;

        const { req, runtime, sharedLayer } = yield* makeHarness({
          config: {
            xClientId: Option.some("x_plat_get_err"),
            xClientSecret: Option.some(Redacted.make("x_plat_get_err_secret")),
          },
          wrapOpStore: (base) => ({
            ...base,
            listWorkspaceTokens: (workspaceId, kind, serverScope) =>
              failTokenList
                ? Effect.fail(new OperationalStoreError({ reason: "token store unavailable" }))
                : base.listWorkspaceTokens(workspaceId, kind, serverScope),
          }),
        });

        yield* Effect.gen(function* () {
          yield* seedOwnerWorkspace(wsId, ownerId, "byogeterr");
          yield* runtime.control.drain;

          const ownerAuth = {
            authorization: "Bearer byogeterr_owner",
            "content-type": "application/json",
          };

          const putRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
            body: JSON.stringify({
              clientId: "byo_client_get_err",
              clientSecret: "byo_secret_get_err_v1",
            }),
            headers: ownerAuth,
            method: "PUT",
          });
          expect(putRes.status).toBe(200);

          failTokenList = true;
          const getRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
            headers: ownerAuth,
            method: "GET",
          });
          expect(getRes.status).toBe(200);
          const body = yield* readJsonAs(getRes, GetByoXRespSchema);
          expect(body.configured).toBe(true);
          expect(body.clientId).toBe("byo_client_get_err");
          expect(body.connectionsOnOtherClient).toBeUndefined();
          failTokenList = false;
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live(
    "fails closed on BYO store errors during start, callback, CRUD, and refresh without burning tokens or alerting, then succeeds on retry (scenario 5)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_byo_store_err");
          const ownerId = UserId.make("usr_byo_store_err");
          let failByoRead = false;
          let failByoDelete = false;
          const xRefreshCalls: string[] = [];

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              xClientId: Option.some("x_plat_client_5"),
              xClientSecret: Option.some(Redacted.make("x_plat_secret_5")),
            },
            onOutbound: (outboundReq) => {
              if (outboundReq.url === "https://api.x.com/2/oauth2/token") {
                xRefreshCalls.push(decodeRequestBody(outboundReq));
                return {
                  body: JSON.stringify({
                    access_token: "x_recovered_access",
                    expires_in: 7200,
                    refresh_token: "x_recovered_refresh",
                  }),
                  status: 200,
                };
              }
              return { body: "{}", status: 404 };
            },
            wrapOpStore: (base) => ({
              ...base,
              deleteByoXApp: (id) =>
                failByoDelete
                  ? Effect.fail(new OperationalStoreError({ reason: "pg connection reset" }))
                  : base.deleteByoXApp(id),
              getByoXApp: (id) =>
                failByoRead
                  ? Effect.fail(new OperationalStoreError({ reason: "pg read timeout" }))
                  : base.getByoXApp(id),
            }),
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "byoerr");
            yield* runtime.control.drain;

            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const mailer = yield* Mailer;
            const nowMs = yield* Clock.currentTimeMillis;
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer byoerr_owner" });
            const ownerAuth = {
              authorization: "Bearer byoerr_owner",
              "content-type": "application/json",
            };

            const putOk = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              body: JSON.stringify({
                clientId: "byo_client_err_test",
                clientSecret: "byo_secret_err_test",
              }),
              headers: ownerAuth,
              method: "PUT",
            });
            expect(putOk.status).toBe(200);

            const accId = SocialAccountId.make("soc_x_store_err");
            const initialExpiry = nowMs + 600_000;
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "BYO Err X",
                externalAccountId: "ext_x_store_err",
                handle: "@err_x",
                loginKind: null,
                platform: "x",
                socialAccountId: accId,
                tokenExpiresAt: DateTime.makeUnsafe(initialExpiry),
                vaultRef: `vault:${wsId}:${accId}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accId,
              credentials: {
                accessToken: Redacted.make("acc_err_initial"),
                externalAccountId: "ext_x_store_err",
                handle: "@err_x",
              },
              expiresAtMs: initialExpiry,
              oauthClientId: "byo_client_err_test",
              platform: "x",
              refreshToken: Redacted.make("ref_err_initial"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
            yield* runtime.control.drain;

            // Prepare a valid OAuth state before injecting BYO read failure to test callback 503
            const preStartRes = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(preStartRes.status).toBe(200);
            const preStarted = yield* readJsonAs(preStartRes, StartRespSchema);
            const preCookie = (preStartRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

            const rowBefore = yield* store.getEncryptedToken(accId);

            // Inject transient BYO store read failure
            failByoRead = true;

            const startFailRes = yield* req(`/api/oauth/${wsId}/social/x/start`, {
              body: "{}",
              headers: ownerAuth,
              method: "POST",
            });
            expect(startFailRes.status).toBe(503);

            const cbFailRes = yield* req(
              `/api/oauth/social/x/callback?code=x_code_fail&state=${encodeURIComponent(preStarted.state)}`,
              { headers: { cookie: preCookie } },
            );
            expect(cbFailRes.status).toBe(503);

            const putFailRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              body: JSON.stringify({
                clientId: "byo_client_new_blocked",
                clientSecret: "byo_secret_new_blocked",
              }),
              headers: ownerAuth,
              method: "PUT",
            });
            expect(putFailRes.status).toBe(500);

            const storedCred = yield* vault.getSocialCredential(accId, {
              platform: "x",
              workspaceId: wsId,
            });
            // canAutoRefreshSocialToken treats store errors as refreshable so no false alert fires
            const canAutoRefreshOnStoreErr = yield* canAutoRefreshSocialToken(storedCred, nowMs);
            expect(canAutoRefreshOnStoreErr).toBe(true);

            // TokenHealthWorker skips cleanly with zero X requests, unchanged row, and zero alerts
            const firstRun = yield* runTokenHealthOnce();
            yield* runtime.control.drain;
            expect(firstRun.refreshedCount).toBe(0);
            expect(firstRun.refreshFailedCount).toBe(0);
            expect(xRefreshCalls).toHaveLength(0);
            expect((yield* mailer.getSentEmails).length).toBe(0);
            const rowAfterFail = yield* store.getEncryptedToken(accId);
            expect(rowAfterFail).toEqual(rowBefore);

            // GET must not answer `configured: false` while the store is unreadable
            const getFailRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              headers: ownerAuth,
              method: "GET",
            });
            expect(getFailRes.status).toBe(503);
            const getFailText = yield* Effect.promise(() => getFailRes.text());
            expect(getFailText).not.toContain("configured");
            expect(getFailText).not.toContain("pg read timeout");

            // Recover BYO read, inject BYO delete failure -> DELETE must return 500 instead of configured: false
            failByoRead = false;
            const getOkRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              headers: ownerAuth,
              method: "GET",
            });
            expect(getOkRes.status).toBe(200);
            expect((yield* readJsonAs(getOkRes, GetByoXRespSchema)).configured).toBe(true);
            failByoDelete = true;
            const delFailRes = yield* req(`/api/oauth/${wsId}/social/x/byo-app`, {
              headers: { authorization: "Bearer byoerr_owner" },
              method: "DELETE",
            });
            expect(delFailRes.status).toBe(500);
            failByoDelete = false;

            // Next worker run succeeds now that the store recovered
            const secondRun = yield* runTokenHealthOnce();
            yield* runtime.control.drain;
            expect(secondRun.refreshedCount).toBe(1);
            expect(xRefreshCalls).toHaveLength(1);
            const afterRecover = yield* vault.getSocialCredential(accId, {
              platform: "x",
              workspaceId: wsId,
            });
            expect(Redacted.value(afterRecover.credentials.accessToken)).toBe("x_recovered_access");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "stamps legacy NULL oauth_client_id on refresh, stamps before DELETE, and preserves client ID on rollback (scenario 6)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsRefresh = WorkspaceId.make("ws_byo_null_refresh");
          const ownerRefresh = UserId.make("usr_byo_null_refresh");
          const wsDelete = WorkspaceId.make("ws_byo_null_delete");
          const ownerDelete = UserId.make("usr_byo_null_delete");

          const { req, runtime, sharedLayer } = yield* makeHarness({
            config: {
              xClientId: Option.some("x_plat_client_6"),
              xClientSecret: Option.some(Redacted.make("x_plat_secret_6")),
            },
            onOutbound: (outboundReq) => {
              if (outboundReq.url === "https://api.x.com/2/oauth2/token") {
                const params = new URLSearchParams(decodeRequestBody(outboundReq));
                const code = params.get("code");
                if (code === "rb_plat" || code === "rb_null") {
                  return {
                    body: JSON.stringify({
                      access_token: `access_${code}`,
                      expires_in: 7200,
                      refresh_token: `refresh_${code}`,
                      scope: "tweet.read tweet.write offline.access",
                    }),
                    status: 200,
                  };
                }
                return {
                  body: JSON.stringify({
                    access_token: "x_null_stamped_access",
                    expires_in: 7200,
                    refresh_token: "x_null_stamped_refresh",
                  }),
                  status: 200,
                };
              }
              if (outboundReq.url === "https://api.x.com/2/users/me") {
                const auth = outboundReq.headers["authorization"] ?? "";
                if (auth.includes("access_rb_plat")) {
                  return {
                    body: JSON.stringify({
                      data: { id: "ext_soc_x_rb_plat", name: "RB Plat", username: "soc_x_rb_plat" },
                    }),
                    status: 200,
                  };
                }
                if (auth.includes("access_rb_null")) {
                  return {
                    body: JSON.stringify({
                      data: { id: "ext_soc_x_rb_null", name: "RB Null", username: "soc_x_rb_null" },
                    }),
                    status: 200,
                  };
                }
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsRefresh, ownerRefresh, "nullref");
            yield* seedOwnerWorkspace(wsDelete, ownerDelete, "nulldel");
            yield* runtime.control.drain;

            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const nowMs = yield* Clock.currentTimeMillis;

            // Part A: legacy NULL row refreshed as today -> stamped with platform client ID
            const accNullRef = SocialAccountId.make("soc_x_null_ref");
            const headersRef = Headers.fromInput({ authorization: "Bearer nullref_owner" });
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Legacy Null Ref X",
                externalAccountId: "ext_null_ref",
                handle: "@null_ref",
                loginKind: null,
                platform: "x",
                socialAccountId: accNullRef,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs + 600_000),
                vaultRef: `vault:${wsRefresh}:${accNullRef}`,
                workspaceId: wsRefresh,
              }),
              { headers: headersRef },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accNullRef,
              credentials: {
                accessToken: Redacted.make("acc_null_ref_1"),
                externalAccountId: "ext_null_ref",
                handle: "@null_ref",
              },
              expiresAtMs: nowMs + 600_000,
              oauthClientId: null,
              platform: "x",
              refreshToken: Redacted.make("ref_null_ref_1"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsRefresh,
              xAnalyticsOptIn: false,
            });
            yield* runtime.control.drain;

            expect((yield* store.getEncryptedToken(accNullRef))?.oauthClientId).toBeNull();
            const summary = yield* runTokenHealthOnce();
            yield* runtime.control.drain;
            expect(summary.refreshedCount).toBe(1);
            expect((yield* store.getEncryptedToken(accNullRef))?.oauthClientId).toBe(
              "x_plat_client_6",
            );

            // Part B: legacy NULL row with BYO configured + DELETE before any refresh -> stamped with old BYO ID, then marked needsReconnect
            const headersDel = Headers.fromInput({ authorization: "Bearer nulldel_owner" });
            const accNullDel = SocialAccountId.make("soc_x_null_del");
            yield* vault.storeByoXAppCredentials({
              clientId: "byo_legacy_before_delete",
              clientSecret: Redacted.make("byo_legacy_secret_1234"),
              workspaceId: wsDelete,
            });
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Legacy Null Del X",
                externalAccountId: "ext_null_del",
                handle: "@null_del",
                loginKind: null,
                platform: "x",
                socialAccountId: accNullDel,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs + 7_200_000),
                vaultRef: `vault:${wsDelete}:${accNullDel}`,
                workspaceId: wsDelete,
              }),
              { headers: headersDel },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accNullDel,
              credentials: {
                accessToken: Redacted.make("acc_null_del_1"),
                externalAccountId: "ext_null_del",
                handle: "@null_del",
              },
              expiresAtMs: nowMs + 7_200_000,
              oauthClientId: null,
              platform: "x",
              refreshToken: Redacted.make("ref_null_del_1"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsDelete,
              xAnalyticsOptIn: false,
            });
            yield* runtime.control.drain;

            expect((yield* store.getEncryptedToken(accNullDel))?.oauthClientId).toBeNull();

            const delRes = yield* req(`/api/oauth/${wsDelete}/social/x/byo-app`, {
              headers: { authorization: "Bearer nulldel_owner" },
              method: "DELETE",
            });
            expect(delRes.status).toBe(200);
            yield* runtime.control.drain;

            expect((yield* store.getEncryptedToken(accNullDel))?.oauthClientId).toBe(
              "byo_legacy_before_delete",
            );
            const connsDel = yield* peal.WorkspaceConnections.get(wsDelete, {
              headers: headersDel,
            });
            expect(connsDel?.connections[accNullDel]?.status).toBe("needsReconnect");

            // Part C: rollbackCredentialOnConnectFailure restores non-null oauthClientId (via COALESCE)
            // and stamps resolved client ID explicitly when rolling back a legacy NULL row
            const rbAccPlat = SocialAccountId.make("soc_x_rb_plat");
            const rbAccNull = SocialAccountId.make("soc_x_rb_null");
            // Claim both IDs in wsRefresh domain so ConnectSocialAccount in wsDelete fails with Forbidden
            for (const id of [rbAccPlat, rbAccNull]) {
              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: `Owner ${id}`,
                  externalAccountId: `ext_${id}`,
                  handle: `@${id}`,
                  loginKind: null,
                  platform: "x",
                  socialAccountId: id,
                  tokenExpiresAt: DateTime.makeUnsafe(nowMs + 7_200_000),
                  vaultRef: `vault:${wsRefresh}:${id}`,
                  workspaceId: wsRefresh,
                }),
                { headers: headersRef },
              );
            }
            yield* runtime.control.drain;

            yield* vault.storeByoXAppCredentials({
              clientId: "byo_rb_new_client",
              clientSecret: Redacted.make("byo_rb_new_secret_1234"),
              workspaceId: wsDelete,
            });

            // Seed existing platform-client row in wsDelete, then trigger failed reconnect under BYO
            yield* vault.storeSocialCredential({
              accountRefId: rbAccPlat,
              credentials: {
                accessToken: Redacted.make("acc_rb_old_plat"),
                externalAccountId: `ext_${rbAccPlat}`,
                handle: `@${rbAccPlat}`,
              },
              expiresAtMs: nowMs + 7_200_000,
              oauthClientId: "x_plat_client_6",
              platform: "x",
              refreshToken: Redacted.make("ref_rb_old_plat"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsDelete,
              xAnalyticsOptIn: false,
            });

            const rbStart1 = yield* req(`/api/oauth/${wsDelete}/social/x/start`, {
              body: "{}",
              headers: {
                authorization: "Bearer nulldel_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(rbStart1.status).toBe(200);
            const rbStarted1 = yield* readJsonAs(rbStart1, StartRespSchema);
            const rbCookie1 = (rbStart1.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const rbCb1 = yield* req(
              `/api/oauth/social/x/callback?code=rb_plat&state=${encodeURIComponent(rbStarted1.state)}`,
              { headers: { cookie: rbCookie1 } },
            );
            expect(rbCb1.status).toBe(302);
            expect(rbCb1.headers.get("location")).toContain("oauth_error=connect_failed");
            const restoredPlat = yield* vault.getSocialCredential(rbAccPlat, {
              platform: "x",
              workspaceId: wsDelete,
            });
            expect(restoredPlat.oauthClientId).toBe("x_plat_client_6");
            expect(Redacted.value(restoredPlat.credentials.accessToken)).toBe("acc_rb_old_plat");

            // Seed existing NULL row in wsDelete, then trigger failed reconnect under BYO
            yield* vault.storeSocialCredential({
              accountRefId: rbAccNull,
              credentials: {
                accessToken: Redacted.make("acc_rb_old_null"),
                externalAccountId: `ext_${rbAccNull}`,
                handle: `@${rbAccNull}`,
              },
              expiresAtMs: nowMs + 7_200_000,
              oauthClientId: null,
              platform: "x",
              refreshToken: Redacted.make("ref_rb_old_null"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsDelete,
              xAnalyticsOptIn: false,
            });

            const rbStart2 = yield* req(`/api/oauth/${wsDelete}/social/x/start`, {
              body: "{}",
              headers: {
                authorization: "Bearer nulldel_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(rbStart2.status).toBe(200);
            const rbStarted2 = yield* readJsonAs(rbStart2, StartRespSchema);
            const rbCookie2 = (rbStart2.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const rbCb2 = yield* req(
              `/api/oauth/social/x/callback?code=rb_null&state=${encodeURIComponent(rbStarted2.state)}`,
              { headers: { cookie: rbCookie2 } },
            );
            expect(rbCb2.status).toBe(302);
            expect(rbCb2.headers.get("location")).toContain("oauth_error=connect_failed");
            const restoredNull = yield* vault.getSocialCredential(rbAccNull, {
              platform: "x",
              workspaceId: wsDelete,
            });
            expect(restoredNull.oauthClientId).toBe("byo_rb_new_client");
            expect(Redacted.value(restoredNull.credentials.accessToken)).toBe("acc_rb_old_null");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "handles corrupt BYO X ciphertext without silencing BYO expiry alerts or breaking platform-issued X refreshes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_byo_corrupt_ct");
          const ownerId = UserId.make("usr_byo_corrupt_ct");
          const xRefreshRequests: Array<{
            readonly authorization: string | undefined;
            readonly body: string;
          }> = [];

          const { runtime, sharedLayer } = yield* makeHarness({
            config: {
              xClientId: Option.some("x_plat_corrupt_ok"),
              xClientSecret: Option.some(Redacted.make("x_plat_corrupt_secret")),
            },
            onOutbound: (outboundReq) => {
              if (outboundReq.url === "https://api.x.com/2/oauth2/token") {
                xRefreshRequests.push({
                  authorization: outboundReq.headers["authorization"],
                  body: decodeRequestBody(outboundReq),
                });
                return {
                  body: JSON.stringify({
                    access_token: "x_plat_rotated_despite_corrupt_byo",
                    expires_in: 7200,
                    refresh_token: "x_plat_refresh_rotated",
                  }),
                  status: 200,
                };
              }
              return { body: "{}", status: 404 };
            },
          });

          yield* Effect.gen(function* () {
            yield* seedOwnerWorkspace(wsId, ownerId, "corruptbyo");
            yield* runtime.control.drain;

            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const mailer = yield* Mailer;
            const nowMs = yield* Clock.currentTimeMillis;
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer corruptbyo_owner" });

            // Write a permanently corrupt AES-256-GCM ciphertext into peal_byo_x_apps
            yield* store.saveByoXApp({
              clientId: "byo_corrupt_cid",
              clientSecretCiphertext: "v1:not-valid-base64.corrupted-ciphertext",
              updatedAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              workspaceId: wsId,
            });

            // (a) Expired BYO-issued X token + corrupt BYO ciphertext -> reaches needsReconnect & alert path
            const accByoExpired = SocialAccountId.make("soc_x_corrupt_byo");
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Expired BYO X",
                externalAccountId: "ext_corrupt_byo",
                handle: "@corrupt_byo",
                loginKind: null,
                platform: "x",
                socialAccountId: accByoExpired,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs - 60_000),
                vaultRef: `vault:${wsId}:${accByoExpired}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accByoExpired,
              credentials: {
                accessToken: Redacted.make("acc_corrupt_byo"),
                externalAccountId: "ext_corrupt_byo",
                handle: "@corrupt_byo",
              },
              expiresAtMs: nowMs - 60_000,
              oauthClientId: "byo_corrupt_cid",
              platform: "x",
              refreshToken: Redacted.make("ref_corrupt_byo"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });

            // (b) Platform-issued X token + corrupt BYO ciphertext -> still refreshes cleanly with platform client
            const accPlatHealthy = SocialAccountId.make("soc_x_corrupt_plat");
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Platform X",
                externalAccountId: "ext_corrupt_plat",
                handle: "@corrupt_plat",
                loginKind: null,
                platform: "x",
                socialAccountId: accPlatHealthy,
                tokenExpiresAt: DateTime.makeUnsafe(nowMs + 600_000),
                vaultRef: `vault:${wsId}:${accPlatHealthy}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* vault.storeSocialCredential({
              accountRefId: accPlatHealthy,
              credentials: {
                accessToken: Redacted.make("acc_corrupt_plat"),
                externalAccountId: "ext_corrupt_plat",
                handle: "@corrupt_plat",
              },
              expiresAtMs: nowMs + 600_000,
              oauthClientId: "x_plat_corrupt_ok",
              platform: "x",
              refreshToken: Redacted.make("ref_corrupt_plat"),
              scopes: "tweet.read tweet.write offline.access",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
            yield* runtime.control.drain;

            const byoStored = yield* vault.getSocialCredential(accByoExpired, {
              platform: "x",
              workspaceId: wsId,
            });
            const platStored = yield* vault.getSocialCredential(accPlatHealthy, {
              platform: "x",
              workspaceId: wsId,
            });
            const byoCanRefresh = yield* canAutoRefreshSocialToken(byoStored, nowMs);
            const platCanRefresh = yield* canAutoRefreshSocialToken(platStored, nowMs);
            expect(byoCanRefresh).toBe(false);
            expect(platCanRefresh).toBe(true);

            const summary = yield* runTokenHealthOnce();
            yield* runtime.control.drain;

            expect(summary.refreshedCount).toBe(1);
            expect(summary.expiredCount).toBe(1);

            // Only the platform-issued token called X, using the platform client credentials
            expect(xRefreshRequests).toHaveLength(1);
            const reqParams = new URLSearchParams(xRefreshRequests[0]?.body ?? "");
            expect(reqParams.get("client_id")).toBe("x_plat_corrupt_ok");
            expect(xRefreshRequests[0]?.authorization).toBe(
              expectedBasicAuthHeader("x_plat_corrupt_ok", "x_plat_corrupt_secret"),
            );

            // Expired BYO account was marked needsReconnect and triggered an owner reconnect email
            const conns = yield* peal.WorkspaceConnections.get(wsId, { headers: ownerHeaders });
            expect(conns?.connections[accByoExpired]?.status).toBe("needsReconnect");
            expect(conns?.connections[accPlatHealthy]?.status).toBe("active");

            const sentEmails = yield* mailer.getSentEmails;
            expect(sentEmails).toHaveLength(1);
            expect(sentEmails[0]?.email.kind).toBe("accountReconnectRequired");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );
});
