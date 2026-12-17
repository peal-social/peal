import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { entitlementsFor } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { ServerConfig } from "../config/ServerConfig.ts";
import type { OperationalStore } from "../db/OperationalStore.ts";
import { randomTokenHex } from "../http/HttpHelpers.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";

export interface OAuthClientCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface SocialOAuthDescriptor {
  readonly authUrl: string;
  readonly defaultScopes: string;
  readonly mode: "app_password_or_oauth" | "oauth2";
  readonly pkce?: boolean;
  readonly profileUrl: string | null;
  readonly tokenUrl: string;
  readonly useClientKey?: boolean;
}

export interface AdOAuthDescriptor {
  readonly authUrl: string;
  readonly scopes: string;
  readonly tokenUrl: string;
}

export const SOCIAL_OAUTH_DESCRIPTORS: Readonly<Record<SocialPlatform, SocialOAuthDescriptor>> = {
  bluesky: {
    authUrl: "https://bsky.social/oauth/authorize",
    defaultScopes: "atproto transition:generic",
    mode: "app_password_or_oauth",
    pkce: true,
    profileUrl: null,
    tokenUrl: "https://bsky.social/oauth/token",
  },
  facebook: {
    authUrl: "https://www.facebook.com/v22.0/dialog/oauth",
    defaultScopes: "pages_show_list,pages_read_engagement,pages_manage_posts",
    mode: "oauth2",
    profileUrl: "https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token",
    tokenUrl: "https://graph.facebook.com/v22.0/oauth/access_token",
  },
  instagram: {
    authUrl: "https://www.facebook.com/v22.0/dialog/oauth",
    defaultScopes:
      "instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list",
    mode: "oauth2",
    profileUrl:
      "https://graph.facebook.com/v22.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}",
    tokenUrl: "https://graph.facebook.com/v22.0/oauth/access_token",
  },
  linkedin: {
    authUrl: "https://www.linkedin.com/oauth/v2/authorization",
    defaultScopes: "openid profile w_member_social r_organization_social w_organization_social",
    mode: "oauth2",
    profileUrl: "https://api.linkedin.com/v2/userinfo",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
  },
  threads: {
    authUrl: "https://threads.net/oauth/authorize",
    defaultScopes: "threads_basic,threads_content_publish,threads_manage_insights",
    mode: "oauth2",
    profileUrl: "https://graph.threads.net/v1.0/me?fields=id,username,name",
    tokenUrl: "https://graph.threads.net/oauth/access_token",
  },
  tiktok: {
    authUrl: "https://www.tiktok.com/v2/auth/authorize/",
    defaultScopes: "user.info.basic,video.publish,video.list",
    mode: "oauth2",
    pkce: true,
    profileUrl: "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    useClientKey: true,
  },
  x: {
    authUrl: "https://x.com/i/oauth2/authorize",
    defaultScopes: "tweet.read tweet.write users.read offline.access",
    mode: "oauth2",
    pkce: true,
    profileUrl: "https://api.x.com/2/users/me",
    tokenUrl: "https://api.x.com/2/oauth2/token",
  },
  youtube: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    defaultScopes:
      "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
    mode: "oauth2",
    profileUrl: "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
    tokenUrl: "https://oauth2.googleapis.com/token",
  },
};

export const AD_OAUTH_DESCRIPTORS: Readonly<Record<AdNetwork, AdOAuthDescriptor>> = {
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
): OAuthClientCredentials | null =>
  Option.isSome(idOpt) && Option.isSome(secretOpt)
    ? { clientId: idOpt.value, clientSecret: Redacted.value(secretOpt.value) }
    : null;

export const resolveSocialAppCredentials = (
  config: ServerConfig["Service"],
  platform: SocialPlatform,
  byoXApp: OAuthClientCredentials | null,
): OAuthClientCredentials | null =>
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

export const resolveAdAppCredentials = (
  config: ServerConfig["Service"],
  network: AdNetwork,
): OAuthClientCredentials | null =>
  network === "meta"
    ? pairCreds(config.metaAppId, config.metaAppSecret)
    : (pairCreds(config.googleAdsClientId, config.googleAdsClientSecret) ??
      pairCreds(config.googleClientId, config.googleClientSecret));

const OAuthTokenErrorObjectSchema = Schema.Struct({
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

export const BlueskySessionResponseSchema = Schema.Struct({
  accessJwt: Schema.NonEmptyString,
  did: Schema.NonEmptyString,
  handle: Schema.NonEmptyString,
  refreshJwt: Schema.optional(Schema.String),
});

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

export const ProfileDataListSchema = Schema.Array(ProfileDataItemSchema);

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

export const encodeBasicAuth = (clientId: string, clientSecret: string): string => {
  const bytes = new TextEncoder().encode(`${clientId}:${clientSecret}`);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return globalThis.btoa(binary);
};

export const decodeJwtExpiryMs = (token: string): number | null => {
  const parts = token.trim().split(".");
  const payloadPart = parts.length === 3 ? parts[1] : undefined;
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

export type ParsedExpiresIn =
  | { readonly kind: "absent" }
  | { readonly kind: "invalid" }
  | { readonly kind: "valid"; readonly seconds: number };

export const parseExpiresInSec = (raw: number | string | undefined): ParsedExpiresIn => {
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
      if ((code.length > 0 || (objOpt.value.message?.trim().length ?? 0) > 0) && code !== "ok") {
        return true;
      }
    }
  }

  return false;
};

export interface ParsedOAuthToken {
  readonly accessToken: string;
  readonly expiresAtMs: number | null;
  readonly expiresIn: ParsedExpiresIn;
  readonly raw: typeof OAuthTokenResponseSchema.Type;
  readonly refreshToken: string | null;
  readonly scope: string | undefined;
}

/**
 * Single parser for OAuth token exchange, upgrade, and refresh JSON payloads across all providers.
 */
export const parseOAuthTokenPayload = (
  rawText: string,
  nowMs: number,
  options?: { readonly allowInvalidExpiry?: boolean },
): Effect.Effect<ParsedOAuthToken | null> =>
  Effect.gen(function* () {
    const tokenData = yield* decodeJsonResponse(rawText, OAuthTokenResponseSchema);
    if (tokenData === null || hasOAuthTokenError(tokenData)) {
      return null;
    }

    const accessToken = tokenData.access_token?.trim() ?? tokenData.data?.access_token?.trim();
    if (accessToken === undefined || accessToken.length === 0) {
      return null;
    }

    const expiresIn = parseExpiresInSec(tokenData.expires_in ?? tokenData.data?.expires_in);
    if (expiresIn.kind === "invalid" && options?.allowInvalidExpiry !== true) {
      return null;
    }

    const rawRefresh = tokenData.refresh_token?.trim() ?? tokenData.data?.refresh_token?.trim();
    const scope = tokenData.scope?.trim() ?? tokenData.data?.scope?.trim();

    return {
      accessToken,
      expiresAtMs: expiresIn.kind === "valid" ? nowMs + Math.round(expiresIn.seconds * 1000) : null,
      expiresIn,
      raw: tokenData,
      refreshToken: rawRefresh !== undefined && rawRefresh.length > 0 ? rawRefresh : null,
      scope: scope !== undefined && scope.length > 0 ? scope : undefined,
    };
  });

/**
 * Builds an `application/x-www-form-urlencoded` token POST request with provider auth quirks
 * (TikTok `client_key`, X HTTP Basic Auth, standard `client_id` + `client_secret`).
 */
export const buildOAuthTokenPostRequest = (input: {
  readonly creds: OAuthClientCredentials;
  readonly extraParams: Readonly<Record<string, string>>;
  readonly provider: SocialPlatform | AdNetwork;
  readonly tokenUrl: string;
}): HttpClientRequest.HttpClientRequest => {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(input.extraParams)) {
    form.set(key, value);
  }

  if (input.provider === "tiktok") {
    form.set("client_key", input.creds.clientId);
    form.set("client_secret", input.creds.clientSecret);
  } else {
    form.set("client_id", input.creds.clientId);
    if (input.creds.clientSecret.length > 0 && input.provider !== "x") {
      form.set("client_secret", input.creds.clientSecret);
    }
  }

  let request = HttpClientRequest.post(input.tokenUrl).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
    HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
  );

  if (input.provider === "x" && input.creds.clientSecret.length > 0) {
    request = HttpClientRequest.setHeader(
      request,
      "authorization",
      `Basic ${encodeBasicAuth(input.creds.clientId, input.creds.clientSecret)}`,
    );
  }

  return request;
};

/**
 * Shared social-account plan-limit check used across owner starts, Bluesky connect, callbacks,
 * and public client connect links. Returns the limit exceeded (`number`) or `null` if allowed.
 */
export const findExceededSocialAccountLimit = (input: {
  readonly billingEnabledDefault: boolean;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<number | null> =>
  Effect.gen(function* () {
    const billing = yield* input.store
      .getWorkspaceBilling(input.workspaceId)
      .pipe(Effect.orElseSucceed(() => null));
    const billingEnabled = billing?.billingEnabled ?? input.billingEnabledDefault;
    const planEntitlement = entitlementsFor(billing?.tier ?? "free", billingEnabled);
    if (planEntitlement.maxSocialAccounts === null) {
      return null;
    }

    const activeCount = yield* input.store
      .countWorkspaceTokens(input.workspaceId, "social")
      .pipe(Effect.orElseSucceed(() => 0));

    return activeCount >= planEntitlement.maxSocialAccounts
      ? planEntitlement.maxSocialAccounts
      : null;
  });

export const enforceSocialPlanLimitResponse = (input: {
  readonly billingEnabledDefault: boolean;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<void, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const limit = yield* findExceededSocialAccountLimit(input);
    if (limit !== null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error: `Plan limit reached (${String(limit)} connected social accounts). Upgrade plan to connect more accounts.`,
          },
          { status: 403 },
        ),
      );
    }
  });

export const resolveSocialProfile = (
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

    const normalizedFallback = () => ({
      displayName: `${platform} account`,
      externalAccountId:
        platform === "linkedin" && !fallbackId.startsWith("urn:li:")
          ? `urn:li:person:${fallbackId}`
          : fallbackId,
      handle: `@${fallbackId}`,
    });

    const lookupUrl = SOCIAL_OAUTH_DESCRIPTORS[platform].profileUrl;
    if (lookupUrl === null) {
      return normalizedFallback();
    }

    const req = HttpClientRequest.get(lookupUrl).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
    );

    const res = yield* publicHttp.execute(req).pipe(Effect.orElseSucceed(() => null));
    if (res === null || res.status < 200 || res.status >= 300) {
      return normalizedFallback();
    }

    const rawText = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* decodeJsonResponse(rawText, ProfileLookupSchema);
    if (parsed === null) {
      return normalizedFallback();
    }

    if (platform === "youtube" && parsed.items && parsed.items.length > 0) {
      const channel = parsed.items[0];
      const extId = channel?.id ?? fallbackId;
      const customUrl = channel?.snippet?.customUrl ?? `@${extId}`;
      return {
        displayName: channel?.snippet?.title ?? "YouTube Channel",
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

export const resolveAdAccountProfile = (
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
    const fallback = String(1000000000 + (Number.parseInt(randomTokenHex(4), 16) % 8999999999));

    return { displayName: `Google Ads ${fallback}`, externalAccountId: fallback };
  });
