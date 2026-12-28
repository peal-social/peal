import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { StoredAdCredential, StoredSocialCredential } from "../../auth/TokenVault.ts";
import { TokenVault, isPermanentVaultCredentialError } from "../../auth/TokenVault.ts";
import { ServerConfig } from "../../config/ServerConfig.ts";
import { PublicHttp, validateOutboundUrl } from "../../outbound/PublicHttp.ts";
import { stripTrailingSlashes } from "../../shared/ServerHelpers.ts";
import {
  AD_OAUTH_DESCRIPTORS,
  BLUESKY_DEFAULT_SESSION_TTL_MS,
  BlueskySessionResponseSchema,
  META_GRAPH_API_VERSION,
  META_PAGE_LIST_LIMIT,
  ProfileDataListSchema,
  ProfileLookupSchema,
  SOCIAL_OAUTH_DESCRIPTORS,
  THREADS_EXCHANGE_URL,
  THREADS_REFRESH_URL,
  decodeJsonResponse,
  decodeJwtExpiryMs,
  encodeBasicAuth,
  inferLinkedInLoginKind,
  parseOAuthTokenResponse,
  resolveAdAppCredentials,
  resolveIssuingXApp,
  resolveSocialAppCredentials,
} from "./descriptors.ts";

export class OAuthTokenRefreshError extends Schema.TaggedError<
  OAuthTokenRefreshError,
  { readonly brand: unique symbol }
>()("OAuthTokenRefreshError", {
  code: Schema.Literals([
    "credential_store_error",
    "http_error",
    "invalid_response",
    "no_refresh_token",
    // The provider answered that it won't renew this login, as when the person revoked it.
    "refused",
    // The network gave no usable answer, so the refresh token may still be good.
    "unavailable",
    "unconfigured_credentials",
  ]),
  reason: Schema.String,
}) {}

export interface RefreshedOAuthToken {
  readonly accessToken: Redacted.Redacted<string>;
  readonly expiresAtMs: number | null;
  readonly oauthClientId?: string | null;
  readonly providerUserId?: string | null;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly scopes?: string;
}

interface OAuthClientPair {
  readonly clientId: string;
  readonly clientSecret: string;
}

type ResolvedRefreshCredentials =
  | { readonly _tag: "ok"; readonly creds: OAuthClientPair }
  | { readonly _tag: "store_error"; readonly reason: string }
  | { readonly _tag: "unconfigured" };

const resolveXRefreshCredentials = (input: {
  readonly config: ServerConfig["Service"];
  readonly stored: StoredSocialCredential;
  readonly vault: TokenVault["Service"];
}): Effect.Effect<ResolvedRefreshCredentials> =>
  Effect.gen(function* () {
    const platformCreds = resolveSocialAppCredentials(input.config, "x", null);
    const storedClientId = input.stored.oauthClientId ?? null;

    // Platform-issued tokens never need the workspace's BYO secret, so a corrupt or
    // temporarily unreadable BYO row cannot block refreshing a platform-issued X token.
    if (
      storedClientId !== null &&
      platformCreds !== null &&
      storedClientId === platformCreds.clientId
    ) {
      return { _tag: "ok" as const, creds: platformCreds };
    }

    const byoResult = yield* input.vault
      .getByoXAppCredentials(input.stored.workspaceId)
      .pipe(Effect.result);
    if (Result.isFailure(byoResult)) {
      if (isPermanentVaultCredentialError(byoResult.failure)) {
        return { _tag: "unconfigured" as const };
      }

      return { _tag: "store_error" as const, reason: byoResult.failure.reason };
    }

    const byoXApp = byoResult.success;
    const byoCreds =
      byoXApp !== null
        ? { clientId: byoXApp.clientId, clientSecret: Redacted.value(byoXApp.clientSecret) }
        : null;

    const credentials = resolveIssuingXApp(input.config, storedClientId, byoCreds);

    return credentials !== null
      ? { _tag: "ok" as const, creds: credentials }
      : { _tag: "unconfigured" as const };
  });

const resolveSocialRefreshCredentials = (input: {
  readonly config: ServerConfig["Service"];
  readonly stored: StoredSocialCredential;
  readonly vault: TokenVault["Service"];
}): Effect.Effect<ResolvedRefreshCredentials> => {
  if (input.stored.platform === "x") {
    return resolveXRefreshCredentials(input);
  }

  const loginKind =
    input.stored.platform === "linkedin"
      ? inferLinkedInLoginKind({
          externalAccountId: input.stored.credentials.externalAccountId,
          scopes: input.stored.scopes,
        })
      : null;
  const credentials = resolveSocialAppCredentials(
    input.config,
    input.stored.platform,
    null,
    loginKind,
  );

  return Effect.succeed(
    credentials !== null
      ? { _tag: "ok" as const, creds: credentials }
      : { _tag: "unconfigured" as const },
  );
};

const OAuthErrorBodySchema = Schema.Struct({
  error: Schema.String.check(Schema.isPattern(/^[A-Za-z_]{1,40}$/u)),
});

/** The short error name of a refusal, such as `invalid_grant`. The rest of the body isn't logged. */
const readOAuthErrorCode = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<string | null> =>
  response.text.pipe(
    Effect.orElseSucceed(() => ""),
    Effect.flatMap((text) => decodeJsonResponse(text, OAuthErrorBodySchema)),
    Effect.map((body) => body?.error ?? null),
  );

/** Errors about Peal's own app credentials, which can be corrected at any time. */
const APP_CREDENTIAL_ERRORS: ReadonlySet<string> = new Set([
  "invalid_client",
  "unauthorized_client",
]);

const refreshFailureCodeOf = (
  status: number,
  errorCode: string | null,
): "http_error" | "refused" | "unavailable" => {
  if (status === 429 || status >= 500) {
    return "unavailable";
  }
  const blamesApp = errorCode !== null && APP_CREDENTIAL_ERRORS.has(errorCode);

  return status === 400 && !blamesApp ? "refused" : "http_error";
};

const executeTokenRefreshRequest = (
  publicHttp: PublicHttp["Service"],
  providerLabel: string,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<string, OAuthTokenRefreshError> =>
  Effect.gen(function* () {
    const response = yield* publicHttp.execute(request).pipe(
      Effect.mapError(
        (error) =>
          new OAuthTokenRefreshError({
            code: error._tag === "SsrfBlockedError" ? "http_error" : "unavailable",
            reason: `OAuth token refresh request failed for "${providerLabel}" (${error._tag})`,
          }),
      ),
    );

    if (response.status < 200 || response.status >= 300) {
      const errorCode = yield* readOAuthErrorCode(response);

      return yield* new OAuthTokenRefreshError({
        code: refreshFailureCodeOf(response.status, errorCode),
        reason: `OAuth token refresh for "${providerLabel}" failed with HTTP ${String(response.status)}${errorCode === null ? "" : ` (${errorCode})`}`,
      });
    }

    return yield* response.text.pipe(
      Effect.mapError(
        () =>
          new OAuthTokenRefreshError({
            code: "invalid_response",
            reason: `Failed to read OAuth token refresh body for "${providerLabel}"`,
          }),
      ),
    );
  });

const parseOAuthRefreshResponse = (input: {
  readonly existingProviderUserId?: string | null;
  readonly existingRefreshToken: Redacted.Redacted<string> | null;
  readonly nowMs: number;
  readonly providerLabel: string;
  readonly rawText: string;
  readonly selfExtendingToken: boolean;
}): Effect.Effect<RefreshedOAuthToken, OAuthTokenRefreshError> =>
  parseOAuthTokenResponse({
    nowMs: input.nowMs,
    providerLabel: input.providerLabel,
    rawText: input.rawText,
  }).pipe(
    Effect.mapBoth({
      onFailure: (error) =>
        new OAuthTokenRefreshError({
          code: error.code === "provider_rejected" ? "refused" : "invalid_response",
          reason: error.reason,
        }),
      onSuccess: (parsed) => {
        let nextRefreshToken = input.existingRefreshToken;
        if (parsed.refreshToken !== null) {
          nextRefreshToken = Redacted.make(parsed.refreshToken);
        } else if (input.selfExtendingToken && input.existingRefreshToken !== null) {
          nextRefreshToken = Redacted.make(parsed.accessToken);
        }

        return {
          accessToken: Redacted.make(parsed.accessToken),
          expiresAtMs: parsed.expiresAtMs,
          providerUserId: input.existingProviderUserId ?? null,
          refreshToken: nextRefreshToken,
          ...(parsed.scope !== undefined ? { scopes: parsed.scope } : {}),
        };
      },
    }),
  );

const resolveSelfExchangeToken = (input: {
  readonly accessToken: Redacted.Redacted<string>;
  readonly expiresAtMs: number | null;
  readonly nowMs: number;
  readonly rawRefresh: string;
}): string | null => {
  if (input.expiresAtMs !== null && input.expiresAtMs <= input.nowMs) {
    return null;
  }

  if (input.rawRefresh.length > 0) {
    return input.rawRefresh;
  }

  const rawAccess = Redacted.value(input.accessToken).trim();

  return rawAccess.length > 0 ? rawAccess : null;
};

const refreshMetaLongLivedToken = (input: {
  readonly accessToken: Redacted.Redacted<string>;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly existingProviderUserId?: string | null;
  readonly existingRefreshToken: Redacted.Redacted<string> | null;
  readonly expiresAtMs: number | null;
  readonly nowMs: number;
  readonly providerLabel: string;
  readonly publicHttp: PublicHttp["Service"];
  readonly rawRefresh: string;
  readonly tokenUrl: string;
}): Effect.Effect<RefreshedOAuthToken, OAuthTokenRefreshError> =>
  Effect.gen(function* () {
    const exchangeToken = resolveSelfExchangeToken({
      accessToken: input.accessToken,
      expiresAtMs: input.expiresAtMs,
      nowMs: input.nowMs,
      rawRefresh: input.rawRefresh,
    });
    if (exchangeToken === null) {
      return yield* new OAuthTokenRefreshError({
        code: "no_refresh_token",
        reason: `No valid refreshable token stored for "${input.providerLabel}"`,
      });
    }

    const form = new URLSearchParams();
    form.set("grant_type", "fb_exchange_token");
    form.set("client_id", input.clientId);
    form.set("client_secret", input.clientSecret);
    form.set("fb_exchange_token", exchangeToken);

    const request = HttpClientRequest.post(input.tokenUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
    );
    const rawText = yield* executeTokenRefreshRequest(
      input.publicHttp,
      input.providerLabel,
      request,
    );

    return yield* parseOAuthRefreshResponse({
      existingProviderUserId: input.existingProviderUserId ?? null,
      existingRefreshToken: input.existingRefreshToken,
      nowMs: input.nowMs,
      providerLabel: input.providerLabel,
      rawText,
      selfExtendingToken: true,
    });
  });

const resolveMetaPageAccessToken = (input: {
  readonly externalAccountId: string;
  readonly platform: "facebook" | "instagram";
  readonly publicHttp: PublicHttp["Service"];
  readonly userAccessToken: string;
}): Effect.Effect<string, OAuthTokenRefreshError> =>
  Effect.gen(function* () {
    const lookupUrl =
      input.platform === "instagram"
        ? `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?limit=${META_PAGE_LIST_LIMIT}&fields=id,name,access_token,instagram_business_account{id,username,name}`
        : `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?limit=${META_PAGE_LIST_LIMIT}&fields=id,name,access_token`;
    const request = HttpClientRequest.get(lookupUrl).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${input.userAccessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
    );
    const rawText = yield* executeTokenRefreshRequest(input.publicHttp, input.platform, request);
    const parsed = yield* decodeJsonResponse(rawText, ProfileLookupSchema);
    const maybeDataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed?.data);
    if (Option.isNone(maybeDataList)) {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: `Meta /me/accounts lookup for "${input.platform}" returned an unexpected payload`,
      });
    }

    const matchingPage =
      input.platform === "instagram"
        ? maybeDataList.value.find(
            (page) => page.instagram_business_account?.id === input.externalAccountId,
          )
        : maybeDataList.value.find((page) => page.id === input.externalAccountId);
    const pageToken = matchingPage?.access_token?.trim();

    if (pageToken === undefined || pageToken.length === 0) {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: `Meta /me/accounts refresh for "${input.platform}" did not return a matching Page access_token`,
      });
    }

    return pageToken;
  });

const executeTokenUpgradeRequest = (input: {
  readonly nowMs: number;
  readonly providerLabel: string;
  readonly publicHttp: PublicHttp["Service"];
  readonly request: HttpClientRequest.HttpClientRequest;
}) =>
  Effect.gen(function* () {
    const response = yield* input.publicHttp
      .execute(input.request)
      .pipe(Effect.orElseSucceed(() => null));
    if (response === null || response.status < 200 || response.status >= 300) {
      return null;
    }

    const rawText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));

    return yield* parseOAuthTokenResponse({
      nowMs: input.nowMs,
      providerLabel: input.providerLabel,
      rawText,
    }).pipe(Effect.orElseSucceed(() => null));
  });

export const upgradeMetaShortLivedToken = (input: {
  readonly accessToken: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly nowMs: number;
  readonly publicHttp: PublicHttp["Service"];
  readonly tokenUrl: string;
}): Effect.Effect<{
  readonly accessToken: string;
  readonly expiresAtMs: number | null;
  readonly isLongLived: boolean;
} | null> => {
  const form = new URLSearchParams();
  form.set("grant_type", "fb_exchange_token");
  form.set("client_id", input.clientId);
  form.set("client_secret", input.clientSecret);
  form.set("fb_exchange_token", input.accessToken);

  const request = HttpClientRequest.post(input.tokenUrl).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
    HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
  );

  return executeTokenUpgradeRequest({
    nowMs: input.nowMs,
    providerLabel: "meta",
    publicHttp: input.publicHttp,
    request,
  }).pipe(
    Effect.map((parsed) =>
      parsed === null
        ? null
        : {
            accessToken: parsed.accessToken,
            expiresAtMs: parsed.expiresAtMs,
            isLongLived: parsed.isLongLived,
          },
    ),
  );
};

export const upgradeThreadsShortLivedToken = (input: {
  readonly accessToken: string;
  readonly clientSecret: string;
  readonly nowMs: number;
  readonly publicHttp: PublicHttp["Service"];
}): Effect.Effect<{ readonly accessToken: string; readonly expiresAtMs: number | null } | null> => {
  const exchangeUrl = new URL(THREADS_EXCHANGE_URL);
  exchangeUrl.searchParams.set("grant_type", "th_exchange_token");
  exchangeUrl.searchParams.set("client_secret", input.clientSecret);
  exchangeUrl.searchParams.set("access_token", input.accessToken);

  const request = HttpClientRequest.get(exchangeUrl.toString()).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
  );

  return executeTokenUpgradeRequest({
    nowMs: input.nowMs,
    providerLabel: "threads",
    publicHttp: input.publicHttp,
    request,
  }).pipe(
    Effect.map((parsed) =>
      parsed === null
        ? null
        : {
            accessToken: parsed.accessToken,
            expiresAtMs: parsed.expiresAtMs,
          },
    ),
  );
};

const refreshBlueskyAppSession = (
  stored: StoredSocialCredential,
  rawRefresh: string,
  nowMs: number,
  publicHttp: PublicHttp["Service"],
): Effect.Effect<RefreshedOAuthToken, OAuthTokenRefreshError> =>
  Effect.gen(function* () {
    if (rawRefresh.length === 0) {
      return yield* new OAuthTokenRefreshError({
        code: "no_refresh_token",
        reason: 'No refreshJwt stored for "bluesky" App Password session',
      });
    }

    const rawService = stripTrailingSlashes(
      (stored.credentials.serviceUrl ?? "https://bsky.social").trim(),
    );
    const validated = yield* validateOutboundUrl(rawService).pipe(
      Effect.mapError(
        () =>
          new OAuthTokenRefreshError({
            code: "http_error",
            reason: "Blocked unsafe Bluesky PDS service URL during token refresh",
          }),
      ),
    );
    const request = HttpClientRequest.post(
      `${validated.origin}/xrpc/com.atproto.server.refreshSession`,
    ).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.setHeader("authorization", `Bearer ${rawRefresh}`),
    );
    const rawText = yield* executeTokenRefreshRequest(publicHttp, "bluesky", request);
    const session = yield* decodeJsonResponse(rawText, BlueskySessionResponseSchema);
    if (session === null) {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: "Bluesky refreshSession returned an unexpected payload",
      });
    }
    if (session.did !== stored.credentials.externalAccountId) {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: "Bluesky refreshSession returned a different account",
      });
    }

    return {
      accessToken: Redacted.make(session.accessJwt),
      expiresAtMs: decodeJwtExpiryMs(session.accessJwt) ?? nowMs + BLUESKY_DEFAULT_SESSION_TTL_MS,
      providerUserId: stored.providerUserId ?? null,
      refreshToken:
        session.refreshJwt !== undefined && session.refreshJwt.trim().length > 0
          ? Redacted.make(session.refreshJwt)
          : stored.refreshToken,
    };
  });

/**
 * Pure capability check (zero outbound HTTP) determining whether a stored social credential
 * has both configured platform OAuth credentials and a usable refresh/exchange token.
 */
export const canAutoRefreshSocialToken = (
  stored: StoredSocialCredential,
  nowMs: number,
): Effect.Effect<boolean, never, ServerConfig | TokenVault> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const vault = yield* TokenVault;
    const rawRefresh =
      stored.refreshToken !== null ? Redacted.value(stored.refreshToken).trim() : "";

    if (stored.platform === "bluesky" && stored.scopes === "atproto.app-password") {
      return rawRefresh.length > 0;
    }

    const resolved = yield* resolveSocialRefreshCredentials({ config, stored, vault });
    if (resolved._tag === "unconfigured") {
      return false;
    }
    if (resolved._tag === "store_error") {
      return rawRefresh.length > 0;
    }

    if (
      stored.platform === "threads" ||
      stored.platform === "facebook" ||
      stored.platform === "instagram"
    ) {
      return (
        resolveSelfExchangeToken({
          accessToken: stored.credentials.accessToken,
          expiresAtMs: stored.expiresAtMs,
          nowMs,
          rawRefresh,
        }) !== null
      );
    }

    return rawRefresh.length > 0;
  });

/**
 * Pure capability check (zero outbound HTTP) determining whether a stored ad credential
 * has both configured ad network OAuth credentials and a usable refresh/exchange token.
 */
export const canAutoRefreshAdToken = (
  stored: StoredAdCredential,
  nowMs: number,
): Effect.Effect<boolean, never, ServerConfig> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const credentials = resolveAdAppCredentials(config, stored.network);
    if (credentials === null) {
      return false;
    }

    const rawRefresh =
      stored.refreshToken !== null ? Redacted.value(stored.refreshToken).trim() : "";

    if (stored.network === "meta") {
      return (
        resolveSelfExchangeToken({
          accessToken: stored.credentials.accessToken,
          expiresAtMs: stored.expiresAtMs,
          nowMs,
          rawRefresh,
        }) !== null
      );
    }

    return rawRefresh.length > 0;
  });

/**
 * SSRF-guarded OAuth token refresh helper supporting all 8 social platforms.
 */
export const refreshSocialOAuthToken = (
  stored: StoredSocialCredential,
): Effect.Effect<
  RefreshedOAuthToken,
  OAuthTokenRefreshError,
  ServerConfig | TokenVault | PublicHttp
> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const vault = yield* TokenVault;
    const publicHttp = yield* PublicHttp;
    const nowMs = yield* Clock.currentTimeMillis;

    const rawRefresh =
      stored.refreshToken !== null ? Redacted.value(stored.refreshToken).trim() : "";

    if (stored.platform === "bluesky" && stored.scopes === "atproto.app-password") {
      return yield* refreshBlueskyAppSession(stored, rawRefresh, nowMs, publicHttp);
    }

    const resolved = yield* resolveSocialRefreshCredentials({ config, stored, vault });
    if (resolved._tag === "store_error") {
      return yield* new OAuthTokenRefreshError({
        code: "credential_store_error",
        reason: `Failed to read BYO X app credentials: ${resolved.reason}`,
      });
    }
    if (resolved._tag === "unconfigured") {
      return yield* new OAuthTokenRefreshError({
        code: "unconfigured_credentials",
        reason: `OAuth client credentials for "${stored.platform}" are not configured`,
      });
    }
    const credentials = resolved.creds;

    if (stored.platform === "threads") {
      const exchangeToken = resolveSelfExchangeToken({
        accessToken: stored.credentials.accessToken,
        expiresAtMs: stored.expiresAtMs,
        nowMs,
        rawRefresh,
      });
      if (exchangeToken === null) {
        return yield* new OAuthTokenRefreshError({
          code: "no_refresh_token",
          reason: 'No valid refreshable token stored for "threads"',
        });
      }

      const refreshUrl = new URL(THREADS_REFRESH_URL);
      refreshUrl.searchParams.set("grant_type", "th_refresh_token");
      refreshUrl.searchParams.set("access_token", exchangeToken);
      const request = HttpClientRequest.get(refreshUrl.toString()).pipe(
        HttpClientRequest.setHeader("accept", "application/json"),
      );
      const rawText = yield* executeTokenRefreshRequest(publicHttp, "threads", request);

      return yield* parseOAuthRefreshResponse({
        existingProviderUserId: stored.providerUserId ?? stored.credentials.externalAccountId,
        existingRefreshToken: stored.refreshToken,
        nowMs,
        providerLabel: "threads",
        rawText,
        selfExtendingToken: true,
      });
    }

    const descriptor = SOCIAL_OAUTH_DESCRIPTORS[stored.platform];
    if (stored.platform === "facebook" || stored.platform === "instagram") {
      const rotated = yield* refreshMetaLongLivedToken({
        accessToken: stored.credentials.accessToken,
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
        existingProviderUserId: stored.providerUserId ?? null,
        existingRefreshToken: stored.refreshToken,
        expiresAtMs: stored.expiresAtMs,
        nowMs,
        providerLabel: stored.platform,
        publicHttp,
        rawRefresh,
        tokenUrl: descriptor.tokenUrl,
      });

      const rawAccess = Redacted.value(stored.credentials.accessToken).trim();
      const hasDistinctUserRefreshToken = rawRefresh.length > 0 && rawRefresh !== rawAccess;
      if (hasDistinctUserRefreshToken) {
        const pageAccessToken = yield* resolveMetaPageAccessToken({
          externalAccountId: stored.credentials.externalAccountId,
          platform: stored.platform,
          publicHttp,
          userAccessToken: Redacted.value(rotated.accessToken),
        });

        return {
          accessToken: Redacted.make(pageAccessToken),
          expiresAtMs: rotated.expiresAtMs,
          providerUserId: rotated.providerUserId ?? stored.providerUserId ?? null,
          refreshToken: rotated.accessToken,
          ...(rotated.scopes !== undefined ? { scopes: rotated.scopes } : {}),
        };
      }

      return rotated;
    }

    if (rawRefresh.length === 0) {
      return yield* new OAuthTokenRefreshError({
        code: "no_refresh_token",
        reason: `No refresh_token stored for "${stored.platform}"`,
      });
    }

    const form = new URLSearchParams();
    form.set("grant_type", "refresh_token");
    form.set("refresh_token", rawRefresh);
    if (stored.platform === "tiktok") {
      form.set("client_key", credentials.clientId);
      form.set("client_secret", credentials.clientSecret);
    } else {
      form.set("client_id", credentials.clientId);
      if (credentials.clientSecret.length > 0 && stored.platform !== "x") {
        form.set("client_secret", credentials.clientSecret);
      }
    }

    let request = HttpClientRequest.post(descriptor.tokenUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
    );
    if (stored.platform === "x" && credentials.clientSecret.length > 0) {
      const basic = encodeBasicAuth(credentials.clientId, credentials.clientSecret);
      request = HttpClientRequest.setHeader(request, "authorization", `Basic ${basic}`);
    }

    const rawText = yield* executeTokenRefreshRequest(publicHttp, stored.platform, request);

    const refreshed = yield* parseOAuthRefreshResponse({
      existingProviderUserId: stored.providerUserId ?? null,
      existingRefreshToken: stored.refreshToken,
      nowMs,
      providerLabel: stored.platform,
      rawText,
      selfExtendingToken: false,
    });

    return stored.platform === "x"
      ? { ...refreshed, oauthClientId: credentials.clientId }
      : refreshed;
  });

/**
 * SSRF-guarded OAuth token refresh helper for Meta Ads (`fb_exchange_token`)
 * and Google Ads (`grant_type=refresh_token`).
 */
export const refreshAdOAuthToken = (
  stored: StoredAdCredential,
): Effect.Effect<RefreshedOAuthToken, OAuthTokenRefreshError, ServerConfig | PublicHttp> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const publicHttp = yield* PublicHttp;
    const nowMs = yield* Clock.currentTimeMillis;

    const credentials = resolveAdAppCredentials(config, stored.network);
    if (credentials === null) {
      return yield* new OAuthTokenRefreshError({
        code: "unconfigured_credentials",
        reason: `OAuth client credentials for "${stored.network}" Ads are not configured`,
      });
    }

    const rawRefresh =
      stored.refreshToken !== null ? Redacted.value(stored.refreshToken).trim() : "";
    const descriptor = AD_OAUTH_DESCRIPTORS[stored.network];
    const providerLabel = `${stored.network} ads`;

    if (stored.network === "meta") {
      return yield* refreshMetaLongLivedToken({
        accessToken: stored.credentials.accessToken,
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
        existingProviderUserId: stored.providerUserId ?? null,
        existingRefreshToken: stored.refreshToken,
        expiresAtMs: stored.expiresAtMs,
        nowMs,
        providerLabel,
        publicHttp,
        rawRefresh,
        tokenUrl: descriptor.tokenUrl,
      });
    }

    if (rawRefresh.length === 0) {
      return yield* new OAuthTokenRefreshError({
        code: "no_refresh_token",
        reason: 'No refresh_token stored for "google" Ads',
      });
    }

    const form = new URLSearchParams();
    form.set("grant_type", "refresh_token");
    form.set("refresh_token", rawRefresh);
    form.set("client_id", credentials.clientId);
    form.set("client_secret", credentials.clientSecret);

    const request = HttpClientRequest.post(descriptor.tokenUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
    );
    const rawText = yield* executeTokenRefreshRequest(publicHttp, providerLabel, request);

    return yield* parseOAuthRefreshResponse({
      existingProviderUserId: stored.providerUserId ?? null,
      existingRefreshToken: stored.refreshToken,
      nowMs,
      providerLabel,
      rawText,
      selfExtendingToken: false,
    });
  });
