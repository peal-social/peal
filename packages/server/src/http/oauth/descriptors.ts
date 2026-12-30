import { DEFAULT_API_VERSION as LINKEDIN_API_VERSION } from "@distilled.cloud/linkedin/Credentials";
import { DEFAULT_API_VERSION as META_GRAPH_API_VERSION } from "@distilled.cloud/meta-business/Credentials";
import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { ServerConfig, ServerConfigValues } from "../../config/ServerConfig.ts";
import { stripTrailingSlashes } from "../../shared/ServerHelpers.ts";

export { LINKEDIN_API_VERSION, META_GRAPH_API_VERSION };

/** Pages asked for in one `/me/accounts` answer. Meta sends 25 unless told otherwise. */
export const META_PAGE_LIST_LIMIT = 100;

export const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const META_COMMENTS_INBOX_SCOPE = "pages_read_user_content";
const THREADS_LOCATION_SCOPE = "threads_location_tagging";
export const THREADS_EXCHANGE_URL = "https://graph.threads.net/access_token";
export const THREADS_REFRESH_URL = "https://graph.threads.net/refresh_access_token";
export const TIKTOK_ADS_REVOKE_URL =
  "https://business-api.tiktok.com/open_api/v1.3/oauth2/revoke_token/";
export const TIKTOK_ORGANIC_REVOKE_URL = "https://open.tiktokapis.com/v2/oauth/revoke/";
export const GOOGLE_OAUTH_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const LINKEDIN_OAUTH_REVOKE_URL = "https://www.linkedin.com/oauth/v2/revoke";
export const X_OAUTH_REVOKE_URL = "https://api.x.com/2/oauth2/revoke";
export const BLUESKY_DEFAULT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const LONG_LIVED_TOKEN_THRESHOLD_SEC = 24 * 60 * 60;
export const LINKEDIN_PROFILE_SCOPES = "openid profile w_member_social";
export const LINKEDIN_PAGE_SCOPES =
  "rw_organization_admin r_organization_social w_organization_social";
export const YOUTUBE_FORCE_SSL_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";

export interface SocialOAuthDescriptor {
  readonly authUrl: string;
  readonly defaultScopes: string;
  readonly mode: "app_password_or_oauth" | "oauth2";
  readonly tokenUrl: string;
}

export const SOCIAL_OAUTH_DESCRIPTORS: Readonly<Record<SocialPlatform, SocialOAuthDescriptor>> = {
  bluesky: {
    authUrl: "https://bsky.social/oauth/authorize",
    defaultScopes: "atproto transition:generic",
    mode: "app_password_or_oauth",
    tokenUrl: "https://bsky.social/oauth/token",
  },
  facebook: {
    authUrl: `https://www.facebook.com/${META_GRAPH_API_VERSION}/dialog/oauth`,
    defaultScopes:
      "pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,read_insights",
    mode: "oauth2",
    tokenUrl: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token`,
  },
  instagram: {
    authUrl: `https://www.facebook.com/${META_GRAPH_API_VERSION}/dialog/oauth`,
    defaultScopes:
      "instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_insights,pages_show_list,pages_read_engagement",
    mode: "oauth2",
    tokenUrl: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token`,
  },
  linkedin: {
    authUrl: "https://www.linkedin.com/oauth/v2/authorization",
    defaultScopes: LINKEDIN_PROFILE_SCOPES,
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
    defaultScopes: "user.info.basic,user.info.profile,video.publish,video.upload,video.list",
    mode: "oauth2",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
  },
  x: {
    authUrl: "https://x.com/i/oauth2/authorize",
    defaultScopes: "tweet.read tweet.write users.read media.write offline.access",
    mode: "oauth2",
    tokenUrl: "https://api.x.com/2/oauth2/token",
  },
  youtube: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    defaultScopes:
      "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl",
    mode: "oauth2",
    tokenUrl: "https://oauth2.googleapis.com/token",
  },
};

export const AD_OAUTH_DESCRIPTORS: Readonly<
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
    authUrl: `https://www.facebook.com/${META_GRAPH_API_VERSION}/dialog/oauth`,
    // Boosting a Page post needs the Page scopes: the ad points at the post by its `object_story_id`.
    scopes: "ads_read,ads_management,pages_show_list,pages_read_engagement,pages_manage_ads",
    tokenUrl: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token`,
  },
  tiktok: {
    authUrl: "https://business-api.tiktok.com/portal/auth",
    // TikTok takes no scope parameter: permissions are fixed on the app in My Apps.
    scopes: "",
    tokenUrl: "https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/",
  },
  x: {
    authUrl: "https://api.x.com/oauth/authorize",
    scopes: "ads.read,ads.write",
    tokenUrl: "https://api.x.com/oauth/access_token",
  },
};

/** An address TikTok may return to instead. Peal passes what arrives here on to the usual callback. */
export const TIKTOK_SHORT_CALLBACK_PATH = "/connect/tiktok/callback";

/**
 * Where a network sends people back to. TikTok reviews an app together with its address, and a new
 * one takes a new review, so an app approved with another address keeps it.
 */
export const socialCallbackUrl = (
  config: Pick<ServerConfigValues, "apiUrl" | "tiktokRedirectUri">,
  platform: SocialPlatform,
): string =>
  platform === "tiktok" && Option.isSome(config.tiktokRedirectUri)
    ? config.tiktokRedirectUri.value
    : `${stripTrailingSlashes(config.apiUrl)}/api/oauth/social/${platform}/callback`;

export const resolveSocialOAuthScopes = (
  platform: SocialPlatform,
  loginKind: SocialLoginKind | null | undefined,
  gates: {
    readonly metaCommentsInboxEnabled?: boolean;
    readonly threadsLocationTaggingEnabled?: boolean;
    readonly youtubeFirstCommentEnabled: boolean;
  },
): string => {
  if (platform === "linkedin" && loginKind === "linkedinPage") {
    return LINKEDIN_PAGE_SCOPES;
  }

  const { defaultScopes } = SOCIAL_OAUTH_DESCRIPTORS[platform];
  if (platform === "youtube" && !gates.youtubeFirstCommentEnabled) {
    return defaultScopes
      .split(" ")
      .filter((scope) => scope !== YOUTUBE_FORCE_SSL_SCOPE)
      .join(" ");
  }
  // Reads what visitors write on a Page. Nothing in Peal does that yet, so it is off by default.
  if (platform === "facebook" && gates.metaCommentsInboxEnabled === true) {
    return `${defaultScopes},${META_COMMENTS_INBOX_SCOPE}`;
  }
  // Threads lets people grant this before Meta gave it to the app, and then refuses every search.
  if (platform === "threads" && gates.threadsLocationTaggingEnabled === true) {
    return `${defaultScopes},${THREADS_LOCATION_SCOPE}`;
  }

  return defaultScopes;
};

export const canPostFirstComment = (platform: SocialPlatform, scopes: string): boolean => {
  if (platform !== "facebook" && platform !== "instagram" && platform !== "youtube") {
    return true;
  }

  const scopeTokens = new Set(scopes.split(/[\s,]+/u).filter((token) => token.length > 0));
  if (platform === "facebook") {
    return scopeTokens.has("pages_manage_engagement");
  }
  if (platform === "instagram") {
    return scopeTokens.has("instagram_manage_comments");
  }

  return scopeTokens.has(YOUTUBE_FORCE_SSL_SCOPE);
};

export const inferLinkedInLoginKind = (input: {
  readonly externalAccountId: string;
  readonly scopes: string;
}): "linkedinPage" | "linkedinProfile" => {
  if (input.externalAccountId.startsWith("urn:li:organization:")) {
    return "linkedinPage";
  }

  const scopeTokens = new Set(input.scopes.split(/[\s,]+/u).filter((token) => token.length > 0));
  if (
    scopeTokens.has("w_organization_social") ||
    scopeTokens.has("rw_organization_admin") ||
    scopeTokens.has("r_organization_social")
  ) {
    return "linkedinPage";
  }

  return "linkedinProfile";
};

const pairCreds = (
  idOpt: Option.Option<string>,
  secretOpt: Option.Option<Redacted.Redacted<string>>,
): { readonly clientId: string; readonly clientSecret: string } | null =>
  Option.isSome(idOpt) && Option.isSome(secretOpt)
    ? { clientId: idOpt.value, clientSecret: Redacted.value(secretOpt.value) }
    : null;

/** Client ID of the X app this server signs people in with, when one is configured. */
export const configuredXClientId = (config: ServerConfig["Service"]): string | null =>
  Option.getOrNull(config.xClientId);

/**
 * Whether X bills this server's own app for calls made with a stored token. The app that issued
 * the token decides, not the one the workspace saved. An unknown issuer counts as this server's.
 */
export const isXTokenBilledToServer = (
  config: ServerConfig["Service"],
  oauthClientId: string | null | undefined,
): boolean =>
  oauthClientId === null ||
  oauthClientId === undefined ||
  oauthClientId === configuredXClientId(config);

/**
 * The X app that issued a token, which is the only one X accepts for it. Tokens stored before Peal
 * recorded their app are taken to be the workspace's own.
 */
export const resolveIssuingXApp = (
  config: ServerConfig["Service"],
  oauthClientId: string | null | undefined,
  byoXApp: { readonly clientId: string; readonly clientSecret: string } | null,
): { readonly clientId: string; readonly clientSecret: string } | null => {
  const platformApp = pairCreds(config.xClientId, config.xClientSecret);
  if (oauthClientId === null || oauthClientId === undefined) {
    return byoXApp ?? platformApp;
  }

  return [platformApp, byoXApp].find((app) => app?.clientId === oauthClientId) ?? null;
};

export const resolveSocialAppCredentials = (
  config: ServerConfig["Service"],
  platform: SocialPlatform,
  byoXApp: { readonly clientId: string; readonly clientSecret: string } | null,
  loginKind?: SocialLoginKind | null,
): { readonly clientId: string; readonly clientSecret: string } | null =>
  Match.value(platform).pipe(
    Match.when("linkedin", () =>
      loginKind === "linkedinPage"
        ? pairCreds(config.linkedinPagesClientId, config.linkedinPagesClientSecret)
        : pairCreds(config.linkedinClientId, config.linkedinClientSecret),
    ),
    Match.when("x", () => byoXApp ?? pairCreds(config.xClientId, config.xClientSecret)),
    Match.when("instagram", () => pairCreds(config.metaAppId, config.metaAppSecret)),
    Match.when("facebook", () => pairCreds(config.metaAppId, config.metaAppSecret)),
    Match.when("threads", () => pairCreds(config.threadsAppId, config.threadsAppSecret)),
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

export const resolveAdAppCredentials = (
  config: ServerConfig["Service"],
  network: AdNetwork,
): { readonly clientId: string; readonly clientSecret: string } | null => {
  if (network === "meta") {
    return pairCreds(config.metaAppId, config.metaAppSecret);
  }
  if (network === "tiktok") {
    return pairCreds(config.tiktokAdsAppId, config.tiktokAdsAppSecret);
  }
  if (network === "x") {
    return config.xAdsEnabled ? pairCreds(config.xAdsConsumerKey, config.xAdsConsumerSecret) : null;
  }

  return (
    pairCreds(config.googleAdsClientId, config.googleAdsClientSecret) ??
    pairCreds(config.googleClientId, config.googleClientSecret)
  );
};

export const OAuthTokenErrorObjectSchema = Schema.Struct({
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

export const OAuthTokenResponseSchema = Schema.Struct({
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

/** Tokens are a few hundred characters. Anyone can run the server that returns them. */
const maxBlueskyTokenLength = 8192;

export const BlueskySessionResponseSchema = Schema.Struct({
  accessJwt: Schema.NonEmptyString.check(Schema.isMaxLength(maxBlueskyTokenLength)),
  did: Schema.NonEmptyString,
  handle: Schema.NonEmptyString,
  refreshJwt: Schema.optional(Schema.String.check(Schema.isMaxLength(maxBlueskyTokenLength))),
});

export const BlueskySessionRequestJson = Schema.fromJsonString(
  Schema.Struct({
    identifier: Schema.String,
    password: Schema.String,
  }),
);

export const ProfileDataItemSchema = Schema.Struct({
  access_token: Schema.optional(Schema.String),
  account_id: Schema.optional(Schema.String),
  currency: Schema.optional(Schema.String),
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

export const ProfileDataListSchema = Schema.Array(ProfileDataItemSchema);

export const LinkedInOrganizationAclItemSchema = Schema.Struct({
  organization: Schema.optional(Schema.String),
  organizationTarget: Schema.optional(Schema.String),
  role: Schema.optional(Schema.String),
  roleAssignee: Schema.optional(Schema.String),
  state: Schema.optional(Schema.String),
});

export const LinkedInOrganizationAclsResponseSchema = Schema.Struct({
  elements: Schema.optional(Schema.Array(LinkedInOrganizationAclItemSchema)),
});

export const LinkedInOrganizationResponseSchema = Schema.Struct({
  id: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  localizedName: Schema.optional(Schema.String),
  vanityName: Schema.optional(Schema.String),
});

export const ProfileLookupSchema = Schema.Struct({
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

export const decodeJsonResponse = <S extends Schema.Decoder<unknown, never>>(
  text: string,
  schema: S,
): Effect.Effect<S["Type"] | null> =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(text).pipe(Effect.orElseSucceed(() => null));

export const encodeBasicAuth = (clientId: string, clientSecret: string): string =>
  Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");

export const decodeJwtExpiryMs = (token: string): number | null => {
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
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.codePointAt(index) ?? 0;
    }

    const maybePayload = Schema.decodeOption(Schema.fromJsonString(JwtPayloadExpirySchema))(
      new TextDecoder().decode(bytes),
    );
    if (
      Option.isNone(maybePayload) ||
      !Number.isFinite(maybePayload.value.exp) ||
      maybePayload.value.exp <= 0
    ) {
      return null;
    }

    return Math.round(maybePayload.value.exp * 1000);
  } catch {
    return null;
  }
};

export type ParsedExpiresIn =
  | { readonly kind: "absent" }
  | { readonly kind: "invalid" }
  | { readonly kind: "valid"; readonly seconds: number };

export const parseExpiresInSec = (raw: number | string | undefined): ParsedExpiresIn => {
  if (raw === undefined) {
    return { kind: "absent" };
  }

  const maybeNumber = Schema.decodeUnknownOption(Schema.Finite)(raw);
  if (Option.isSome(maybeNumber)) {
    return maybeNumber.value > 0
      ? { kind: "valid", seconds: maybeNumber.value }
      : { kind: "invalid" };
  }

  const maybeText = Schema.decodeUnknownOption(Schema.String)(raw);
  if (Option.isNone(maybeText)) {
    return { kind: "invalid" };
  }

  const trimmed = maybeText.value.trim();
  if (!/^\d+(?:\.\d+)?$/u.test(trimmed)) {
    return { kind: "invalid" };
  }

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) && parsed > 0
    ? { kind: "valid", seconds: parsed }
    : { kind: "invalid" };
};

export const hasOAuthTokenError = (
  tokenData: typeof OAuthTokenResponseSchema.Type | null,
): boolean => {
  if (tokenData === null) {
    return false;
  }

  for (const candidate of [tokenData.error, tokenData.data?.error]) {
    if (candidate === undefined) {
      continue;
    }

    const maybeText = Schema.decodeUnknownOption(Schema.String)(candidate);
    if (Option.isSome(maybeText)) {
      const normalized = maybeText.value.trim().toLowerCase();
      if (normalized.length > 0 && normalized !== "ok") {
        return true;
      }
      continue;
    }

    const maybeErrorObject = Schema.decodeUnknownOption(OAuthTokenErrorObjectSchema)(candidate);
    if (Option.isSome(maybeErrorObject)) {
      const code = maybeErrorObject.value.code?.trim().toLowerCase() ?? "";
      if (code.length > 0 && code !== "ok") {
        return true;
      }
      if ((maybeErrorObject.value.message?.trim().length ?? 0) > 0 && code !== "ok") {
        return true;
      }
    }
  }

  return false;
};

export class OAuthTokenParseError extends Schema.TaggedError<
  OAuthTokenParseError,
  { readonly brand: unique symbol }
>()("OAuthTokenParseError", {
  code: Schema.Literals(["invalid_expires_in", "missing_access_token", "provider_rejected"]),
  reason: Schema.String,
}) {}

export interface ParsedOAuthTokenResponse {
  readonly accessToken: string;
  readonly data: typeof OAuthTokenResponseSchema.Type;
  readonly expiresAtMs: number | null;
  readonly isLongLived: boolean;
  readonly refreshToken: string | null;
  readonly scope: string | undefined;
}

/**
 * Shared parser for OAuth token exchange, short-to-long-lived token upgrade (Meta & Threads),
 * and token refresh JSON responses.
 */
export const parseOAuthTokenResponse = (input: {
  readonly nowMs: number;
  readonly providerLabel: string;
  readonly rawText: string;
}): Effect.Effect<ParsedOAuthTokenResponse, OAuthTokenParseError> =>
  Effect.gen(function* () {
    const tokenData = yield* decodeJsonResponse(input.rawText, OAuthTokenResponseSchema);
    if (hasOAuthTokenError(tokenData)) {
      return yield* new OAuthTokenParseError({
        code: "provider_rejected",
        reason: `OAuth provider "${input.providerLabel}" rejected token response`,
      });
    }

    const accessToken = tokenData?.access_token?.trim() ?? tokenData?.data?.access_token?.trim();
    if (tokenData === null || accessToken === undefined || accessToken.length === 0) {
      return yield* new OAuthTokenParseError({
        code: "missing_access_token",
        reason: `OAuth provider "${input.providerLabel}" returned no access_token`,
      });
    }

    const expiresInParsed = parseExpiresInSec(tokenData.expires_in ?? tokenData.data?.expires_in);
    if (expiresInParsed.kind === "invalid") {
      return yield* new OAuthTokenParseError({
        code: "invalid_expires_in",
        reason: `OAuth provider "${input.providerLabel}" returned invalid expires_in`,
      });
    }

    const rawRefresh = tokenData.refresh_token?.trim() ?? tokenData.data?.refresh_token?.trim();
    const scope = tokenData.scope ?? tokenData.data?.scope;

    return {
      accessToken,
      data: tokenData,
      expiresAtMs:
        expiresInParsed.kind === "valid"
          ? input.nowMs + Math.round(expiresInParsed.seconds * 1000)
          : null,
      isLongLived:
        expiresInParsed.kind === "absent" ||
        expiresInParsed.seconds >= LONG_LIVED_TOKEN_THRESHOLD_SEC,
      refreshToken: rawRefresh !== undefined && rawRefresh.length > 0 ? rawRefresh : null,
      scope: scope !== undefined && scope.trim().length > 0 ? scope : undefined,
    };
  });
