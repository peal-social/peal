import {
  ConnectAdAccount,
  ConnectSocialAccount,
  PealApi,
  RecordConnectLinkUse,
  SetByoXAppConfigured,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { AdAccountId, ConnectLinkId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import { entitlementsFor } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp, validateOutboundUrl } from "../outbound/PublicHttp.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";
import { redactTelemetryText } from "../telemetry/Observability.ts";
import { extractPostHogSessionId, PostHogService } from "../telemetry/PostHogService.ts";
import {
  randomBase64Url,
  randomTokenHex,
  readBoundedJsonBody,
  readBoundedRequestText,
  recordOwnerAudit,
  requireHumanOwnerActor,
  resolveSafeAppRedirectUrl,
  sha256Base64Url,
} from "./HttpHelpers.ts";
import {
  AD_OAUTH_DESCRIPTORS,
  BlueskySessionRequestJson,
  BlueskySessionResponseSchema,
  LINKEDIN_API_VERSION,
  LINKEDIN_PAGE_SCOPES,
  LINKEDIN_PROFILE_SCOPES,
  META_GRAPH_API_VERSION,
  OAUTH_STATE_TTL_MS,
  SOCIAL_OAUTH_DESCRIPTORS,
  decodeJsonResponse,
  decodeJwtExpiryMs,
  encodeBasicAuth,
  inferLinkedInLoginKind,
  parseOAuthTokenResponse,
  resolveAdAppCredentials,
  resolveSocialAppCredentials,
  resolveSocialOAuthScopes,
} from "./oauth/descriptors.ts";
import {
  OAuthProfileLookupError,
  resolveAdAccountProfile,
  resolveMetaAppScopedUserId,
  resolveSocialProfile,
} from "./oauth/profiles.ts";
import {
  OAuthTokenRefreshError,
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
  upgradeMetaShortLivedToken,
  upgradeThreadsShortLivedToken,
} from "./oauth/refresh.ts";
import type { RefreshedOAuthToken } from "./oauth/refresh.ts";

export {
  LINKEDIN_API_VERSION,
  LINKEDIN_PAGE_SCOPES,
  LINKEDIN_PROFILE_SCOPES,
  META_GRAPH_API_VERSION,
  OAuthProfileLookupError,
  OAuthTokenRefreshError,
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  inferLinkedInLoginKind,
  parseOAuthTokenResponse,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
  resolveAdAccountProfile,
  resolveMetaAppScopedUserId,
  resolveSocialOAuthScopes,
  resolveSocialProfile,
};
export type { RefreshedOAuthToken };

const OAUTH_STATE_COOKIE_NAME = "peal_oauth_state";
const OAUTH_STATE_COOKIE_MAX_AGE_SEC = Math.floor(OAUTH_STATE_TTL_MS / 1000);
const SAFE_OAUTH_ERROR_CODE_RE = /^[a-z0-9_.-]{1,64}$/iu;

export const oauthFailuresCounter = Metric.counter("peal.oauth.failures", {
  description: "Total OAuth connect failure redirects by provider and safe error code",
  incremental: true,
});

/** Sanitizes an OAuth error code for low-cardinality metrics and structured logs. */
export const sanitizeOAuthErrorCode = (rawErrorCode: string): string => {
  const trimmed = rawErrorCode.trim().toLowerCase();

  return SAFE_OAUTH_ERROR_CODE_RE.test(trimmed) ? trimmed : "provider_error";
};

/**
 * Emits a structured redacted warning and increments `peal.oauth.failures` before an
 * `?oauth_error=...` failure redirect. Never logs tokens, authorization codes, state values,
 * or raw query strings.
 */
export const recordOAuthFailure = (input: {
  readonly errorCode: string;
  readonly kind: "ad" | "social";
  readonly provider: string;
  readonly reason?: string;
}): Effect.Effect<string> => {
  const safeCode = sanitizeOAuthErrorCode(input.errorCode);
  const redactedReason =
    input.reason !== undefined && input.reason.trim().length > 0
      ? redactTelemetryText(input.reason.trim()).slice(0, 300)
      : undefined;

  return Metric.update(
    oauthFailuresCounter.pipe(
      Metric.withAttributes({
        error_code: safeCode,
        provider: input.provider,
      }),
    ),
    1,
  ).pipe(
    Effect.andThen(
      Effect.logWarning("OAuth connect flow failed").pipe(
        Effect.annotateLogs({
          error_code: safeCode,
          kind: input.kind,
          provider: input.provider,
          ...(redactedReason !== undefined ? { reason: redactedReason } : {}),
        }),
      ),
    ),
    Effect.as(safeCode),
  );
};

const isHttpsUrl = (rawUrl: string): boolean => {
  try {
    return new URL(rawUrl).protocol === "https:";
  } catch {
    return false;
  }
};

const isCrossSiteHttps = (appUrl: string, apiUrl: string): boolean => {
  try {
    const app = new URL(appUrl);
    const api = new URL(apiUrl);
    if (app.protocol !== "https:" || api.protocol !== "https:") {
      return false;
    }

    const appHost = app.hostname.toLowerCase();
    const apiHost = api.hostname.toLowerCase();
    if (appHost === apiHost) {
      return false;
    }

    const appSite = appHost.split(".").slice(-2).join(".");
    const apiSite = apiHost.split(".").slice(-2).join(".");
    return appSite !== apiSite;
  } catch {
    return false;
  }
};

export const formatOAuthStateSetCookie = (
  value: string,
  appUrl: string,
  apiUrl: string,
  maxAgeSec = OAUTH_STATE_COOKIE_MAX_AGE_SEC,
): string => {
  const crossSite = isCrossSiteHttps(appUrl, apiUrl);
  const parts = [
    `${OAUTH_STATE_COOKIE_NAME}=${value}`,
    "HttpOnly",
    "Path=/api/oauth",
    `Max-Age=${String(maxAgeSec)}`,
    crossSite ? "SameSite=None" : "SameSite=Lax",
  ];
  if (crossSite || isHttpsUrl(apiUrl)) {
    parts.push("Secure");
  }
  return parts.join("; ");
};

export const setOAuthStateCookie = (
  response: HttpServerResponse.HttpServerResponse,
  state: string,
  appUrl: string,
  apiUrl: string,
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.setHeader(
    response,
    "set-cookie",
    formatOAuthStateSetCookie(state, appUrl, apiUrl, OAUTH_STATE_COOKIE_MAX_AGE_SEC),
  );

const readCookieValue = (cookieHeader: string | undefined, name: string): string | null => {
  if (cookieHeader === undefined || cookieHeader.length === 0) {
    return null;
  }

  for (const rawPair of cookieHeader.split(";")) {
    const eqIndex = rawPair.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = rawPair.slice(0, eqIndex).trim();
    if (key === name) {
      return rawPair.slice(eqIndex + 1).trim();
    }
  }

  return null;
};

const constantTimeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) {
    return false;
  }

  let diff = 0;
  for (let idx = 0; idx < a.length; idx += 1) {
    diff |= (a.codePointAt(idx) ?? 0) ^ (b.codePointAt(idx) ?? 0);
  }
  return diff === 0;
};

const clearOAuthStateCookie = (
  response: HttpServerResponse.HttpServerResponse,
  appUrl: string,
  apiUrl: string,
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.setHeader(
    response,
    "set-cookie",
    formatOAuthStateSetCookie("", appUrl, apiUrl, 0),
  );

const StartOAuthBodySchema = Schema.Struct({
  loginKind: Schema.optional(SocialLoginKind),
  returnTo: Schema.optional(Schema.String),
});

const LINKEDIN_PAGE_STATE_PREFIX = "ost_linkedinPage_";

const resolveEffectiveSocialLoginKind = (
  config: ServerConfig["Service"],
  platform: SocialPlatform,
  requested: SocialLoginKind | null | undefined,
): Option.Option<SocialLoginKind | null> => {
  if (platform === "linkedin") {
    if (requested === undefined || requested === null) {
      const hasProfileCreds =
        resolveSocialAppCredentials(config, "linkedin", null, "linkedinProfile") !== null;
      const hasPagesCreds =
        resolveSocialAppCredentials(config, "linkedin", null, "linkedinPage") !== null;
      if (!hasProfileCreds && hasPagesCreds) {
        return Option.some("linkedinPage");
      }

      return Option.some("linkedinProfile");
    }
    if (requested === "linkedinProfile") {
      return Option.some("linkedinProfile");
    }
    if (requested === "linkedinPage") {
      return Option.some("linkedinPage");
    }
    return Option.none();
  }

  if (requested === undefined || requested === null) {
    return Option.some(null);
  }

  if ((platform === "facebook" || platform === "instagram") && requested === "facebookLogin") {
    return Option.some("facebookLogin");
  }

  return Option.none();
};

const extractLoginKindFromState = (
  platform: SocialPlatform,
  state: string,
): SocialLoginKind | null => {
  if (platform === "linkedin") {
    return state.startsWith(LINKEDIN_PAGE_STATE_PREFIX) ? "linkedinPage" : "linkedinProfile";
  }

  return null;
};

const BlueskyConnectBodySchema = Schema.Struct({
  appPassword: Schema.NonEmptyString,
  identifier: Schema.NonEmptyString,
  serviceUrl: Schema.optional(Schema.String),
});

const ByoXAppBodySchema = Schema.Struct({
  clientId: Schema.NonEmptyString,
  clientSecret: Schema.NonEmptyString,
});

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

/**
 * Shared helper starting a Social OAuth 2.0 / PKCE flow for workspace owners or verified client connect links.
 */
export const startSocialOAuthFlow = (input: {
  readonly connectTokenHash?: string | null;
  readonly loginKind?: SocialLoginKind | null;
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
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;

    const effectiveLoginKindOpt = resolveEffectiveSocialLoginKind(
      config,
      input.platform,
      input.loginKind,
    );
    if (Option.isNone(effectiveLoginKindOpt)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error: `Unsupported loginKind "${String(input.loginKind)}" for platform "${input.platform}"`,
          },
          { status: 400 },
        ),
      );
    }
    const effectiveLoginKind = effectiveLoginKindOpt.value;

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
      effectiveLoginKind,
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

    const redirectReturnTo = resolveSafeAppRedirectUrl(
      input.returnTo,
      `/${encodeURIComponent(input.workspaceId)}/settings/connections?connected=${encodeURIComponent(input.platform)}`,
      config.appUrl,
    );
    if (redirectReturnTo === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Invalid returnTo redirect URL" }, { status: 400 }),
      );
    }

    const state =
      effectiveLoginKind === "linkedinPage"
        ? `${LINKEDIN_PAGE_STATE_PREFIX}${randomTokenHex(24)}`
        : `ost_${randomTokenHex(24)}`;
    const codeVerifier = randomBase64Url(48);
    const codeChallenge = yield* sha256Base64Url(codeVerifier);
    const nowMs = yield* Clock.currentTimeMillis;

    yield* store
      .saveOAuthState({
        codeVerifier,
        connectTokenHash: input.connectTokenHash ?? null,
        expiresAtMs: nowMs + OAUTH_STATE_TTL_MS,
        kind: "social",
        provider: input.platform,
        redirectAfter: redirectReturnTo,
        state,
        workspaceId: input.workspaceId,
      })
      .pipe(
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
        ),
      );

    const apiBase = stripTrailingSlashes(config.apiUrl);
    const callbackUrl = `${apiBase}/api/oauth/social/${input.platform}/callback`;
    const desc = SOCIAL_OAUTH_DESCRIPTORS[input.platform];
    const scopes = resolveSocialOAuthScopes(input.platform, effectiveLoginKind);
    const url = new URL(desc.authUrl);

    if (input.platform === "tiktok") {
      url.searchParams.set("client_key", creds.clientId);
    } else {
      url.searchParams.set("client_id", creds.clientId);
    }
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", scopes);
    url.searchParams.set("state", state);

    if (input.platform === "x" || input.platform === "tiktok" || input.platform === "bluesky") {
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
    }

    if (input.platform === "youtube") {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
    }

    return { authorizationUrl: url.toString(), state };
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
    const store = yield* OperationalStore;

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

    const redirectReturnTo = resolveSafeAppRedirectUrl(
      input.returnTo,
      `/${encodeURIComponent(input.workspaceId)}/ads?connected=${encodeURIComponent(input.network)}`,
      config.appUrl,
    );
    if (redirectReturnTo === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Invalid returnTo redirect URL" }, { status: 400 }),
      );
    }

    const state = `oad_${randomTokenHex(24)}`;
    const codeVerifier = randomBase64Url(48);
    const nowMs = yield* Clock.currentTimeMillis;

    yield* store
      .saveOAuthState({
        codeVerifier,
        connectTokenHash: input.connectTokenHash ?? null,
        expiresAtMs: nowMs + OAUTH_STATE_TTL_MS,
        kind: "ad",
        provider: input.network,
        redirectAfter: redirectReturnTo,
        state,
        workspaceId: input.workspaceId,
      })
      .pipe(
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
        ),
      );

    const apiBase = stripTrailingSlashes(config.apiUrl);
    const callbackUrl = `${apiBase}/api/oauth/ads/${input.network}/callback`;
    const desc = AD_OAUTH_DESCRIPTORS[input.network];
    const url = new URL(desc.authUrl);
    url.searchParams.set("client_id", creds.clientId);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", desc.scopes);
    url.searchParams.set("state", state);

    if (input.network === "google") {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
    }

    return { authorizationUrl: url.toString(), state };
  });

/**
 * Day-1 Social & Ads OAuth onboarding routes covering all 8 social platforms
 * (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky + Bluesky App Password + BYO X App)
 * and both Meta Ads & Google Ads (project-level GCP Access Levels; optional legacy `GOOGLE_ADS_DEVELOPER_TOKEN`).
 */
export const OAuthConnectRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const publicHttp = yield* PublicHttp;
    const maybePostHog = yield* Effect.serviceOption(PostHogService);

    const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(TokenVault, vault),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PealApi.Client, peal),
        Effect.provideService(PublicHttp, publicHttp),
      );

    const maybeClearCookie = (
      response: HttpServerResponse.HttpServerResponse,
      shouldClear: boolean,
    ) => (shouldClear ? clearOAuthStateCookie(response, config.appUrl, config.apiUrl) : response);

    // 1. Provider capability discovery (zero secrets)
    const oauthProvidersResponse = HttpServerResponse.jsonUnsafe({
      ads: {
        google: {
          configured: resolveAdAppCredentials(config, "google") !== null,
          developerTokenConfigured: Option.isSome(config.googleAdsDeveloperToken),
        },
        meta: {
          configured: resolveAdAppCredentials(config, "meta") !== null,
          developerTokenConfigured: true,
        },
      },
      social: {
        bluesky: {
          configured: true,
          mode: Option.isSome(config.blueskyOAuthClientId)
            ? "app_password_or_oauth"
            : "app_password",
        },
        facebook: {
          configured: resolveSocialAppCredentials(config, "facebook", null) !== null,
          mode: "oauth2",
        },
        instagram: {
          configured: resolveSocialAppCredentials(config, "instagram", null) !== null,
          mode: "oauth2",
        },
        linkedin: {
          configured:
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinProfile") !== null ||
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinPage") !== null,
          mode: "oauth2",
          pagesConfigured:
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinPage") !== null,
          profileConfigured:
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinProfile") !== null,
        },
        threads: {
          configured: resolveSocialAppCredentials(config, "threads", null) !== null,
          mode: "oauth2",
        },
        tiktok: {
          configured: resolveSocialAppCredentials(config, "tiktok", null) !== null,
          mode: "oauth2",
        },
        x: {
          configured: resolveSocialAppCredentials(config, "x", null) !== null,
          mode: "oauth2",
        },
        youtube: {
          configured: resolveSocialAppCredentials(config, "youtube", null) !== null,
          mode: "oauth2",
        },
      },
    });
    yield* router.add("GET", "/api/oauth/providers", () => Effect.succeed(oauthProvidersResponse));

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

        // Enforce plan social account limit before sending user through external OAuth consent.
        if (
          owner.actor._tag === "Member" &&
          owner.actor.entitlements !== undefined &&
          owner.actor.entitlements.maxSocialAccounts !== null &&
          owner.actor.entitlements.activeSocialAccountCount >=
            owner.actor.entitlements.maxSocialAccounts
        ) {
          return HttpServerResponse.jsonUnsafe(
            {
              error: `Plan limit reached (${String(owner.actor.entitlements.maxSocialAccounts)} connected social accounts). Upgrade plan to connect more accounts.`,
            },
            { status: 403 },
          );
        }

        const rawStartBody = yield* readBoundedRequestText(request, 64 * 1024);
        const body: typeof StartOAuthBodySchema.Type =
          rawStartBody.trim().length === 0
            ? {}
            : yield* Schema.decodeEffect(Schema.fromJsonString(StartOAuthBodySchema))(
                rawStartBody,
              ).pipe(
                Effect.mapError((err) =>
                  HttpServerResponse.jsonUnsafe(
                    { error: `Invalid OAuth start payload: ${String(err)}` },
                    { status: 400 },
                  ),
                ),
              );

        const started = yield* startSocialOAuthFlow({
          ...(body.loginKind !== undefined ? { loginKind: body.loginKind } : {}),
          platform: platformResult.value,
          ...(body.returnTo !== undefined ? { returnTo: body.returnTo } : {}),
          userId: owner.userId,
          workspaceId,
        });

        return setOAuthStateCookie(
          HttpServerResponse.jsonUnsafe(started),
          started.state,
          config.appUrl,
          config.apiUrl,
        );
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 3. Social OAuth callback (all 8 platforms)
    yield* router.add("GET", "/api/oauth/social/:platform/callback", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const rawPlatform = params["platform"] ?? "";
        const platformOpt = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
        if (Option.isNone(platformOpt)) {
          return HttpServerResponse.jsonUnsafe({ error: "Unknown platform" }, { status: 400 });
        }
        const platform = platformOpt.value;
        const parsedUrl = new URL(request.url, config.apiUrl);
        const oauthError = parsedUrl.searchParams.get("error");
        const code = parsedUrl.searchParams.get("code");
        const stateParam = parsedUrl.searchParams.get("state");
        const stateCookie = readCookieValue(request.headers["cookie"], OAUTH_STATE_COOKIE_NAME);
        const hasStateCookie = stateCookie !== null;

        if (oauthError !== null) {
          if (stateParam !== null) {
            if (stateCookie === null || !constantTimeEqual(stateCookie, stateParam)) {
              return HttpServerResponse.jsonUnsafe(
                { error: "Invalid or missing OAuth state cookie" },
                { status: 400 },
              );
            }
            const consumed = yield* store
              .consumeOAuthState(stateParam, { kind: "social", provider: platform })
              .pipe(Effect.orElseSucceed(() => null));
            if (consumed !== null && consumed.kind === "social" && consumed.provider === platform) {
              yield* recordOAuthFailure({
                errorCode: oauthError,
                kind: "social",
                provider: platform,
              });
              return clearOAuthStateCookie(
                HttpServerResponse.redirect(
                  appendRedirectQuery(consumed.redirectAfter, { oauth_error: oauthError }),
                  { status: 302 },
                ),
                config.appUrl,
                config.apiUrl,
              );
            }
          }

          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth provider returned error: ${oauthError}` },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (code === null || stateParam === null) {
          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Missing OAuth code or state parameter" },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (stateCookie === null || !constantTimeEqual(stateCookie, stateParam)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid or missing OAuth state cookie" },
            { status: 400 },
          );
        }

        const oauthState = yield* store
          .consumeOAuthState(stateParam, { kind: "social", provider: platform })
          .pipe(Effect.orElseSucceed(() => null));
        if (
          oauthState === null ||
          oauthState.kind !== "social" ||
          oauthState.provider !== platform
        ) {
          return clearOAuthStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Invalid or expired OAuth state" },
              { status: 400 },
            ),
            config.appUrl,
            config.apiUrl,
          );
        }

        const respond = (res: HttpServerResponse.HttpServerResponse) =>
          clearOAuthStateCookie(res, config.appUrl, config.apiUrl);

        const loginKind = extractLoginKindFromState(platform, oauthState.state);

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
          loginKind,
        );
        if (creds === null) {
          return respond(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth credentials for "${platform}" are not configured` },
              { status: 503 },
            ),
          );
        }

        const apiBase = stripTrailingSlashes(config.apiUrl);
        const callbackUrl = `${apiBase}/api/oauth/social/${platform}/callback`;
        const desc = SOCIAL_OAUTH_DESCRIPTORS[platform];

        const form = new URLSearchParams();
        form.set("grant_type", "authorization_code");
        form.set("code", code);
        form.set("redirect_uri", callbackUrl);
        if (platform === "tiktok") {
          form.set("client_key", creds.clientId);
          form.set("client_secret", creds.clientSecret);
        } else {
          form.set("client_id", creds.clientId);
          if (creds.clientSecret.length > 0 && platform !== "x") {
            form.set("client_secret", creds.clientSecret);
          }
        }
        if (platform === "x" || platform === "tiktok" || platform === "bluesky") {
          form.set("code_verifier", oauthState.codeVerifier);
        }

        let tokenReq = HttpClientRequest.post(desc.tokenUrl).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
        );
        if (platform === "x" && creds.clientSecret.length > 0) {
          const basic = encodeBasicAuth(creds.clientId, creds.clientSecret);
          tokenReq = HttpClientRequest.setHeader(tokenReq, "authorization", `Basic ${basic}`);
        }

        const tokenRes = yield* publicHttp.execute(tokenReq).pipe(Effect.orElseSucceed(() => null));
        if (tokenRes === null || tokenRes.status < 200 || tokenRes.status >= 300) {
          return respond(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth token exchange failed for "${platform}"` },
              { status: 502 },
            ),
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const tokenText = yield* tokenRes.text.pipe(Effect.orElseSucceed(() => ""));
        const parsedToken = yield* parseOAuthTokenResponse({
          nowMs,
          providerLabel: platform,
          rawText: tokenText,
        }).pipe(Effect.orElseSucceed(() => null));
        if (parsedToken === null) {
          return respond(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth provider "${platform}" did not return a valid access_token` },
              { status: 502 },
            ),
          );
        }

        let accessToken = parsedToken.accessToken;
        let refreshToken = parsedToken.refreshToken;
        let expiresAtMs = parsedToken.expiresAtMs;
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

        const scopes = parsedToken.scope ?? resolveSocialOAuthScopes(platform, loginKind);

        // Enforce plan social account limit atomically at callback time (covers concurrent
        // owner OAuth starts and public visitor Connect Link flows).
        const billing = yield* store
          .getWorkspaceBilling(oauthState.workspaceId)
          .pipe(Effect.orElseSucceed(() => null));
        const billingEnabled = billing?.billingEnabled ?? config.billingEnabled;
        const planEntitlement = entitlementsFor(billing?.tier ?? "free", billingEnabled);
        if (planEntitlement.maxSocialAccounts !== null) {
          const activeCount = yield* store
            .countWorkspaceTokens(oauthState.workspaceId, "social")
            .pipe(Effect.orElseSucceed(() => 0));
          if (activeCount >= planEntitlement.maxSocialAccounts) {
            yield* recordOAuthFailure({
              errorCode: "plan_limit_reached",
              kind: "social",
              provider: platform,
            });
            return respond(
              HttpServerResponse.redirect(
                appendRedirectQuery(oauthState.redirectAfter, {
                  oauth_error: "plan_limit_reached",
                }),
                { status: 302 },
              ),
            );
          }
        }

        const profileOutcome = yield* resolveSocialProfile(
          publicHttp,
          platform,
          accessToken,
          parsedToken.data,
          loginKind,
        ).pipe(Effect.result);
        if (Result.isFailure(profileOutcome)) {
          yield* recordOAuthFailure({
            errorCode: profileOutcome.failure.code,
            kind: "social",
            provider: platform,
            reason: profileOutcome.failure.reason,
          });
          return respond(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: profileOutcome.failure.code,
              }),
              { status: 302 },
            ),
          );
        }
        const profile = profileOutcome.success;

        const socialAccountId = SocialAccountId.make(`soc_${platform}_${randomTokenHex(6)}`);
        const storedAccessToken = profile.effectiveAccessToken ?? accessToken;
        // Meta Page Access Tokens derived from a long-lived User token do not expire.
        const storedExpiresAtMs =
          (platform === "facebook" || platform === "instagram") &&
          profile.effectiveAccessToken !== undefined &&
          upgradedMetaLongLived
            ? null
            : expiresAtMs;

        // Validate domain command payload before redeeming a visitor Connect Link.
        const connectCommandOpt = Schema.decodeOption(Schema.NonEmptyString)(
          profile.externalAccountId,
        );
        if (Option.isNone(connectCommandOpt)) {
          yield* recordOAuthFailure({
            errorCode: "profile_lookup_failed",
            kind: "social",
            provider: platform,
          });
          return respond(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: "profile_lookup_failed",
              }),
              { status: 302 },
            ),
          );
        }

        const sysHeaders = yield* auth.internalSystemHeaders("oauth-connect-callback");

        // Validate visitor token first; redeem atomically after profile lookup & plan-limit checks
        // and BEFORE writing vault secrets / domain SocialAccount (domain DisconnectSocialAccount
        // requires a human owner, so System cannot roll back an orphaned account if maxUses trips).
        if (oauthState.connectTokenHash !== null) {
          const visitor = yield* store
            .findVisitorTokenByHash(oauthState.connectTokenHash)
            .pipe(Effect.orElseSucceed(() => null));
          if (
            visitor === null ||
            visitor.kind !== "connect" ||
            visitor.revoked ||
            visitor.expiresAtMs <= nowMs
          ) {
            yield* recordOAuthFailure({
              errorCode: "connect_link_invalid",
              kind: "social",
              provider: platform,
            });
            return respond(
              HttpServerResponse.redirect(
                appendRedirectQuery(oauthState.redirectAfter, {
                  oauth_error: "connect_link_invalid",
                }),
                { status: 302 },
              ),
            );
          }

          const useOutcome = yield* peal
            .RecordConnectLinkUse(
              new RecordConnectLinkUse({
                connectedLabel: `${platform}:${profile.handle}`,
                connectLinkId: ConnectLinkId.make(visitor.resourceId),
                tokenDigest: oauthState.connectTokenHash,
              }),
              { headers: sysHeaders },
            )
            .pipe(Effect.result);

          if (Result.isFailure(useOutcome)) {
            yield* recordOAuthFailure({
              errorCode: "connect_link_exhausted",
              kind: "social",
              provider: platform,
            });
            return respond(
              HttpServerResponse.redirect(
                appendRedirectQuery(oauthState.redirectAfter, {
                  oauth_error: "connect_link_exhausted",
                }),
                { status: 302 },
              ),
            );
          }
        }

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
            providerUserId: profile.providerUserId ?? null,
            refreshToken: refreshToken !== null ? Redacted.make(refreshToken) : null,
            scopes,
            workspaceId: oauthState.workspaceId,
            xAnalyticsOptIn: false,
          })
          .pipe(
            Effect.mapError((err) =>
              respond(HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 })),
            ),
          );

        const connectOutcome = yield* peal
          .ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: profile.displayName,
              externalAccountId: profile.externalAccountId,
              handle: profile.handle,
              loginKind,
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
          yield* recordOAuthFailure({
            errorCode: "connect_failed",
            kind: "social",
            provider: platform,
          });
          return respond(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, { oauth_error: "connect_failed" }),
              { status: 302 },
            ),
          );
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

        if (Option.isSome(maybePostHog)) {
          // Use workspaceId as distinctId across OAuth and Bluesky connect paths because OAuth
          // callbacks do not carry a userId (and can run via visitor Connect Links).
          yield* maybePostHog.value.capture({
            distinctId: oauthState.workspaceId,
            event: "connection_connected",
            properties: {
              platform,
              via: oauthState.connectTokenHash !== null ? "connect_link" : "oauth",
            },
            workspaceId: WorkspaceId.make(oauthState.workspaceId),
          });
        }

        return respond(
          HttpServerResponse.redirect(
            appendRedirectQuery(oauthState.redirectAfter, { accountId: socialAccountId }),
            { status: 302 },
          ),
        );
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

        if (
          owner.actor._tag === "Member" &&
          owner.actor.entitlements !== undefined &&
          owner.actor.entitlements.maxSocialAccounts !== null &&
          owner.actor.entitlements.activeSocialAccountCount >=
            owner.actor.entitlements.maxSocialAccounts
        ) {
          return HttpServerResponse.jsonUnsafe(
            {
              error: `Plan limit reached (${String(owner.actor.entitlements.maxSocialAccounts)} connected social accounts). Upgrade plan to connect more accounts.`,
            },
            { status: 403 },
          );
        }

        const body = yield* readBoundedJsonBody(request, BlueskyConnectBodySchema);
        const rawService = stripTrailingSlashes((body.serviceUrl ?? "https://bsky.social").trim());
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

        if (Option.isSome(maybePostHog)) {
          const posthogSessionId = extractPostHogSessionId(request.headers);
          // Match the OAuth callback's workspaceId distinctId so connection_connected funnel
          // counts stay consistent across OAuth, Connect Link, and Bluesky App Password flows.
          yield* maybePostHog.value.capture({
            distinctId: workspaceId,
            event: "connection_connected",
            ...(posthogSessionId !== undefined ? { posthogSessionId } : {}),
            properties: {
              platform: "bluesky",
              via: "app_password",
            },
            workspaceId: WorkspaceId.make(workspaceId),
          });
        }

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

        const sysHeaders = yield* auth.internalSystemHeaders("byo-x-app-config");
        yield* peal
          .SetByoXAppConfigured(
            new SetByoXAppConfigured({
              configured: true,
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers: sysHeaders },
          )
          .pipe(Effect.ignore);

        const existingBilling = yield* store
          .getWorkspaceBilling(workspaceId)
          .pipe(Effect.orElseSucceed(() => null));
        yield* store
          .upsertWorkspaceBilling({
            billingEnabled: existingBilling?.billingEnabled ?? config.billingEnabled,
            byoXAppConfigured: true,
            stripeCustomerId: existingBilling?.stripeCustomerId ?? null,
            stripeSubscriptionId: existingBilling?.stripeSubscriptionId ?? null,
            tier: existingBilling?.tier ?? "free",
            workspaceId,
          })
          .pipe(Effect.ignore);

        yield* recordOwnerAudit({
          action: "connection.x.byo_app_configured",
          category: "keys",
          metadata: { clientId },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({
          clientId,
          configured: true,
        });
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

        const sysHeaders = yield* auth.internalSystemHeaders("byo-x-app-config");
        yield* peal
          .SetByoXAppConfigured(
            new SetByoXAppConfigured({
              configured: false,
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers: sysHeaders },
          )
          .pipe(Effect.ignore);

        const existingBilling = yield* store
          .getWorkspaceBilling(workspaceId)
          .pipe(Effect.orElseSucceed(() => null));
        if (existingBilling !== null) {
          yield* store
            .upsertWorkspaceBilling({
              ...existingBilling,
              byoXAppConfigured: false,
            })
            .pipe(Effect.ignore);
        }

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

        return setOAuthStateCookie(
          HttpServerResponse.jsonUnsafe(started),
          started.state,
          config.appUrl,
          config.apiUrl,
        );
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 7. Meta & Google Ads OAuth callback (always connects strictly in `connectedReadOnly` with $0 caps!)
    yield* router.add("GET", "/api/oauth/ads/:network/callback", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const rawNetwork = params["network"] ?? "";
        const networkOpt = Schema.decodeUnknownOption(AdNetwork)(rawNetwork);
        if (Option.isNone(networkOpt)) {
          return HttpServerResponse.jsonUnsafe({ error: "Unknown ad network" }, { status: 400 });
        }
        const network = networkOpt.value;
        const parsedUrl = new URL(request.url, config.apiUrl);
        const oauthError = parsedUrl.searchParams.get("error");
        const code = parsedUrl.searchParams.get("code");
        const stateParam = parsedUrl.searchParams.get("state");
        const stateCookie = readCookieValue(request.headers["cookie"], OAUTH_STATE_COOKIE_NAME);
        const hasStateCookie = stateCookie !== null;

        if (oauthError !== null) {
          if (stateParam !== null) {
            if (stateCookie === null || !constantTimeEqual(stateCookie, stateParam)) {
              return HttpServerResponse.jsonUnsafe(
                { error: "Invalid or missing OAuth state cookie" },
                { status: 400 },
              );
            }
            const consumed = yield* store
              .consumeOAuthState(stateParam, { kind: "ad", provider: network })
              .pipe(Effect.orElseSucceed(() => null));
            if (consumed !== null && consumed.kind === "ad" && consumed.provider === network) {
              yield* recordOAuthFailure({
                errorCode: oauthError,
                kind: "ad",
                provider: network,
              });
              return clearOAuthStateCookie(
                HttpServerResponse.redirect(
                  appendRedirectQuery(consumed.redirectAfter, { oauth_error: oauthError }),
                  { status: 302 },
                ),
                config.appUrl,
                config.apiUrl,
              );
            }
          }

          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `Ad OAuth provider returned error: ${oauthError}` },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (code === null || stateParam === null) {
          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Missing OAuth code or state parameter" },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (stateCookie === null || !constantTimeEqual(stateCookie, stateParam)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid or missing OAuth state cookie" },
            { status: 400 },
          );
        }

        const oauthState = yield* store
          .consumeOAuthState(stateParam, { kind: "ad", provider: network })
          .pipe(Effect.orElseSucceed(() => null));
        if (oauthState === null || oauthState.kind !== "ad" || oauthState.provider !== network) {
          return clearOAuthStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Invalid or expired ad OAuth state" },
              { status: 400 },
            ),
            config.appUrl,
            config.apiUrl,
          );
        }

        const respond = (res: HttpServerResponse.HttpServerResponse) =>
          clearOAuthStateCookie(res, config.appUrl, config.apiUrl);

        const creds = resolveAdAppCredentials(config, network);
        if (creds === null) {
          return respond(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth credentials for "${network}" Ads are not configured` },
              { status: 503 },
            ),
          );
        }

        const apiBase = stripTrailingSlashes(config.apiUrl);
        const callbackUrl = `${apiBase}/api/oauth/ads/${network}/callback`;
        const desc = AD_OAUTH_DESCRIPTORS[network];
        const form = new URLSearchParams();
        form.set("grant_type", "authorization_code");
        form.set("code", code);
        form.set("redirect_uri", callbackUrl);
        form.set("client_id", creds.clientId);
        form.set("client_secret", creds.clientSecret);

        const tokenReq = HttpClientRequest.post(desc.tokenUrl).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
        );

        const tokenRes = yield* publicHttp.execute(tokenReq).pipe(Effect.orElseSucceed(() => null));
        if (tokenRes === null || tokenRes.status < 200 || tokenRes.status >= 300) {
          return respond(
            HttpServerResponse.jsonUnsafe(
              { error: `Ad OAuth token exchange failed for "${network}"` },
              { status: 502 },
            ),
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const tokenText = yield* tokenRes.text.pipe(Effect.orElseSucceed(() => ""));
        const parsedToken = yield* parseOAuthTokenResponse({
          nowMs,
          providerLabel: `${network} ads`,
          rawText: tokenText,
        }).pipe(Effect.orElseSucceed(() => null));
        if (parsedToken === null) {
          return respond(
            HttpServerResponse.jsonUnsafe(
              { error: `Ad OAuth provider "${network}" did not return a valid access_token` },
              { status: 502 },
            ),
          );
        }

        let accessToken = parsedToken.accessToken;
        const refreshToken = parsedToken.refreshToken;
        let expiresAtMs = parsedToken.expiresAtMs;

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

        const profileOutcome = yield* resolveAdAccountProfile(
          publicHttp,
          network,
          accessToken,
          config.googleAdsDeveloperToken,
        ).pipe(Effect.result);
        if (Result.isFailure(profileOutcome)) {
          yield* recordOAuthFailure({
            errorCode: profileOutcome.failure.code,
            kind: "ad",
            provider: network,
            reason: profileOutcome.failure.reason,
          });
          return respond(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: profileOutcome.failure.code,
              }),
              { status: 302 },
            ),
          );
        }
        const profile = profileOutcome.success;

        const sysHeaders = yield* auth.internalSystemHeaders("ad-oauth-callback");

        if (oauthState.connectTokenHash !== null) {
          const visitor = yield* store
            .findVisitorTokenByHash(oauthState.connectTokenHash)
            .pipe(Effect.orElseSucceed(() => null));
          if (
            visitor === null ||
            visitor.kind !== "connect" ||
            visitor.revoked ||
            visitor.expiresAtMs <= nowMs
          ) {
            yield* recordOAuthFailure({
              errorCode: "connect_link_invalid",
              kind: "ad",
              provider: network,
            });
            return respond(
              HttpServerResponse.redirect(
                appendRedirectQuery(oauthState.redirectAfter, {
                  oauth_error: "connect_link_invalid",
                }),
                { status: 302 },
              ),
            );
          }

          const useOutcome = yield* peal
            .RecordConnectLinkUse(
              new RecordConnectLinkUse({
                connectedLabel: `${network}:${profile.displayName}`,
                connectLinkId: ConnectLinkId.make(visitor.resourceId),
                tokenDigest: oauthState.connectTokenHash,
              }),
              { headers: sysHeaders },
            )
            .pipe(Effect.result);

          if (Result.isFailure(useOutcome)) {
            yield* recordOAuthFailure({
              errorCode: "connect_link_exhausted",
              kind: "ad",
              provider: network,
            });
            return respond(
              HttpServerResponse.redirect(
                appendRedirectQuery(oauthState.redirectAfter, {
                  oauth_error: "connect_link_exhausted",
                }),
                { status: 302 },
              ),
            );
          }
        }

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
            providerUserId: profile.providerUserId ?? null,
            refreshToken: refreshToken !== null ? Redacted.make(refreshToken) : null,
            workspaceId: oauthState.workspaceId,
          })
          .pipe(
            Effect.mapError((err) =>
              respond(HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 })),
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
          yield* recordOAuthFailure({
            errorCode: "connect_failed",
            kind: "ad",
            provider: network,
          });
          return respond(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, { oauth_error: "connect_failed" }),
              { status: 302 },
            ),
          );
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

        if (Option.isSome(maybePostHog)) {
          yield* maybePostHog.value.capture({
            distinctId: oauthState.workspaceId,
            event: "ad_account_connected",
            properties: {
              network,
              via: oauthState.connectTokenHash !== null ? "connect_link" : "oauth",
            },
            workspaceId: WorkspaceId.make(oauthState.workspaceId),
          });
        }

        return respond(
          HttpServerResponse.redirect(
            appendRedirectQuery(oauthState.redirectAfter, { accountId: adAccountId }),
            { status: 302 },
          ),
        );
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );
  }),
);
