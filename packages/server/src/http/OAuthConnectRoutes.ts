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
import { entitlementsFor } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import type { StoredAdCredential, StoredSocialCredential } from "../auth/TokenVault.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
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

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

interface SocialOAuthDescriptor {
  readonly authUrl: string;
  readonly defaultScopes: string;
  readonly mode: "app_password_or_oauth" | "oauth2";
  readonly tokenUrl: string;
}

const SOCIAL_OAUTH_DESCRIPTORS: Readonly<Record<SocialPlatform, SocialOAuthDescriptor>> = {
  bluesky: {
    authUrl: "https://bsky.social/oauth/authorize",
    defaultScopes: "atproto transition:generic",
    mode: "app_password_or_oauth",
    tokenUrl: "https://bsky.social/oauth/token",
  },
  facebook: {
    authUrl: "https://www.facebook.com/v22.0/dialog/oauth",
    defaultScopes: "pages_show_list,pages_read_engagement,pages_manage_posts",
    mode: "oauth2",
    tokenUrl: "https://graph.facebook.com/v22.0/oauth/access_token",
  },
  instagram: {
    authUrl: "https://www.facebook.com/v22.0/dialog/oauth",
    defaultScopes:
      "instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list",
    mode: "oauth2",
    tokenUrl: "https://graph.facebook.com/v22.0/oauth/access_token",
  },
  linkedin: {
    authUrl: "https://www.linkedin.com/oauth/v2/authorization",
    defaultScopes: "openid profile w_member_social r_organization_social w_organization_social",
    mode: "oauth2",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
  },
  threads: {
    authUrl: "https://threads.net/oauth/authorize",
    defaultScopes: "threads_basic,threads_content_publish,threads_manage_insights",
    mode: "oauth2",
    tokenUrl: "https://graph.threads.net/oauth/access_token",
  },
  tiktok: {
    authUrl: "https://www.tiktok.com/v2/auth/authorize/",
    defaultScopes: "user.info.basic,video.publish,video.list",
    mode: "oauth2",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
  },
  x: {
    authUrl: "https://x.com/i/oauth2/authorize",
    defaultScopes: "tweet.read tweet.write users.read offline.access",
    mode: "oauth2",
    tokenUrl: "https://api.x.com/2/oauth2/token",
  },
  youtube: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    defaultScopes:
      "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
    mode: "oauth2",
    tokenUrl: "https://oauth2.googleapis.com/token",
  },
};

const AD_OAUTH_DESCRIPTORS: Readonly<
  Record<
    AdNetwork,
    { readonly authUrl: string; readonly scopes: string; readonly tokenUrl: string }
  >
> = {
  google: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    scopes: "https://www.googleapis.com/auth/adwords",
    tokenUrl: "https://oauth2.googleapis.com/token",
  },
  meta: {
    authUrl: "https://www.facebook.com/v22.0/dialog/oauth",
    scopes: "ads_read,ads_management,business_management",
    tokenUrl: "https://graph.facebook.com/v22.0/oauth/access_token",
  },
};

const pairCreds = (
  idOpt: Option.Option<string>,
  secretOpt: Option.Option<Redacted.Redacted<string>>,
): { readonly clientId: string; readonly clientSecret: string } | null =>
  Option.isSome(idOpt) && Option.isSome(secretOpt)
    ? { clientId: idOpt.value, clientSecret: Redacted.value(secretOpt.value) }
    : null;

const resolveSocialAppCredentials = (
  config: ServerConfig["Service"],
  platform: SocialPlatform,
  byoXApp: { readonly clientId: string; readonly clientSecret: string } | null,
): { readonly clientId: string; readonly clientSecret: string } | null =>
  Match.value(platform).pipe(
    Match.when("linkedin", () => pairCreds(config.linkedinClientId, config.linkedinClientSecret)),
    Match.when("x", () => byoXApp ?? pairCreds(config.xClientId, config.xClientSecret)),
    Match.when("instagram", () => pairCreds(config.metaAppId, config.metaAppSecret)),
    Match.when("facebook", () => pairCreds(config.metaAppId, config.metaAppSecret)),
    Match.when(
      "threads",
      () =>
        pairCreds(config.threadsAppId, config.threadsAppSecret) ??
        pairCreds(config.metaAppId, config.metaAppSecret),
    ),
    Match.when("tiktok", () => pairCreds(config.tiktokClientKey, config.tiktokClientSecret)),
    Match.when(
      "youtube",
      () =>
        pairCreds(config.youtubeClientId, config.youtubeClientSecret) ??
        pairCreds(config.googleClientId, config.googleClientSecret),
    ),
    Match.when("bluesky", () =>
      Option.isSome(config.blueskyOAuthClientId)
        ? { clientId: config.blueskyOAuthClientId.value, clientSecret: "" }
        : null,
    ),
    Match.exhaustive,
  );

const resolveAdAppCredentials = (
  config: ServerConfig["Service"],
  network: AdNetwork,
): { readonly clientId: string; readonly clientSecret: string } | null => {
  if (network === "meta") {
    return pairCreds(config.metaAppId, config.metaAppSecret);
  }

  return (
    pairCreds(config.googleAdsClientId, config.googleAdsClientSecret) ??
    pairCreds(config.googleClientId, config.googleClientSecret)
  );
};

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

const OAuthTokenErrorObjectSchema = Schema.Struct({
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

const OAuthTokenResponseSchema = Schema.Struct({
  access_token: Schema.optional(Schema.String),
  data: Schema.optional(
    Schema.Struct({
      access_token: Schema.optional(Schema.String),
      error: Schema.optional(Schema.Union([Schema.String, OAuthTokenErrorObjectSchema])),
      expires_in: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
      open_id: Schema.optional(Schema.String),
      refresh_token: Schema.optional(Schema.String),
      scope: Schema.optional(Schema.String),
    }),
  ),
  error: Schema.optional(Schema.Union([Schema.String, OAuthTokenErrorObjectSchema])),
  expires_in: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  open_id: Schema.optional(Schema.String),
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  sub: Schema.optional(Schema.String),
  user_id: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
});

const JwtPayloadExpirySchema = Schema.Struct({
  exp: Schema.Finite,
});

const BlueskySessionResponseSchema = Schema.Struct({
  accessJwt: Schema.NonEmptyString,
  did: Schema.NonEmptyString,
  handle: Schema.NonEmptyString,
  refreshJwt: Schema.optional(Schema.String),
});

const BlueskySessionRequestJson = Schema.fromJsonString(
  Schema.Struct({
    identifier: Schema.String,
    password: Schema.String,
  }),
);

const ProfileDataItemSchema = Schema.Struct({
  access_token: Schema.optional(Schema.String),
  account_id: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  instagram_business_account: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
      username: Schema.optional(Schema.String),
    }),
  ),
  name: Schema.optional(Schema.String),
  username: Schema.optional(Schema.String),
});

const ProfileDataListSchema = Schema.Array(ProfileDataItemSchema);

const ProfileLookupSchema = Schema.Struct({
  data: Schema.optional(
    Schema.Union([
      Schema.Struct({
        id: Schema.optional(Schema.String),
        name: Schema.optional(Schema.String),
        user: Schema.optional(
          Schema.Struct({
            display_name: Schema.optional(Schema.String),
            open_id: Schema.optional(Schema.String),
            username: Schema.optional(Schema.String),
          }),
        ),
        username: Schema.optional(Schema.String),
      }),
      ProfileDataListSchema,
    ]),
  ),
  id: Schema.optional(Schema.String),
  items: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        snippet: Schema.optional(
          Schema.Struct({
            customUrl: Schema.optional(Schema.String),
            title: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
  ),
  name: Schema.optional(Schema.String),
  resourceNames: Schema.optional(Schema.Array(Schema.String)),
  sub: Schema.optional(Schema.String),
  username: Schema.optional(Schema.String),
});

const decodeJsonResponse = <S extends Schema.Decoder<unknown, never>>(
  text: string,
  schema: S,
): Effect.Effect<S["Type"] | null> =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(text).pipe(Effect.orElseSucceed(() => null));

const THREADS_EXCHANGE_URL = "https://graph.threads.net/access_token";
const THREADS_REFRESH_URL = "https://graph.threads.net/refresh_access_token";
const BLUESKY_DEFAULT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const LONG_LIVED_TOKEN_THRESHOLD_SEC = 24 * 60 * 60;

const encodeBasicAuth = (clientId: string, clientSecret: string): string => {
  const bytes = new TextEncoder().encode(`${clientId}:${clientSecret}`);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return globalThis.btoa(binary);
};

const decodeJwtExpiryMs = (token: string): number | null => {
  const parts = token.trim().split(".");
  if (parts.length !== 3) {
    return null;
  }

  const payloadPart = parts[1];
  if (payloadPart === undefined || payloadPart.length === 0) {
    return null;
  }

  try {
    const normalized = payloadPart.replaceAll("-", "+").replaceAll("_", "/");
    const padLen = (4 - (normalized.length % 4)) % 4;
    const binary = globalThis.atob(`${normalized}${"=".repeat(padLen)}`);
    const bytes = new Uint8Array(binary.length);
    for (let idx = 0; idx < binary.length; idx += 1) {
      bytes[idx] = binary.codePointAt(idx) ?? 0;
    }

    const decoded = Schema.decodeOption(Schema.fromJsonString(JwtPayloadExpirySchema))(
      new TextDecoder().decode(bytes),
    );
    if (Option.isNone(decoded) || !Number.isFinite(decoded.value.exp) || decoded.value.exp <= 0) {
      return null;
    }

    return Math.round(decoded.value.exp * 1000);
  } catch {
    return null;
  }
};

type ParsedExpiresIn =
  | { readonly kind: "absent" }
  | { readonly kind: "invalid" }
  | { readonly kind: "valid"; readonly seconds: number };

const parseExpiresInSec = (raw: number | string | undefined): ParsedExpiresIn => {
  if (raw === undefined) {
    return { kind: "absent" };
  }

  const numOpt = Schema.decodeUnknownOption(Schema.Finite)(raw);
  if (Option.isSome(numOpt)) {
    return numOpt.value > 0 ? { kind: "valid", seconds: numOpt.value } : { kind: "invalid" };
  }

  const strOpt = Schema.decodeUnknownOption(Schema.String)(raw);
  if (Option.isNone(strOpt)) {
    return { kind: "invalid" };
  }

  const trimmed = strOpt.value.trim();
  if (!/^\d+(?:\.\d+)?$/u.test(trimmed)) {
    return { kind: "invalid" };
  }

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) && parsed > 0
    ? { kind: "valid", seconds: parsed }
    : { kind: "invalid" };
};

const hasOAuthTokenError = (tokenData: typeof OAuthTokenResponseSchema.Type | null): boolean => {
  if (tokenData === null) {
    return false;
  }

  for (const candidate of [tokenData.error, tokenData.data?.error]) {
    if (candidate === undefined) {
      continue;
    }

    const strOpt = Schema.decodeUnknownOption(Schema.String)(candidate);
    if (Option.isSome(strOpt)) {
      const normalized = strOpt.value.trim().toLowerCase();
      if (normalized.length > 0 && normalized !== "ok") {
        return true;
      }
      continue;
    }

    const objOpt = Schema.decodeUnknownOption(OAuthTokenErrorObjectSchema)(candidate);
    if (Option.isSome(objOpt)) {
      const code = objOpt.value.code?.trim().toLowerCase() ?? "";
      if (code.length > 0 && code !== "ok") {
        return true;
      }
      if ((objOpt.value.message?.trim().length ?? 0) > 0 && code !== "ok") {
        return true;
      }
    }
  }

  return false;
};

export class OAuthTokenRefreshError extends Schema.TaggedError<
  OAuthTokenRefreshError,
  { readonly brand: unique symbol }
>()("OAuthTokenRefreshError", {
  code: Schema.Literals([
    "http_error",
    "invalid_response",
    "no_refresh_token",
    "unconfigured_credentials",
  ]),
  reason: Schema.String,
}) {}

export interface RefreshedOAuthToken {
  readonly accessToken: Redacted.Redacted<string>;
  readonly expiresAtMs: number | null;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly scopes?: string;
}

const executeTokenRefreshRequest = (
  publicHttp: PublicHttp["Service"],
  providerLabel: string,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<string, OAuthTokenRefreshError> =>
  Effect.gen(function* () {
    const response = yield* publicHttp.execute(request).pipe(
      Effect.mapError(
        (err) =>
          new OAuthTokenRefreshError({
            code: "http_error",
            reason: `OAuth token refresh request failed for "${providerLabel}" (${err._tag})`,
          }),
      ),
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new OAuthTokenRefreshError({
        code: "http_error",
        reason: `OAuth token refresh for "${providerLabel}" failed with HTTP ${String(response.status)}`,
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
  readonly existingRefreshToken: Redacted.Redacted<string> | null;
  readonly nowMs: number;
  readonly providerLabel: string;
  readonly rawText: string;
  readonly selfExtendingToken: boolean;
}): Effect.Effect<RefreshedOAuthToken, OAuthTokenRefreshError> =>
  Effect.gen(function* () {
    const tokenData = yield* decodeJsonResponse(input.rawText, OAuthTokenResponseSchema);
    if (hasOAuthTokenError(tokenData)) {
      return yield* new OAuthTokenRefreshError({
        code: "http_error",
        reason: `OAuth provider "${input.providerLabel}" rejected token refresh`,
      });
    }

    const accessToken = tokenData?.access_token ?? tokenData?.data?.access_token;
    if (accessToken === undefined || accessToken.trim().length === 0) {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: `OAuth token refresh for "${input.providerLabel}" returned no access_token`,
      });
    }

    const expiresInParsed = parseExpiresInSec(tokenData?.expires_in ?? tokenData?.data?.expires_in);
    if (expiresInParsed.kind === "invalid") {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: `OAuth token refresh for "${input.providerLabel}" returned invalid expires_in`,
      });
    }

    const expiresAtMs =
      expiresInParsed.kind === "valid"
        ? input.nowMs + Math.round(expiresInParsed.seconds * 1000)
        : null;
    const returnedRefresh = tokenData?.refresh_token ?? tokenData?.data?.refresh_token;
    let nextRefreshToken = input.existingRefreshToken;
    if (returnedRefresh !== undefined && returnedRefresh.trim().length > 0) {
      nextRefreshToken = Redacted.make(returnedRefresh);
    } else if (input.selfExtendingToken && input.existingRefreshToken !== null) {
      nextRefreshToken = Redacted.make(accessToken);
    }

    const scopes = tokenData?.scope ?? tokenData?.data?.scope;

    return {
      accessToken: Redacted.make(accessToken),
      expiresAtMs,
      refreshToken: nextRefreshToken,
      ...(scopes !== undefined && scopes.trim().length > 0 ? { scopes } : {}),
    };
  });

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
        ? "https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}"
        : "https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token";
    const request = HttpClientRequest.get(lookupUrl).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${input.userAccessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
    );
    const rawText = yield* executeTokenRefreshRequest(input.publicHttp, input.platform, request);
    const parsed = yield* decodeJsonResponse(rawText, ProfileLookupSchema);
    const dataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed?.data);
    if (Option.isNone(dataList)) {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: `Meta /me/accounts lookup for "${input.platform}" returned an unexpected payload`,
      });
    }

    const matchingPage =
      input.platform === "instagram"
        ? dataList.value.find(
            (page) => page.instagram_business_account?.id === input.externalAccountId,
          )
        : dataList.value.find((page) => page.id === input.externalAccountId);
    const pageToken = matchingPage?.access_token?.trim();

    if (pageToken === undefined || pageToken.length === 0) {
      return yield* new OAuthTokenRefreshError({
        code: "invalid_response",
        reason: `Meta /me/accounts refresh for "${input.platform}" did not return a matching Page access_token`,
      });
    }

    return pageToken;
  });

const upgradeMetaShortLivedToken = (input: {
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
} | null> =>
  Effect.gen(function* () {
    const form = new URLSearchParams();
    form.set("grant_type", "fb_exchange_token");
    form.set("client_id", input.clientId);
    form.set("client_secret", input.clientSecret);
    form.set("fb_exchange_token", input.accessToken);

    const request = HttpClientRequest.post(input.tokenUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
    );
    const res = yield* input.publicHttp.execute(request).pipe(Effect.orElseSucceed(() => null));
    if (res === null || res.status < 200 || res.status >= 300) {
      return null;
    }

    const rawText = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
    const tokenData = yield* decodeJsonResponse(rawText, OAuthTokenResponseSchema);
    if (hasOAuthTokenError(tokenData)) {
      return null;
    }

    const upgraded = tokenData?.access_token?.trim() ?? tokenData?.data?.access_token?.trim();
    if (upgraded === undefined || upgraded.length === 0) {
      return null;
    }

    const expiresInParsed = parseExpiresInSec(tokenData?.expires_in ?? tokenData?.data?.expires_in);
    if (expiresInParsed.kind === "invalid") {
      return null;
    }

    return {
      accessToken: upgraded,
      expiresAtMs:
        expiresInParsed.kind === "valid"
          ? input.nowMs + Math.round(expiresInParsed.seconds * 1000)
          : null,
      isLongLived:
        expiresInParsed.kind === "absent" ||
        expiresInParsed.seconds >= LONG_LIVED_TOKEN_THRESHOLD_SEC,
    };
  });

const upgradeThreadsShortLivedToken = (input: {
  readonly accessToken: string;
  readonly clientSecret: string;
  readonly nowMs: number;
  readonly publicHttp: PublicHttp["Service"];
}): Effect.Effect<{ readonly accessToken: string; readonly expiresAtMs: number | null } | null> =>
  Effect.gen(function* () {
    const exchangeUrl = new URL(THREADS_EXCHANGE_URL);
    exchangeUrl.searchParams.set("grant_type", "th_exchange_token");
    exchangeUrl.searchParams.set("client_secret", input.clientSecret);
    exchangeUrl.searchParams.set("access_token", input.accessToken);

    const request = HttpClientRequest.get(exchangeUrl.toString()).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
    );
    const res = yield* input.publicHttp.execute(request).pipe(Effect.orElseSucceed(() => null));
    if (res === null || res.status < 200 || res.status >= 300) {
      return null;
    }

    const rawText = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
    const tokenData = yield* decodeJsonResponse(rawText, OAuthTokenResponseSchema);
    if (hasOAuthTokenError(tokenData)) {
      return null;
    }

    const upgraded = tokenData?.access_token?.trim() ?? tokenData?.data?.access_token?.trim();
    if (upgraded === undefined || upgraded.length === 0) {
      return null;
    }

    const expiresInParsed = parseExpiresInSec(tokenData?.expires_in ?? tokenData?.data?.expires_in);
    if (expiresInParsed.kind === "invalid") {
      return null;
    }

    return {
      accessToken: upgraded,
      expiresAtMs:
        expiresInParsed.kind === "valid"
          ? input.nowMs + Math.round(expiresInParsed.seconds * 1000)
          : null,
    };
  });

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

    const rawService = (stored.credentials.serviceUrl ?? "https://bsky.social")
      .trim()
      .replace(/\/+$/u, "");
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

    return {
      accessToken: Redacted.make(session.accessJwt),
      expiresAtMs: decodeJwtExpiryMs(session.accessJwt) ?? nowMs + BLUESKY_DEFAULT_SESSION_TTL_MS,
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

    const byoXApp =
      stored.platform === "x"
        ? yield* vault
            .getByoXAppCredentials(stored.workspaceId)
            .pipe(Effect.orElseSucceed(() => null))
        : null;
    const creds = resolveSocialAppCredentials(
      config,
      stored.platform,
      byoXApp !== null
        ? { clientId: byoXApp.clientId, clientSecret: Redacted.value(byoXApp.clientSecret) }
        : null,
    );
    if (creds === null) {
      return false;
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
    const creds = resolveAdAppCredentials(config, stored.network);
    if (creds === null) {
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
 * SSRF-guarded OAuth token refresh helper supporting all 8 social platforms:
 * - X (2h access token with refresh_token rotation + BYO X App credentials)
 * - YouTube / Google (1h access token preserving refresh_token)
 * - TikTok (24h access token using `client_key`)
 * - LinkedIn (`grant_type=refresh_token`)
 * - Threads (`grant_type=th_refresh_token` long-lived token rotation)
 * - Facebook & Instagram (`grant_type=fb_exchange_token` User token rotation + matching Page token re-derivation)
 * - Bluesky (AT Protocol `refreshSession` for App Password sessions with JWT `exp` decoding, or OAuth `refresh_token`)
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

    const byoXApp =
      stored.platform === "x"
        ? yield* vault
            .getByoXAppCredentials(stored.workspaceId)
            .pipe(Effect.orElseSucceed(() => null))
        : null;
    const creds = resolveSocialAppCredentials(
      config,
      stored.platform,
      byoXApp !== null
        ? { clientId: byoXApp.clientId, clientSecret: Redacted.value(byoXApp.clientSecret) }
        : null,
    );
    if (creds === null) {
      return yield* new OAuthTokenRefreshError({
        code: "unconfigured_credentials",
        reason: `OAuth client credentials for "${stored.platform}" are not configured`,
      });
    }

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
        existingRefreshToken: stored.refreshToken,
        nowMs,
        providerLabel: "threads",
        rawText,
        selfExtendingToken: true,
      });
    }

    const desc = SOCIAL_OAUTH_DESCRIPTORS[stored.platform];
    if (stored.platform === "facebook" || stored.platform === "instagram") {
      const rotated = yield* refreshMetaLongLivedToken({
        accessToken: stored.credentials.accessToken,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        existingRefreshToken: stored.refreshToken,
        expiresAtMs: stored.expiresAtMs,
        nowMs,
        providerLabel: stored.platform,
        publicHttp,
        rawRefresh,
        tokenUrl: desc.tokenUrl,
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
      form.set("client_key", creds.clientId);
      form.set("client_secret", creds.clientSecret);
    } else {
      form.set("client_id", creds.clientId);
      if (creds.clientSecret.length > 0 && stored.platform !== "x") {
        form.set("client_secret", creds.clientSecret);
      }
    }

    let request = HttpClientRequest.post(desc.tokenUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
    );
    if (stored.platform === "x" && creds.clientSecret.length > 0) {
      const basic = encodeBasicAuth(creds.clientId, creds.clientSecret);
      request = HttpClientRequest.setHeader(request, "authorization", `Basic ${basic}`);
    }

    const rawText = yield* executeTokenRefreshRequest(publicHttp, stored.platform, request);

    return yield* parseOAuthRefreshResponse({
      existingRefreshToken: stored.refreshToken,
      nowMs,
      providerLabel: stored.platform,
      rawText,
      selfExtendingToken: false,
    });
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

    const creds = resolveAdAppCredentials(config, stored.network);
    if (creds === null) {
      return yield* new OAuthTokenRefreshError({
        code: "unconfigured_credentials",
        reason: `OAuth client credentials for "${stored.network}" Ads are not configured`,
      });
    }

    const rawRefresh =
      stored.refreshToken !== null ? Redacted.value(stored.refreshToken).trim() : "";
    const desc = AD_OAUTH_DESCRIPTORS[stored.network];
    const providerLabel = `${stored.network} ads`;

    if (stored.network === "meta") {
      return yield* refreshMetaLongLivedToken({
        accessToken: stored.credentials.accessToken,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        existingRefreshToken: stored.refreshToken,
        expiresAtMs: stored.expiresAtMs,
        nowMs,
        providerLabel,
        publicHttp,
        rawRefresh,
        tokenUrl: desc.tokenUrl,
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
    form.set("client_id", creds.clientId);
    form.set("client_secret", creds.clientSecret);

    const request = HttpClientRequest.post(desc.tokenUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
    );
    const rawText = yield* executeTokenRefreshRequest(publicHttp, providerLabel, request);

    return yield* parseOAuthRefreshResponse({
      existingRefreshToken: stored.refreshToken,
      nowMs,
      providerLabel,
      rawText,
      selfExtendingToken: false,
    });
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
    const store = yield* OperationalStore;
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

    const state = `ost_${randomTokenHex(24)}`;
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

    const apiBase = config.apiUrl.replace(/\/+$/u, "");
    const callbackUrl = `${apiBase}/api/oauth/social/${input.platform}/callback`;
    const desc = SOCIAL_OAUTH_DESCRIPTORS[input.platform];
    const url = new URL(desc.authUrl);

    if (input.platform === "tiktok") {
      url.searchParams.set("client_key", creds.clientId);
    } else {
      url.searchParams.set("client_id", creds.clientId);
    }
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", desc.defaultScopes);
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

    if (input.network === "google" && Option.isNone(config.googleAdsDeveloperToken)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "GOOGLE_ADS_DEVELOPER_TOKEN is required to connect Google Ads" },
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

    const apiBase = config.apiUrl.replace(/\/+$/u, "");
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

const resolveSocialProfile = (
  publicHttp: PublicHttp["Service"],
  platform: SocialPlatform,
  accessToken: string,
  tokenMeta: typeof OAuthTokenResponseSchema.Type,
): Effect.Effect<{
  readonly displayName: string;
  readonly effectiveAccessToken?: string;
  readonly externalAccountId: string;
  readonly handle: string;
}> =>
  Effect.gen(function* () {
    const fallbackId =
      tokenMeta.open_id ??
      tokenMeta.data?.open_id ??
      tokenMeta.sub ??
      (tokenMeta.user_id !== undefined
        ? String(tokenMeta.user_id)
        : `${platform}_${randomTokenHex(6)}`);

    const PROFILE_LOOKUP_URLS: Readonly<Record<SocialPlatform, string | null>> = {
      bluesky: null,
      facebook: "https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token",
      instagram:
        "https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}",
      linkedin: "https://api.linkedin.com/v2/userinfo",
      threads: "https://graph.threads.net/v1.0/me?fields=id,username,name",
      tiktok: "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username",
      x: "https://api.x.com/2/users/me",
      youtube: "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
    };
    const lookupUrl = PROFILE_LOOKUP_URLS[platform];

    if (lookupUrl === null) {
      return {
        displayName: `${platform} account`,
        externalAccountId: fallbackId,
        handle: `@${fallbackId}`,
      };
    }

    const req = HttpClientRequest.get(lookupUrl).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
    );

    const res = yield* publicHttp.execute(req).pipe(Effect.orElseSucceed(() => null));
    if (res === null || res.status < 200 || res.status >= 300) {
      const normalizedFallback =
        platform === "linkedin" && !fallbackId.startsWith("urn:li:")
          ? `urn:li:person:${fallbackId}`
          : fallbackId;
      return {
        displayName: `${platform} account`,
        externalAccountId: normalizedFallback,
        handle: `@${fallbackId}`,
      };
    }

    const rawText = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* decodeJsonResponse(rawText, ProfileLookupSchema);
    if (parsed === null) {
      const normalizedFallback =
        platform === "linkedin" && !fallbackId.startsWith("urn:li:")
          ? `urn:li:person:${fallbackId}`
          : fallbackId;
      return {
        displayName: `${platform} account`,
        externalAccountId: normalizedFallback,
        handle: `@${fallbackId}`,
      };
    }

    if (platform === "youtube" && parsed.items && parsed.items.length > 0) {
      const channel = parsed.items[0];
      const extId = channel?.id ?? fallbackId;
      const title = channel?.snippet?.title ?? "YouTube Channel";
      const customUrl = channel?.snippet?.customUrl ?? `@${extId}`;
      return {
        displayName: title,
        externalAccountId: extId,
        handle: customUrl.startsWith("@") ? customUrl : `@${customUrl}`,
      };
    }

    const dataObj =
      parsed.data !== undefined && !("length" in parsed.data) ? parsed.data : undefined;

    if (platform === "x" && dataObj !== undefined) {
      const extId = dataObj.id ?? fallbackId;
      const username = dataObj.username ?? extId;
      return {
        displayName: dataObj.name ?? username,
        externalAccountId: extId,
        handle: `@${username.replace(/^@/u, "")}`,
      };
    }

    if (platform === "tiktok" && dataObj?.user !== undefined) {
      const extId = dataObj.user.open_id ?? fallbackId;
      const username = dataObj.user.username ?? extId;
      return {
        displayName: dataObj.user.display_name ?? username,
        externalAccountId: extId,
        handle: `@${username.replace(/^@/u, "")}`,
      };
    }

    const dataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed.data);
    if (platform === "instagram" && Option.isSome(dataList) && dataList.value.length > 0) {
      const pageWithIg = dataList.value.find(
        (page) => page.instagram_business_account?.id !== undefined,
      );
      const ig = pageWithIg?.instagram_business_account;
      const igId = ig?.id;
      if (ig !== undefined && igId !== undefined && igId.length > 0) {
        const username = ig.username ?? ig.name ?? igId;
        return {
          displayName: ig.name ?? username,
          ...(pageWithIg?.access_token !== undefined && pageWithIg.access_token.length > 0
            ? { effectiveAccessToken: pageWithIg.access_token }
            : {}),
          externalAccountId: igId,
          handle: `@${username.replace(/^@/u, "")}`,
        };
      }
    }

    if (platform === "facebook" && Option.isSome(dataList) && dataList.value.length > 0) {
      const page = dataList.value[0];
      const extId = page?.id ?? fallbackId;
      const name = page?.name ?? "Facebook Page";
      return {
        displayName: name,
        ...(page?.access_token !== undefined && page.access_token.length > 0
          ? { effectiveAccessToken: page.access_token }
          : {}),
        externalAccountId: extId,
        handle: `@${name.toLowerCase().replace(/[^a-z0-9]+/gu, "") || extId}`,
      };
    }

    const rawExtId = parsed.sub ?? parsed.id ?? fallbackId;
    const extId =
      platform === "linkedin" && !rawExtId.startsWith("urn:li:")
        ? `urn:li:person:${rawExtId}`
        : rawExtId;
    const rawHandle = parsed.username ?? parsed.name ?? rawExtId;
    return {
      displayName: parsed.name ?? rawHandle,
      externalAccountId: extId,
      handle: rawHandle.startsWith("@")
        ? rawHandle
        : `@${rawHandle.replace(/\s+/gu, "").toLowerCase()}`,
    };
  });

const resolveAdAccountProfile = (
  publicHttp: PublicHttp["Service"],
  network: AdNetwork,
  accessToken: string,
  developerToken: Option.Option<Redacted.Redacted<string>>,
): Effect.Effect<{ readonly displayName: string; readonly externalAccountId: string }> =>
  Effect.gen(function* () {
    if (network === "meta") {
      const req = HttpClientRequest.get(
        "https://graph.facebook.com/v22.0/me/adaccounts?fields=account_id,id,name",
      ).pipe(HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`));
      const res = yield* publicHttp.execute(req).pipe(Effect.orElseSucceed(() => null));
      if (res !== null && res.status >= 200 && res.status < 300) {
        const text = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
        const parsed = yield* decodeJsonResponse(text, ProfileLookupSchema);
        const dataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed?.data);
        if (Option.isSome(dataList) && dataList.value.length > 0) {
          const account = dataList.value[0];
          const externalAccountId =
            account?.account_id ??
            account?.id?.replace(/^act_/u, "") ??
            `meta_${randomTokenHex(4)}`;
          return {
            displayName: account?.name ?? `Meta Ad Account ${externalAccountId}`,
            externalAccountId,
          };
        }
      }
      const fallback = `meta_${randomTokenHex(4)}`;
      return { displayName: `Meta Ad Account ${fallback}`, externalAccountId: fallback };
    }

    // Google Ads accessible customer lookup (requires developer-token header!)
    let req = HttpClientRequest.get(
      "https://googleads.googleapis.com/v26/customers:listAccessibleCustomers",
    ).pipe(HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`));
    if (Option.isSome(developerToken)) {
      req = HttpClientRequest.setHeader(
        req,
        "developer-token",
        Redacted.value(developerToken.value),
      );
    }
    const res = yield* publicHttp.execute(req).pipe(Effect.orElseSucceed(() => null));
    if (res !== null && res.status >= 200 && res.status < 300) {
      const text = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
      const parsed = yield* decodeJsonResponse(text, ProfileLookupSchema);
      const firstResource = parsed?.resourceNames?.[0];
      if (firstResource !== undefined) {
        const customerId = firstResource.replace(/^customers\//u, "");
        return {
          displayName: `Google Ads ${customerId}`,
          externalAccountId: customerId,
        };
      }
    }
    const fallback = `${String(1000000000 + (Number.parseInt(randomTokenHex(4), 16) % 8999999999))}`;

    return { displayName: `Google Ads ${fallback}`, externalAccountId: fallback };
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

    // 1. Provider capability discovery (zero secrets)
    yield* router.add("GET", "/api/oauth/providers", () =>
      Effect.succeed(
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
              configured: resolveSocialAppCredentials(config, "linkedin", null) !== null,
              mode: "oauth2",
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
        }),
      ),
    );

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

        if (oauthError !== null) {
          if (stateParam !== null) {
            const consumed = yield* store
              .consumeOAuthState(stateParam)
              .pipe(Effect.orElseSucceed(() => null));
            if (consumed !== null) {
              return HttpServerResponse.redirect(
                appendRedirectQuery(consumed.redirectAfter, { oauth_error: oauthError }),
                { status: 302 },
              );
            }
          }

          return HttpServerResponse.jsonUnsafe(
            { error: `OAuth provider returned error: ${oauthError}` },
            { status: 400 },
          );
        }

        if (code === null || stateParam === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Missing OAuth code or state parameter" },
            { status: 400 },
          );
        }

        const oauthState = yield* store
          .consumeOAuthState(stateParam)
          .pipe(Effect.orElseSucceed(() => null));
        if (
          oauthState === null ||
          oauthState.kind !== "social" ||
          oauthState.provider !== platform
        ) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid or expired OAuth state" },
            { status: 400 },
          );
        }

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

        const apiBase = config.apiUrl.replace(/\/+$/u, "");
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
          return HttpServerResponse.jsonUnsafe(
            { error: `OAuth token exchange failed for "${platform}"` },
            { status: 502 },
          );
        }

        const tokenText = yield* tokenRes.text.pipe(Effect.orElseSucceed(() => ""));
        const tokenData = yield* decodeJsonResponse(tokenText, OAuthTokenResponseSchema);
        const initialAccessToken = tokenData?.access_token ?? tokenData?.data?.access_token;
        if (
          hasOAuthTokenError(tokenData) ||
          initialAccessToken === undefined ||
          initialAccessToken.length === 0
        ) {
          return HttpServerResponse.jsonUnsafe(
            { error: `OAuth provider "${platform}" did not return an access_token` },
            { status: 502 },
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const initialExpiresParsed = parseExpiresInSec(
          tokenData?.expires_in ?? tokenData?.data?.expires_in,
        );
        let accessToken = initialAccessToken;
        let refreshToken = tokenData?.refresh_token ?? tokenData?.data?.refresh_token ?? null;
        let expiresAtMs: number | null =
          initialExpiresParsed.kind === "valid"
            ? nowMs + Math.round(initialExpiresParsed.seconds * 1000)
            : null;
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

        const scopes = tokenData?.scope ?? tokenData?.data?.scope ?? desc.defaultScopes;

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
            return HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, { oauth_error: "plan_limit_reached" }),
              { status: 302 },
            );
          }
        }

        const profile = yield* resolveSocialProfile(
          publicHttp,
          platform,
          accessToken,
          tokenData ?? {},
        );
        const sysHeaders = yield* auth.internalSystemHeaders("oauth-connect-callback");

        // Redeem visitor Connect Link BEFORE storing credentials so maxUses/revocation/expiry
        // rejections block credential creation.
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
            return HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: "connect_link_invalid",
              }),
              { status: 302 },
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
            return HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: "connect_link_exhausted",
              }),
              { status: 302 },
            );
          }
        }

        const socialAccountId = SocialAccountId.make(`soc_${platform}_${randomTokenHex(6)}`);
        const storedAccessToken = profile.effectiveAccessToken ?? accessToken;
        // Meta Page Access Tokens derived from a long-lived User token do not expire.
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
            scopes,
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
          return HttpServerResponse.redirect(
            appendRedirectQuery(oauthState.redirectAfter, { oauth_error: "connect_failed" }),
            { status: 302 },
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

        return HttpServerResponse.redirect(
          appendRedirectQuery(oauthState.redirectAfter, { accountId: socialAccountId }),
          { status: 302 },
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

        if (oauthError !== null) {
          if (stateParam !== null) {
            const consumed = yield* store
              .consumeOAuthState(stateParam)
              .pipe(Effect.orElseSucceed(() => null));
            if (consumed !== null) {
              return HttpServerResponse.redirect(
                appendRedirectQuery(consumed.redirectAfter, { oauth_error: oauthError }),
                { status: 302 },
              );
            }
          }

          return HttpServerResponse.jsonUnsafe(
            { error: `Ad OAuth provider returned error: ${oauthError}` },
            { status: 400 },
          );
        }

        if (code === null || stateParam === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Missing OAuth code or state parameter" },
            { status: 400 },
          );
        }

        const oauthState = yield* store
          .consumeOAuthState(stateParam)
          .pipe(Effect.orElseSucceed(() => null));
        if (oauthState === null || oauthState.kind !== "ad" || oauthState.provider !== network) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid or expired ad OAuth state" },
            { status: 400 },
          );
        }

        const creds = resolveAdAppCredentials(config, network);
        if (creds === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: `OAuth credentials for "${network}" Ads are not configured` },
            { status: 503 },
          );
        }

        const apiBase = config.apiUrl.replace(/\/+$/u, "");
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
          return HttpServerResponse.jsonUnsafe(
            { error: `Ad OAuth token exchange failed for "${network}"` },
            { status: 502 },
          );
        }

        const tokenText = yield* tokenRes.text.pipe(Effect.orElseSucceed(() => ""));
        const tokenData = yield* decodeJsonResponse(tokenText, OAuthTokenResponseSchema);
        const initialAccessToken = tokenData?.access_token ?? tokenData?.data?.access_token;
        if (
          hasOAuthTokenError(tokenData) ||
          initialAccessToken === undefined ||
          initialAccessToken.length === 0
        ) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Ad OAuth provider "${network}" did not return an access_token` },
            { status: 502 },
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const initialExpiresParsed = parseExpiresInSec(
          tokenData?.expires_in ?? tokenData?.data?.expires_in,
        );
        let accessToken = initialAccessToken;
        const refreshToken = tokenData?.refresh_token ?? tokenData?.data?.refresh_token ?? null;
        let expiresAtMs: number | null =
          initialExpiresParsed.kind === "valid"
            ? nowMs + Math.round(initialExpiresParsed.seconds * 1000)
            : null;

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
            return HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: "connect_link_invalid",
              }),
              { status: 302 },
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
            return HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: "connect_link_exhausted",
              }),
              { status: 302 },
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
            refreshToken: refreshToken !== null ? Redacted.make(refreshToken) : null,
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
          return HttpServerResponse.redirect(
            appendRedirectQuery(oauthState.redirectAfter, { oauth_error: "connect_failed" }),
            { status: 302 },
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

        return HttpServerResponse.redirect(
          appendRedirectQuery(oauthState.redirectAfter, { accountId: adAccountId }),
          { status: 302 },
        );
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );
  }),
);
