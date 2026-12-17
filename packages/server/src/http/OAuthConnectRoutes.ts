import {
  ConnectAdAccount,
  ConnectSocialAccount,
  PealApi,
  RecordConnectLinkUse,
  SetByoXAppConfigured,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { AdAccountId, ConnectLinkId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { OAuthConnectStateRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import type { OAuthClientCredentials } from "../oauth/ProviderRegistry.ts";
import {
  AD_OAUTH_DESCRIPTORS,
  BlueskySessionResponseSchema,
  buildOAuthTokenPostRequest,
  decodeJsonResponse,
  decodeJwtExpiryMs,
  enforceSocialPlanLimitResponse,
  findExceededSocialAccountLimit,
  parseOAuthTokenPayload,
  resolveAdAccountProfile,
  resolveAdAppCredentials,
  resolveSocialAppCredentials,
  resolveSocialProfile,
  SOCIAL_OAUTH_DESCRIPTORS,
} from "../oauth/ProviderRegistry.ts";
import {
  upgradeMetaShortLivedToken,
  upgradeThreadsShortLivedToken,
} from "../oauth/TokenRefresh.ts";
import { PublicHttp, validateOutboundUrl } from "../outbound/PublicHttp.ts";
import {
  randomBase64Url,
  randomTokenHex,
  readBoundedJsonBody,
  recordOwnerAudit,
  requireHumanOwnerActor,
  resolveSafeAppRedirectUrl,
  sha256Base64Url,
} from "./HttpHelpers.ts";

export {
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  OAuthTokenRefreshError,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
  type RefreshedOAuthToken,
} from "../oauth/TokenRefresh.ts";

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

const StartOAuthBodySchema = Schema.Struct({
  returnTo: Schema.optional(Schema.String),
});

const BlueskyConnectBodySchema = Schema.Struct({
  appPassword: Schema.NonEmptyString,
  identifier: Schema.NonEmptyString,
  serviceUrl: Schema.optional(Schema.String),
});

const ByoXAppBodySchema = Schema.Struct({
  clientId: Schema.NonEmptyString,
  clientSecret: Schema.NonEmptyString,
});

const BlueskySessionRequestJson = Schema.fromJsonString(
  Schema.Struct({
    identifier: Schema.String,
    password: Schema.String,
  }),
);

const appendRedirectQuery = (
  targetUrl: string,
  params: Readonly<Record<string, string>>,
): string => {
  try {
    const parsed = new URL(targetUrl);
    for (const [key, value] of Object.entries(params)) {
      parsed.searchParams.set(key, value);
    }
    return parsed.toString();
  } catch {
    return targetUrl;
  }
};

const redirectWithQuery = (targetUrl: string, params: Readonly<Record<string, string>>) =>
  HttpServerResponse.redirect(appendRedirectQuery(targetUrl, params), { status: 302 });

const startOAuthFlowCore = (input: {
  readonly authUrl: string;
  readonly callbackPath: string;
  readonly clientId: string;
  readonly connectTokenHash?: string | null;
  readonly defaultReturnPath: string;
  readonly extraAuthParams?: Readonly<Record<string, string>>;
  readonly kind: "ad" | "social";
  readonly pkce?: boolean;
  readonly provider: string;
  readonly returnTo?: string;
  readonly scopes: string;
  readonly statePrefix: string;
  readonly useClientKey?: boolean;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly authorizationUrl: string; readonly state: string },
  HttpServerResponse.HttpServerResponse,
  ServerConfig | OperationalStore
> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;

    const redirectReturnTo = resolveSafeAppRedirectUrl(
      input.returnTo,
      input.defaultReturnPath,
      config.appUrl,
    );
    if (redirectReturnTo === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Invalid returnTo redirect URL" }, { status: 400 }),
      );
    }

    const state = `${input.statePrefix}_${randomTokenHex(24)}`;
    const codeVerifier = randomBase64Url(48);
    const codeChallenge = input.pkce === true ? yield* sha256Base64Url(codeVerifier) : "";
    const nowMs = yield* Clock.currentTimeMillis;

    yield* store
      .saveOAuthState({
        codeVerifier,
        connectTokenHash: input.connectTokenHash ?? null,
        expiresAtMs: nowMs + OAUTH_STATE_TTL_MS,
        kind: input.kind,
        provider: input.provider,
        redirectAfter: redirectReturnTo,
        state,
        workspaceId: input.workspaceId,
      })
      .pipe(
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
        ),
      );

    const apiBase = config.apiUrl.replace(/\/+$/u, "");
    const url = new URL(input.authUrl);
    url.searchParams.set(input.useClientKey === true ? "client_key" : "client_id", input.clientId);
    url.searchParams.set("redirect_uri", `${apiBase}${input.callbackPath}`);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", input.scopes);
    url.searchParams.set("state", state);

    if (input.pkce === true) {
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
    }

    if (input.extraAuthParams !== undefined) {
      for (const [key, value] of Object.entries(input.extraAuthParams)) {
        url.searchParams.set(key, value);
      }
    }

    return { authorizationUrl: url.toString(), state };
  });

/**
 * Shared helper starting a Social OAuth 2.0 / PKCE flow for workspace owners or verified client connect links.
 */
export const startSocialOAuthFlow = (input: {
  readonly connectTokenHash?: string | null;
  readonly platform: SocialPlatform;
  readonly returnTo?: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly authorizationUrl: string; readonly state: string },
  HttpServerResponse.HttpServerResponse,
  ServerConfig | OperationalStore | TokenVault
> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const vault = yield* TokenVault;

    const byoXApp =
      input.platform === "x"
        ? yield* vault
            .getByoXAppCredentials(input.workspaceId)
            .pipe(Effect.orElseSucceed(() => null))
        : null;
    const creds = resolveSocialAppCredentials(
      config,
      input.platform,
      byoXApp !== null
        ? { clientId: byoXApp.clientId, clientSecret: Redacted.value(byoXApp.clientSecret) }
        : null,
    );
    if (creds === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error:
              input.platform === "bluesky"
                ? "Bluesky OAuth client is not configured; use POST /api/oauth/:workspaceId/social/bluesky/connect with an App Password or set BLUESKY_OAUTH_CLIENT_ID"
                : `OAuth credentials for "${input.platform}" are not configured on this server`,
          },
          { status: 503 },
        ),
      );
    }

    const desc = SOCIAL_OAUTH_DESCRIPTORS[input.platform];

    return yield* startOAuthFlowCore({
      authUrl: desc.authUrl,
      callbackPath: `/api/oauth/social/${input.platform}/callback`,
      clientId: creds.clientId,
      ...(input.connectTokenHash !== undefined ? { connectTokenHash: input.connectTokenHash } : {}),
      defaultReturnPath: `/${encodeURIComponent(input.workspaceId)}/settings/connections?connected=${encodeURIComponent(input.platform)}`,
      ...(input.platform === "youtube"
        ? { extraAuthParams: { access_type: "offline", prompt: "consent" } }
        : {}),
      kind: "social",
      ...(desc.pkce === true ? { pkce: true } : {}),
      provider: input.platform,
      ...(input.returnTo !== undefined ? { returnTo: input.returnTo } : {}),
      scopes: desc.defaultScopes,
      statePrefix: "ost",
      ...(desc.useClientKey === true ? { useClientKey: true } : {}),
      workspaceId: input.workspaceId,
    });
  });

/**
 * Shared helper starting a Meta Ads or Google Ads OAuth 2.0 / PKCE flow.
 */
export const startAdOAuthFlow = (input: {
  readonly connectTokenHash?: string | null;
  readonly network: AdNetwork;
  readonly returnTo?: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly authorizationUrl: string; readonly state: string },
  HttpServerResponse.HttpServerResponse,
  ServerConfig | OperationalStore
> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;

    const creds = resolveAdAppCredentials(config, input.network);
    if (creds === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error: `OAuth credentials for "${input.network}" Ads are not configured on this server`,
          },
          { status: 503 },
        ),
      );
    }

    if (input.network === "google" && Option.isNone(config.googleAdsDeveloperToken)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "GOOGLE_ADS_DEVELOPER_TOKEN is required to connect Google Ads" },
          { status: 503 },
        ),
      );
    }

    const desc = AD_OAUTH_DESCRIPTORS[input.network];

    return yield* startOAuthFlowCore({
      authUrl: desc.authUrl,
      callbackPath: `/api/oauth/ads/${input.network}/callback`,
      clientId: creds.clientId,
      ...(input.connectTokenHash !== undefined ? { connectTokenHash: input.connectTokenHash } : {}),
      defaultReturnPath: `/${encodeURIComponent(input.workspaceId)}/ads?connected=${encodeURIComponent(input.network)}`,
      ...(input.network === "google"
        ? { extraAuthParams: { access_type: "offline", prompt: "consent" } }
        : {}),
      kind: "ad",
      provider: input.network,
      ...(input.returnTo !== undefined ? { returnTo: input.returnTo } : {}),
      scopes: desc.scopes,
      statePrefix: "oad",
      workspaceId: input.workspaceId,
    });
  });

/**
 * Day-1 Social & Ads OAuth onboarding routes covering all 8 social platforms
 * (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky + Bluesky App Password + BYO X App)
 * and both Meta Ads & Google Ads (with `GOOGLE_ADS_DEVELOPER_TOKEN`).
 */
export const OAuthConnectRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const publicHttp = yield* PublicHttp;

    const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(TokenVault, vault),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PealApi.Client, peal),
        Effect.provideService(PublicHttp, publicHttp),
      );

    const consumeCallbackOAuthState = (input: {
      readonly kind: "ad" | "social";
      readonly provider: string;
      readonly request: HttpServerRequest.HttpServerRequest;
    }): Effect.Effect<
      { readonly code: string; readonly oauthState: OAuthConnectStateRecord },
      HttpServerResponse.HttpServerResponse
    > =>
      Effect.gen(function* () {
        const parsedUrl = new URL(input.request.url, config.apiUrl);
        const oauthError = parsedUrl.searchParams.get("error");
        const code = parsedUrl.searchParams.get("code");
        const stateParam = parsedUrl.searchParams.get("state");

        if (oauthError !== null) {
          if (stateParam !== null) {
            const consumed = yield* store
              .consumeOAuthState(stateParam)
              .pipe(Effect.orElseSucceed(() => null));
            if (consumed !== null) {
              return yield* Effect.fail(
                redirectWithQuery(consumed.redirectAfter, { oauth_error: oauthError }),
              );
            }
          }

          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe(
              {
                error: `${input.kind === "ad" ? "Ad OAuth" : "OAuth"} provider returned error: ${oauthError}`,
              },
              { status: 400 },
            ),
          );
        }

        if (code === null || stateParam === null) {
          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe(
              { error: "Missing OAuth code or state parameter" },
              { status: 400 },
            ),
          );
        }

        const oauthState = yield* store
          .consumeOAuthState(stateParam)
          .pipe(Effect.orElseSucceed(() => null));
        if (
          oauthState === null ||
          oauthState.kind !== input.kind ||
          oauthState.provider !== input.provider
        ) {
          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe(
              {
                error:
                  input.kind === "ad"
                    ? "Invalid or expired ad OAuth state"
                    : "Invalid or expired OAuth state",
              },
              { status: 400 },
            ),
          );
        }

        return { code, oauthState };
      });

    const exchangeAuthorizationCode = (input: {
      readonly callbackPath: string;
      readonly code: string;
      readonly codeVerifier?: string;
      readonly creds: OAuthClientCredentials;
      readonly label: string;
      readonly nowMs: number;
      readonly provider: SocialPlatform | AdNetwork;
      readonly tokenUrl: string;
    }) =>
      Effect.gen(function* () {
        const apiBase = config.apiUrl.replace(/\/+$/u, "");
        const tokenReq = buildOAuthTokenPostRequest({
          creds: input.creds,
          extraParams: {
            code: input.code,
            ...(input.codeVerifier !== undefined ? { code_verifier: input.codeVerifier } : {}),
            grant_type: "authorization_code",
            redirect_uri: `${apiBase}${input.callbackPath}`,
          },
          provider: input.provider,
          tokenUrl: input.tokenUrl,
        });

        const tokenRes = yield* publicHttp.execute(tokenReq).pipe(Effect.orElseSucceed(() => null));
        if (tokenRes === null || tokenRes.status < 200 || tokenRes.status >= 300) {
          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe(
              { error: `${input.label} token exchange failed for "${input.provider}"` },
              { status: 502 },
            ),
          );
        }

        const tokenText = yield* tokenRes.text.pipe(Effect.orElseSucceed(() => ""));
        const parsed = yield* parseOAuthTokenPayload(tokenText, input.nowMs, {
          allowInvalidExpiry: true,
        });
        if (parsed === null) {
          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe(
              {
                error: `${input.label} provider "${input.provider}" did not return an access_token`,
              },
              { status: 502 },
            ),
          );
        }

        return parsed;
      });

    const redeemVisitorConnectLink = (input: {
      readonly connectedLabel: string;
      readonly nowMs: number;
      readonly oauthState: OAuthConnectStateRecord;
      readonly sysHeaders: Headers.Headers;
    }): Effect.Effect<void, HttpServerResponse.HttpServerResponse> =>
      Effect.gen(function* () {
        if (input.oauthState.connectTokenHash === null) {
          return;
        }

        const visitor = yield* store
          .findVisitorTokenByHash(input.oauthState.connectTokenHash)
          .pipe(Effect.orElseSucceed(() => null));
        if (
          visitor === null ||
          visitor.kind !== "connect" ||
          visitor.revoked ||
          visitor.expiresAtMs <= input.nowMs
        ) {
          return yield* Effect.fail(
            redirectWithQuery(input.oauthState.redirectAfter, {
              oauth_error: "connect_link_invalid",
            }),
          );
        }

        const useOutcome = yield* peal
          .RecordConnectLinkUse(
            new RecordConnectLinkUse({
              connectedLabel: input.connectedLabel,
              connectLinkId: ConnectLinkId.make(visitor.resourceId),
              tokenDigest: input.oauthState.connectTokenHash,
            }),
            { headers: input.sysHeaders },
          )
          .pipe(Effect.result);

        if (Result.isFailure(useOutcome)) {
          return yield* Effect.fail(
            redirectWithQuery(input.oauthState.redirectAfter, {
              oauth_error: "connect_link_exhausted",
            }),
          );
        }
      });

    const setByoXAppStatus = (workspaceId: string, configured: boolean) =>
      Effect.gen(function* () {
        const sysHeaders = yield* auth.internalSystemHeaders("byo-x-app-config");
        yield* peal
          .SetByoXAppConfigured(
            new SetByoXAppConfigured({
              configured,
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers: sysHeaders },
          )
          .pipe(Effect.ignore);

        const existingBilling = yield* store
          .getWorkspaceBilling(workspaceId)
          .pipe(Effect.orElseSucceed(() => null));
        if (configured || existingBilling !== null) {
          yield* store
            .upsertWorkspaceBilling({
              billingEnabled: existingBilling?.billingEnabled ?? config.billingEnabled,
              byoXAppConfigured: configured,
              stripeCustomerId: existingBilling?.stripeCustomerId ?? null,
              stripeSubscriptionId: existingBilling?.stripeSubscriptionId ?? null,
              tier: existingBilling?.tier ?? "free",
              workspaceId,
            })
            .pipe(Effect.ignore);
        }
      });

    // 1. Provider capability discovery (zero secrets, table-driven)
    yield* router.add("GET", "/api/oauth/providers", () => {
      const socialStatus: Record<string, { readonly configured: boolean; readonly mode: string }> =
        {};
      for (const platform of SocialPlatform.literals) {
        socialStatus[platform] =
          platform === "bluesky"
            ? {
                configured: true,
                mode: Option.isSome(config.blueskyOAuthClientId)
                  ? "app_password_or_oauth"
                  : "app_password",
              }
            : {
                configured: resolveSocialAppCredentials(config, platform, null) !== null,
                mode: "oauth2",
              };
      }

      return Effect.succeed(
        HttpServerResponse.jsonUnsafe({
          ads: {
            google: {
              configured:
                resolveAdAppCredentials(config, "google") !== null &&
                Option.isSome(config.googleAdsDeveloperToken),
              developerTokenConfigured: Option.isSome(config.googleAdsDeveloperToken),
            },
            meta: {
              configured: resolveAdAppCredentials(config, "meta") !== null,
              developerTokenConfigured: true,
            },
          },
          social: socialStatus,
        }),
      );
    });

    // 2. Social OAuth start (all 8 platforms)
    yield* router.add("POST", "/api/oauth/:workspaceId/social/:platform/start", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const rawPlatform = params["platform"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        const platformResult = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
        if (Option.isNone(platformResult)) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Unsupported social platform "${rawPlatform}"` },
            { status: 400 },
          );
        }

        yield* enforceSocialPlanLimitResponse({
          billingEnabledDefault: config.billingEnabled,
          store,
          workspaceId,
        });

        const body = yield* readBoundedJsonBody(request, StartOAuthBodySchema).pipe(
          Effect.orElseSucceed(() => ({ returnTo: undefined })),
        );

        const started = yield* startSocialOAuthFlow({
          platform: platformResult.value,
          ...(body.returnTo !== undefined ? { returnTo: body.returnTo } : {}),
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe(started);
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 3. Social OAuth callback (all 8 platforms)
    yield* router.add("GET", "/api/oauth/social/:platform/callback", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const platformOpt = Schema.decodeUnknownOption(SocialPlatform)(params["platform"] ?? "");
        if (Option.isNone(platformOpt)) {
          return HttpServerResponse.jsonUnsafe({ error: "Unknown platform" }, { status: 400 });
        }
        const platform = platformOpt.value;
        const { code, oauthState } = yield* consumeCallbackOAuthState({
          kind: "social",
          provider: platform,
          request,
        });

        const byoXApp =
          platform === "x"
            ? yield* vault
                .getByoXAppCredentials(oauthState.workspaceId)
                .pipe(Effect.orElseSucceed(() => null))
            : null;
        const creds = resolveSocialAppCredentials(
          config,
          platform,
          byoXApp !== null
            ? { clientId: byoXApp.clientId, clientSecret: Redacted.value(byoXApp.clientSecret) }
            : null,
        );
        if (creds === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: `OAuth credentials for "${platform}" are not configured` },
            { status: 503 },
          );
        }

        const desc = SOCIAL_OAUTH_DESCRIPTORS[platform];
        const nowMs = yield* Clock.currentTimeMillis;
        const exchanged = yield* exchangeAuthorizationCode({
          callbackPath: `/api/oauth/social/${platform}/callback`,
          code,
          ...(desc.pkce === true ? { codeVerifier: oauthState.codeVerifier } : {}),
          creds,
          label: "OAuth",
          nowMs,
          provider: platform,
          tokenUrl: desc.tokenUrl,
        });

        let accessToken = exchanged.accessToken;
        let refreshToken = exchanged.refreshToken;
        let expiresAtMs = exchanged.expiresAtMs;
        let upgradedMetaLongLived = false;

        if (platform === "facebook" || platform === "instagram") {
          const upgraded = yield* upgradeMetaShortLivedToken({
            accessToken,
            clientId: creds.clientId,
            clientSecret: creds.clientSecret,
            nowMs,
            publicHttp,
            tokenUrl: desc.tokenUrl,
          });
          if (upgraded !== null) {
            accessToken = upgraded.accessToken;
            expiresAtMs = upgraded.expiresAtMs;
            upgradedMetaLongLived = upgraded.isLongLived;
          }
          refreshToken = accessToken;
        } else if (platform === "threads" && creds.clientSecret.length > 0) {
          const upgraded = yield* upgradeThreadsShortLivedToken({
            accessToken,
            clientSecret: creds.clientSecret,
            nowMs,
            publicHttp,
          });
          if (upgraded !== null) {
            accessToken = upgraded.accessToken;
            expiresAtMs = upgraded.expiresAtMs;
          }
        }

        const exceededLimit = yield* findExceededSocialAccountLimit({
          billingEnabledDefault: config.billingEnabled,
          store,
          workspaceId: oauthState.workspaceId,
        });
        if (exceededLimit !== null) {
          return redirectWithQuery(oauthState.redirectAfter, { oauth_error: "plan_limit_reached" });
        }

        const profile = yield* resolveSocialProfile(
          publicHttp,
          platform,
          accessToken,
          exchanged.raw,
        );
        const sysHeaders = yield* auth.internalSystemHeaders("oauth-connect-callback");

        yield* redeemVisitorConnectLink({
          connectedLabel: `${platform}:${profile.handle}`,
          nowMs,
          oauthState,
          sysHeaders,
        });

        const socialAccountId = SocialAccountId.make(`soc_${platform}_${randomTokenHex(6)}`);
        const storedAccessToken = profile.effectiveAccessToken ?? accessToken;
        const storedExpiresAtMs =
          (platform === "facebook" || platform === "instagram") &&
          profile.effectiveAccessToken !== undefined &&
          upgradedMetaLongLived
            ? null
            : expiresAtMs;

        yield* vault
          .storeSocialCredential({
            accountRefId: socialAccountId,
            credentials: {
              accessToken: Redacted.make(storedAccessToken),
              externalAccountId: profile.externalAccountId,
              handle: profile.handle,
            },
            expiresAtMs: storedExpiresAtMs,
            platform,
            refreshToken: refreshToken !== null ? Redacted.make(refreshToken) : null,
            scopes: exchanged.scope ?? desc.defaultScopes,
            workspaceId: oauthState.workspaceId,
            xAnalyticsOptIn: false,
          })
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
            ),
          );

        const connectOutcome = yield* peal
          .ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: profile.displayName,
              externalAccountId: profile.externalAccountId,
              handle: profile.handle,
              loginKind: null,
              platform,
              socialAccountId,
              tokenExpiresAt:
                storedExpiresAtMs !== null ? DateTime.makeUnsafe(storedExpiresAtMs) : null,
              vaultRef: `vault:${oauthState.workspaceId}:${socialAccountId}`,
              workspaceId: WorkspaceId.make(oauthState.workspaceId),
            }),
            { headers: sysHeaders },
          )
          .pipe(Effect.result);

        if (Result.isFailure(connectOutcome)) {
          yield* vault.deleteCredential(socialAccountId).pipe(Effect.ignore);
          return redirectWithQuery(oauthState.redirectAfter, { oauth_error: "connect_failed" });
        }

        yield* recordOwnerAudit({
          action: "connection.social.connected",
          category: "workspace",
          metadata: { handle: profile.handle, platform, socialAccountId },
          store,
          targetId: socialAccountId,
          userId: "oauth-callback",
          workspaceId: oauthState.workspaceId,
        });

        return redirectWithQuery(oauthState.redirectAfter, { accountId: socialAccountId });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 4. Bluesky App-Password direct connect (AT Protocol com.atproto.server.createSession)
    yield* router.add("POST", "/api/oauth/:workspaceId/social/bluesky/connect", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        yield* enforceSocialPlanLimitResponse({
          billingEnabledDefault: config.billingEnabled,
          store,
          workspaceId,
        });

        const body = yield* readBoundedJsonBody(request, BlueskyConnectBodySchema);
        const rawService = (body.serviceUrl ?? "https://bsky.social").trim().replace(/\/+$/u, "");
        const validated = yield* validateOutboundUrl(rawService).pipe(
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Invalid Bluesky PDS URL: ${err.reason}` },
              { status: 400 },
            ),
          ),
        );

        const sessionPayload = yield* Schema.encodeEffect(BlueskySessionRequestJson)({
          identifier: body.identifier.trim(),
          password: body.appPassword,
        }).pipe(
          Effect.mapError(() =>
            HttpServerResponse.jsonUnsafe(
              { error: "Invalid Bluesky credentials" },
              { status: 400 },
            ),
          ),
        );

        const sessionReq = HttpClientRequest.post(
          `${validated.origin}/xrpc/com.atproto.server.createSession`,
        ).pipe(
          HttpClientRequest.setHeader("content-type", "application/json"),
          HttpClientRequest.bodyText(sessionPayload, "application/json"),
        );

        const res = yield* publicHttp.execute(sessionReq).pipe(Effect.orElseSucceed(() => null));
        if (res === null || res.status < 200 || res.status >= 300) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Bluesky rejected the identifier or App Password" },
            { status: 401 },
          );
        }

        const text = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
        const session = yield* decodeJsonResponse(text, BlueskySessionResponseSchema);
        if (session === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Unexpected response from Bluesky PDS" },
            { status: 502 },
          );
        }

        const socialAccountId = SocialAccountId.make(`soc_bluesky_${randomTokenHex(6)}`);
        const handle = session.handle.startsWith("@") ? session.handle : `@${session.handle}`;
        const blueskyExpiresAtMs = decodeJwtExpiryMs(session.accessJwt);

        yield* vault
          .storeSocialCredential({
            accountRefId: socialAccountId,
            credentials: {
              accessToken: Redacted.make(session.accessJwt),
              externalAccountId: session.did,
              handle,
              serviceUrl: validated.origin,
            },
            expiresAtMs: blueskyExpiresAtMs,
            platform: "bluesky",
            refreshToken:
              session.refreshJwt !== undefined ? Redacted.make(session.refreshJwt) : null,
            scopes: "atproto.app-password",
            workspaceId,
            xAnalyticsOptIn: false,
          })
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
            ),
          );

        const sysHeaders = yield* auth.internalSystemHeaders("bluesky-connect");
        const connectOutcome = yield* peal
          .ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: session.handle,
              externalAccountId: session.did,
              handle,
              loginKind: null,
              platform: "bluesky",
              socialAccountId,
              tokenExpiresAt:
                blueskyExpiresAtMs !== null ? DateTime.makeUnsafe(blueskyExpiresAtMs) : null,
              vaultRef: `vault:${workspaceId}:${socialAccountId}`,
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers: sysHeaders },
          )
          .pipe(Effect.result);

        if (Result.isFailure(connectOutcome)) {
          yield* vault.deleteCredential(socialAccountId).pipe(Effect.ignore);
          return HttpServerResponse.jsonUnsafe(
            { error: "Failed to register Bluesky account in workspace" },
            { status: 400 },
          );
        }

        yield* recordOwnerAudit({
          action: "connection.bluesky.connected",
          category: "workspace",
          metadata: { did: session.did, handle, socialAccountId },
          store,
          targetId: socialAccountId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe(
          {
            did: session.did,
            displayName: session.handle,
            handle,
            platform: "bluesky",
            socialAccountId,
          },
          { status: 201 },
        );
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 5. BYO X App credentials CRUD (enables verified `"byoApp"` X billing mode for link posts on Cloud)
    yield* router.add("GET", "/api/oauth/:workspaceId/social/x/byo-app", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        yield* requireHumanOwnerActor(request.headers, workspaceId);

        const existing = yield* store
          .getByoXApp(workspaceId)
          .pipe(Effect.orElseSucceed(() => null));

        return HttpServerResponse.jsonUnsafe({
          clientId: existing?.clientId ?? null,
          configured: existing !== null,
          updatedAtIso: existing?.updatedAtIso ?? null,
        });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    yield* router.add("PUT", "/api/oauth/:workspaceId/social/x/byo-app", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, ByoXAppBodySchema);
        const clientId = body.clientId.trim();
        const clientSecret = body.clientSecret.trim();

        if (clientId.length < 4 || clientSecret.length < 8) {
          return HttpServerResponse.jsonUnsafe(
            { error: "BYO X App requires a valid clientId and clientSecret" },
            { status: 400 },
          );
        }

        yield* vault
          .storeByoXAppCredentials({
            clientId,
            clientSecret: Redacted.make(clientSecret),
            workspaceId,
          })
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
            ),
          );

        yield* setByoXAppStatus(workspaceId, true);

        yield* recordOwnerAudit({
          action: "connection.x.byo_app_configured",
          category: "keys",
          metadata: { clientId },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({ clientId, configured: true });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    yield* router.add("DELETE", "/api/oauth/:workspaceId/social/x/byo-app", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        yield* vault.deleteByoXAppCredentials(workspaceId).pipe(Effect.ignore);
        yield* setByoXAppStatus(workspaceId, false);

        yield* recordOwnerAudit({
          action: "connection.x.byo_app_removed",
          category: "keys",
          metadata: { configured: false },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({ configured: false });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 6. Meta & Google Ads OAuth start
    yield* router.add("POST", "/api/oauth/:workspaceId/ads/:network/start", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const rawNetwork = params["network"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        const networkOpt = Schema.decodeUnknownOption(AdNetwork)(rawNetwork);
        if (Option.isNone(networkOpt)) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Unsupported ad network "${rawNetwork}"` },
            { status: 400 },
          );
        }

        const body = yield* readBoundedJsonBody(request, StartOAuthBodySchema).pipe(
          Effect.orElseSucceed(() => ({ returnTo: undefined })),
        );

        const started = yield* startAdOAuthFlow({
          network: networkOpt.value,
          ...(body.returnTo !== undefined ? { returnTo: body.returnTo } : {}),
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe(started);
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 7. Meta & Google Ads OAuth callback (always connects strictly in `connectedReadOnly` with $0 caps!)
    yield* router.add("GET", "/api/oauth/ads/:network/callback", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const networkOpt = Schema.decodeUnknownOption(AdNetwork)(params["network"] ?? "");
        if (Option.isNone(networkOpt)) {
          return HttpServerResponse.jsonUnsafe({ error: "Unknown ad network" }, { status: 400 });
        }
        const network = networkOpt.value;
        const { code, oauthState } = yield* consumeCallbackOAuthState({
          kind: "ad",
          provider: network,
          request,
        });

        const creds = resolveAdAppCredentials(config, network);
        if (creds === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: `OAuth credentials for "${network}" Ads are not configured` },
            { status: 503 },
          );
        }

        const desc = AD_OAUTH_DESCRIPTORS[network];
        const nowMs = yield* Clock.currentTimeMillis;
        const exchanged = yield* exchangeAuthorizationCode({
          callbackPath: `/api/oauth/ads/${network}/callback`,
          code,
          creds,
          label: "Ad OAuth",
          nowMs,
          provider: network,
          tokenUrl: desc.tokenUrl,
        });

        let accessToken = exchanged.accessToken;
        let expiresAtMs = exchanged.expiresAtMs;
        if (network === "meta") {
          const upgraded = yield* upgradeMetaShortLivedToken({
            accessToken,
            clientId: creds.clientId,
            clientSecret: creds.clientSecret,
            nowMs,
            publicHttp,
            tokenUrl: desc.tokenUrl,
          });
          if (upgraded !== null) {
            accessToken = upgraded.accessToken;
            expiresAtMs = upgraded.expiresAtMs;
          }
        }

        const profile = yield* resolveAdAccountProfile(
          publicHttp,
          network,
          accessToken,
          config.googleAdsDeveloperToken,
        );
        const sysHeaders = yield* auth.internalSystemHeaders("ad-oauth-callback");

        yield* redeemVisitorConnectLink({
          connectedLabel: `${network}:${profile.displayName}`,
          nowMs,
          oauthState,
          sysHeaders,
        });

        const adAccountId = AdAccountId.make(`ad_${network}_${randomTokenHex(6)}`);

        yield* vault
          .storeAdCredential({
            accountRefId: adAccountId,
            credentials: {
              accessToken: Redacted.make(accessToken),
              externalAccountId: profile.externalAccountId,
            },
            expiresAtMs,
            network,
            refreshToken:
              exchanged.refreshToken !== null ? Redacted.make(exchanged.refreshToken) : null,
            workspaceId: oauthState.workspaceId,
          })
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
            ),
          );

        const connectOutcome = yield* peal
          .ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId,
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: profile.displayName,
              externalAccountId: profile.externalAccountId,
              network,
              vaultRef: `vault:${oauthState.workspaceId}:${adAccountId}`,
              workspaceId: WorkspaceId.make(oauthState.workspaceId),
            }),
            { headers: sysHeaders },
          )
          .pipe(Effect.result);

        if (Result.isFailure(connectOutcome)) {
          yield* vault.deleteCredential(adAccountId).pipe(Effect.ignore);
          return redirectWithQuery(oauthState.redirectAfter, { oauth_error: "connect_failed" });
        }

        yield* recordOwnerAudit({
          action: "connection.ads.connected",
          category: "workspace",
          metadata: {
            adAccountId,
            externalAccountId: profile.externalAccountId,
            network,
          },
          store,
          targetId: adAccountId,
          userId: "ad-oauth-callback",
          workspaceId: oauthState.workspaceId,
        });

        return redirectWithQuery(oauthState.redirectAfter, { accountId: adAccountId });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );
  }),
);
