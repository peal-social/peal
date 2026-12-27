import type { AdNetwork, Iso4217Currency } from "@peal/shared/Ads";
import { Iso4217Currency as Iso4217CurrencySchema } from "@peal/shared/Ads";
import type { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { PublicHttp } from "../../outbound/PublicHttp.ts";
import type { OAuthTokenResponseSchema } from "./descriptors.ts";
import {
  LINKEDIN_API_VERSION,
  LinkedInOrganizationAclsResponseSchema,
  LinkedInOrganizationResponseSchema,
  META_GRAPH_API_VERSION,
  ProfileDataListSchema,
  ProfileLookupSchema,
  decodeJsonResponse,
} from "./descriptors.ts";
import { resolveXAdAccountProfile } from "./xAdsOAuth1.ts";

export class OAuthProfileLookupError extends Schema.TaggedError<
  OAuthProfileLookupError,
  { readonly brand: unique symbol }
>()("OAuthProfileLookupError", {
  code: Schema.Literals([
    "invalid_profile_response",
    "no_accessible_ad_account",
    "no_facebook_page",
    "no_instagram_business_account",
    "no_linkedin_organization",
    "profile_lookup_failed",
  ]),
  provider: Schema.String,
  reason: Schema.String,
}) {}

export interface ResolvedSocialProfile {
  readonly displayName: string;
  readonly effectiveAccessToken?: string;
  readonly externalAccountId: string;
  readonly handle: string;
  readonly providerUserId?: string | null;
}

export interface ResolvedAdAccountProfile {
  readonly currency?: Iso4217Currency;
  readonly displayName: string;
  readonly externalAccountId: string;
  readonly providerUserId?: string | null;
}

const GoogleAdsCustomerSearchSchema = Schema.Struct({
  results: Schema.optional(
    Schema.Array(
      Schema.Struct({
        customer: Schema.optional(
          Schema.Struct({
            currencyCode: Schema.optional(Schema.String),
            descriptiveName: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
  ),
});

const parseOptionalIso4217Currency = (raw: string | undefined): Iso4217Currency | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.trim().toUpperCase();
  const maybeCurrency = Schema.decodeOption(Iso4217CurrencySchema)(normalized);

  return Option.isSome(maybeCurrency) ? maybeCurrency.value : undefined;
};

const SOCIAL_PROFILE_LOOKUP_URLS: Readonly<Record<SocialPlatform, string | null>> = {
  bluesky: null,
  facebook: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?fields=id,name,access_token`,
  instagram: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}`,
  linkedin: "https://api.linkedin.com/v2/userinfo",
  threads: "https://graph.threads.net/v1.0/me?fields=id,username,name",
  tiktok: "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username",
  x: "https://api.x.com/2/users/me",
  youtube: "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
};

const LINKEDIN_ORG_ACLS_URL =
  "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&state=APPROVED";
const LINKEDIN_ALLOWED_ORG_ROLES = new Set(["ADMINISTRATOR", "CONTENT_ADMINISTRATOR"]);
const LINKEDIN_ORG_URN_PREFIX = "urn:li:organization:";
const LINKEDIN_ORG_ID_RE = /^[A-Za-z0-9_-]+$/u;
const META_USER_ID_LOOKUP_URL = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me?fields=id`;
const META_PERMISSIONS_LOOKUP_URL = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/permissions`;

const MetaPermissionsResponseSchema = Schema.Struct({
  data: Schema.optional(
    Schema.Array(
      Schema.Struct({
        permission: Schema.optional(Schema.String),
        status: Schema.optional(Schema.String),
      }),
    ),
  ),
});

const MetaGraphErrorSchema = Schema.Struct({
  error: Schema.optional(
    Schema.Struct({
      code: Schema.optional(Schema.Finite),
      error_subcode: Schema.optional(Schema.Finite),
      message: Schema.optional(Schema.String),
      type: Schema.optional(Schema.String),
    }),
  ),
});

const formatMetaGraphError = (
  status: number,
  graphErr: NonNullable<(typeof MetaGraphErrorSchema.Type)["error"]>,
): string => {
  const parts = [`HTTP ${String(status)}`];
  if (graphErr.code !== undefined) {
    parts.push(`code=${String(graphErr.code)}`);
  }
  if (graphErr.error_subcode !== undefined) {
    parts.push(`subcode=${String(graphErr.error_subcode)}`);
  }
  const typeLabel = graphErr.type?.trim();
  if (typeLabel) {
    parts.push(typeLabel);
  }
  const messageLabel = graphErr.message?.trim();
  if (messageLabel) {
    parts.push(messageLabel.slice(0, 200));
  }
  return parts.join(" · ");
};

const describeUpstreamHttpFailure = (
  response: HttpClientResponse.HttpClientResponse | null,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    if (response === null) {
      return "network_error";
    }

    const bodyText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* decodeJsonResponse(bodyText, MetaGraphErrorSchema);
    const graphErr = parsed?.error;

    return graphErr !== undefined
      ? formatMetaGraphError(response.status, graphErr)
      : `HTTP ${String(response.status)}`;
  });

const nonEmptyTrimmed = (value: string | undefined): string | null => {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const makeBearerJsonGetRequest = (url: string, accessToken: string) =>
  HttpClientRequest.get(url).pipe(
    HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
    HttpClientRequest.setHeader("accept", "application/json"),
  );

const fetchBearerJson = <A>(
  publicHttp: PublicHttp["Service"],
  {
    url,
    accessToken,
    schema,
  }: {
    readonly url: string;
    readonly accessToken: string;
    readonly schema: Schema.Decoder<A, never>;
  },
): Effect.Effect<A | null> =>
  Effect.gen(function* () {
    const request = makeBearerJsonGetRequest(url, accessToken);
    const response = yield* publicHttp.execute(request).pipe(Effect.orElseSucceed(() => null));
    if (response === null || response.status < 200 || response.status >= 300) {
      return null;
    }

    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));

    return yield* decodeJsonResponse(text, schema);
  });

/**
 * Fetches the authorizing Facebook user's App-Scoped User ID (ASID) using their User Access Token.
 * Stored on Facebook, Instagram, and Meta Ads token records so Meta Data Deletion & Deauthorize
 * callbacks (`signed_request.user_id`) match and revoke all credentials authorized by that user.
 */
export const resolveMetaAppScopedUserId = (
  publicHttp: PublicHttp["Service"],
  userAccessToken: string,
): Effect.Effect<string | null> =>
  fetchBearerJson(publicHttp, {
    url: META_USER_ID_LOOKUP_URL,
    accessToken: userAccessToken,
    schema: ProfileLookupSchema,
  }).pipe(Effect.map((parsed) => nonEmptyTrimmed(parsed?.id)));

/**
 * Queries Meta `/me/permissions` so Peal records only the scopes actually granted by the user
 * (Meta's `/oauth/access_token` response omits granted scopes).
 */
export const resolveMetaGrantedPermissions = (
  publicHttp: PublicHttp["Service"],
  userAccessToken: string,
): Effect.Effect<string | null> =>
  fetchBearerJson(publicHttp, {
    url: META_PERMISSIONS_LOOKUP_URL,
    accessToken: userAccessToken,
    schema: MetaPermissionsResponseSchema,
  }).pipe(
    Effect.map((parsed) => {
      const granted = (parsed?.data ?? [])
        .filter((entry) => entry.status === "granted" && (entry.permission?.trim().length ?? 0) > 0)
        .map((entry) => entry.permission?.trim() ?? "");

      return Array.match(granted, {
        onEmpty: () => null,
        onNonEmpty: (permissions) => permissions.join(","),
      });
    }),
  );

const tokenMetaAccountId = (tokenMeta: typeof OAuthTokenResponseSchema.Type): string | null =>
  nonEmptyTrimmed(tokenMeta.open_id) ??
  nonEmptyTrimmed(tokenMeta.data?.open_id) ??
  nonEmptyTrimmed(tokenMeta.sub) ??
  (tokenMeta.user_id !== undefined ? nonEmptyTrimmed(String(tokenMeta.user_id)) : null);

const extractLinkedInOrgId = (rawOrg: string): string | null => {
  const trimmed = rawOrg.trim();
  if (trimmed.startsWith(LINKEDIN_ORG_URN_PREFIX)) {
    const id = trimmed.slice(LINKEDIN_ORG_URN_PREFIX.length).trim();
    return LINKEDIN_ORG_ID_RE.test(id) ? id : null;
  }

  return /^\d+$/u.test(trimmed) ? trimmed : null;
};

const resolveLinkedInOrganizationProfile = (
  publicHttp: PublicHttp["Service"],
  accessToken: string,
  linkedinApiVersion = LINKEDIN_API_VERSION,
): Effect.Effect<ResolvedSocialProfile, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    const aclReq = HttpClientRequest.get(LINKEDIN_ORG_ACLS_URL).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.setHeader("LinkedIn-Version", linkedinApiVersion),
      HttpClientRequest.setHeader("x-restli-protocol-version", "2.0.0"),
    );

    const aclRes = yield* publicHttp.execute(aclReq).pipe(Effect.orElseSucceed(() => null));
    if (aclRes === null || aclRes.status < 200 || aclRes.status >= 300) {
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: "linkedin",
        reason: `LinkedIn organizationAcls lookup failed (${aclRes === null ? "network_error" : `HTTP ${String(aclRes.status)}`})`,
      });
    }

    const aclText = yield* aclRes.text.pipe(Effect.orElseSucceed(() => ""));
    const parsedAcls = yield* decodeJsonResponse(aclText, LinkedInOrganizationAclsResponseSchema);
    if (parsedAcls === null) {
      return yield* new OAuthProfileLookupError({
        code: "invalid_profile_response",
        provider: "linkedin",
        reason: "LinkedIn organizationAcls lookup returned an invalid JSON payload",
      });
    }

    const approvedElements = (parsedAcls.elements ?? []).filter(
      (entry) =>
        (entry.state === undefined || entry.state.trim().toUpperCase() === "APPROVED") &&
        (entry.role === undefined ||
          LINKEDIN_ALLOWED_ORG_ROLES.has(entry.role.trim().toUpperCase())),
    );
    let orgNumericId: string | null = null;
    let roleAssignee: string | null = null;
    for (const entry of approvedElements) {
      const candidate =
        nonEmptyTrimmed(entry.organization) ?? nonEmptyTrimmed(entry.organizationTarget);
      if (candidate !== null) {
        const extracted = extractLinkedInOrgId(candidate);
        if (extracted !== null) {
          orgNumericId = extracted;
          roleAssignee = nonEmptyTrimmed(entry.roleAssignee);
          break;
        }
      }
    }

    if (orgNumericId === null) {
      return yield* new OAuthProfileLookupError({
        code: "no_linkedin_organization",
        provider: "linkedin",
        reason:
          "No administered LinkedIn Company Page was returned for this authorization. Ensure the authorizing member is a Page administrator and the Community Management API scopes are granted.",
      });
    }

    const orgUrn = `${LINKEDIN_ORG_URN_PREFIX}${orgNumericId}`;

    // Best-effort organization detail lookup to populate human-friendly name & vanity handle.
    const orgReq = HttpClientRequest.get(
      `https://api.linkedin.com/rest/organizations/${encodeURIComponent(orgNumericId)}`,
    ).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.setHeader("LinkedIn-Version", linkedinApiVersion),
      HttpClientRequest.setHeader("x-restli-protocol-version", "2.0.0"),
    );

    const orgRes = yield* publicHttp.execute(orgReq).pipe(Effect.orElseSucceed(() => null));
    const orgBody =
      orgRes !== null && orgRes.status >= 200 && orgRes.status < 300
        ? yield* orgRes.text.pipe(Effect.orElseSucceed(() => ""))
        : "";
    const orgInfo =
      orgBody.length > 0
        ? yield* decodeJsonResponse(orgBody, LinkedInOrganizationResponseSchema)
        : null;

    const localizedName = nonEmptyTrimmed(orgInfo?.localizedName);
    const vanityName = nonEmptyTrimmed(orgInfo?.vanityName);
    const displayName = localizedName ?? vanityName ?? `LinkedIn Page ${orgNumericId}`;
    const rawHandle =
      vanityName ??
      (localizedName !== null
        ? localizedName.toLowerCase().replace(/[^a-z0-9]+/gu, "") || orgNumericId
        : orgNumericId);

    return {
      displayName,
      externalAccountId: orgUrn,
      handle: rawHandle.startsWith("@") ? rawHandle : `@${rawHandle.replace(/^@/u, "")}`,
      ...(roleAssignee !== null ? { providerUserId: roleAssignee } : {}),
    };
  });

/**
 * Resolves the connected social account identity from the upstream provider API.
 * Fails closed with `OAuthProfileLookupError` instead of fabricating synthetic account IDs.
 */
export const resolveSocialProfile = (
  publicHttp: PublicHttp["Service"],
  platform: SocialPlatform,
  accessToken: string,
  tokenMeta: typeof OAuthTokenResponseSchema.Type,
  loginKind?: SocialLoginKind | null,
  options?: {
    readonly grantedScopes?: string | undefined;
    readonly linkedinApiVersion?: string | undefined;
  },
): Effect.Effect<ResolvedSocialProfile, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    if (platform === "linkedin" && loginKind === "linkedinPage") {
      return yield* resolveLinkedInOrganizationProfile(
        publicHttp,
        accessToken,
        options?.linkedinApiVersion,
      );
    }

    let lookupUrl = SOCIAL_PROFILE_LOOKUP_URLS[platform];
    if (platform === "tiktok") {
      const granted = options?.grantedScopes
        ? new Set(options.grantedScopes.split(/[\s,]+/u).filter((token) => token.length > 0))
        : null;
      const fields =
        granted === null || granted.has("user.info.profile")
          ? "open_id,display_name,username"
          : "open_id,display_name";
      lookupUrl = `https://open.tiktokapis.com/v2/user/info/?fields=${fields}`;
    }
    const tokenId = tokenMetaAccountId(tokenMeta);

    // Bluesky OAuth has no fixed profile endpoint here; require an ID from the token response.
    if (lookupUrl === null) {
      if (tokenId === null) {
        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: platform,
          reason: `OAuth token response for "${platform}" did not include an account identifier`,
        });
      }

      return {
        displayName: `${platform} account`,
        externalAccountId: tokenId,
        handle: `@${tokenId}`,
      };
    }

    const request = makeBearerJsonGetRequest(lookupUrl, accessToken);

    const response = yield* publicHttp.execute(request).pipe(Effect.orElseSucceed(() => null));
    if (response === null || response.status < 200 || response.status >= 300) {
      const detail = yield* describeUpstreamHttpFailure(response);
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: platform,
        reason: `Profile lookup for "${platform}" failed (${detail})`,
      });
    }

    const rawText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* decodeJsonResponse(rawText, ProfileLookupSchema);
    if (parsed === null) {
      return yield* new OAuthProfileLookupError({
        code: "invalid_profile_response",
        provider: platform,
        reason: `Profile lookup for "${platform}" returned an invalid JSON payload`,
      });
    }

    if (platform === "youtube") {
      const channel = parsed.items?.[0];
      const extId = nonEmptyTrimmed(channel?.id);
      if (extId === null) {
        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: platform,
          reason: "No YouTube channel was returned for the authorized Google account",
        });
      }
      const title = nonEmptyTrimmed(channel?.snippet?.title) ?? "YouTube Channel";
      const customUrl = nonEmptyTrimmed(channel?.snippet?.customUrl) ?? `@${extId}`;
      return {
        displayName: title,
        externalAccountId: extId,
        handle: customUrl.startsWith("@") ? customUrl : `@${customUrl}`,
      };
    }

    const dataObj =
      parsed.data !== undefined && !("length" in parsed.data) ? parsed.data : undefined;

    if (platform === "x") {
      const extId = nonEmptyTrimmed(dataObj?.id);
      if (extId === null) {
        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: platform,
          reason: "X /2/users/me response did not include a user id",
        });
      }
      const username = nonEmptyTrimmed(dataObj?.username) ?? extId;
      return {
        displayName: nonEmptyTrimmed(dataObj?.name) ?? username,
        externalAccountId: extId,
        handle: `@${username.replace(/^@/u, "")}`,
      };
    }

    if (platform === "tiktok") {
      const extId = nonEmptyTrimmed(dataObj?.user?.open_id);
      if (extId === null) {
        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: platform,
          reason: "TikTok user info response did not include an open_id",
        });
      }
      const username = nonEmptyTrimmed(dataObj?.user?.username) ?? extId;
      return {
        displayName: nonEmptyTrimmed(dataObj?.user?.display_name) ?? username,
        externalAccountId: extId,
        handle: `@${username.replace(/^@/u, "")}`,
      };
    }

    const maybeDataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed.data);

    if (platform === "instagram") {
      const pageWithIg = Option.isSome(maybeDataList)
        ? maybeDataList.value.find(
            (page) => nonEmptyTrimmed(page.instagram_business_account?.id) !== null,
          )
        : undefined;
      const ig = pageWithIg?.instagram_business_account;
      const igId = nonEmptyTrimmed(ig?.id);
      if (ig === undefined || igId === null) {
        return yield* new OAuthProfileLookupError({
          code: "no_instagram_business_account",
          provider: platform,
          reason:
            "No Instagram Business account linked to a managed Facebook Page was found for this authorization",
        });
      }
      const username = nonEmptyTrimmed(ig.username) ?? nonEmptyTrimmed(ig.name) ?? igId;
      const pageToken = nonEmptyTrimmed(pageWithIg?.access_token);
      const providerUserId = yield* resolveMetaAppScopedUserId(publicHttp, accessToken);
      if (providerUserId === null) {
        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: platform,
          reason:
            "Failed to resolve Meta App-Scoped User ID (/me?fields=id), required for Meta Data Deletion compliance",
        });
      }
      return {
        displayName: nonEmptyTrimmed(ig.name) ?? username,
        ...(pageToken !== null ? { effectiveAccessToken: pageToken } : {}),
        externalAccountId: igId,
        handle: `@${username.replace(/^@/u, "")}`,
        providerUserId,
      };
    }

    if (platform === "facebook") {
      const page = Option.isSome(maybeDataList) ? maybeDataList.value[0] : undefined;
      const extId = nonEmptyTrimmed(page?.id);
      if (extId === null) {
        return yield* new OAuthProfileLookupError({
          code: "no_facebook_page",
          provider: platform,
          reason: "No managed Facebook Page was found for this authorization",
        });
      }
      const name = nonEmptyTrimmed(page?.name) ?? "Facebook Page";
      const pageToken = nonEmptyTrimmed(page?.access_token);
      const providerUserId = yield* resolveMetaAppScopedUserId(publicHttp, accessToken);
      if (providerUserId === null) {
        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: platform,
          reason:
            "Failed to resolve Meta App-Scoped User ID (/me?fields=id), required for Meta Data Deletion compliance",
        });
      }
      return {
        displayName: name,
        ...(pageToken !== null ? { effectiveAccessToken: pageToken } : {}),
        externalAccountId: extId,
        handle: `@${name.toLowerCase().replace(/[^a-z0-9]+/gu, "") || extId}`,
        providerUserId,
      };
    }

    const rawExtId =
      nonEmptyTrimmed(parsed.sub) ?? nonEmptyTrimmed(parsed.id) ?? nonEmptyTrimmed(dataObj?.id);
    if (rawExtId === null) {
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: platform,
        reason: `Profile lookup for "${platform}" did not include an account identifier`,
      });
    }

    const extId =
      platform === "linkedin" && !rawExtId.startsWith("urn:li:")
        ? `urn:li:person:${rawExtId}`
        : rawExtId;
    const rawHandle = nonEmptyTrimmed(parsed.username) ?? nonEmptyTrimmed(parsed.name) ?? rawExtId;
    let providerUserId: string | undefined;
    if (platform === "threads") {
      providerUserId = rawExtId;
    } else if (platform === "linkedin") {
      providerUserId = extId;
    }

    return {
      displayName: nonEmptyTrimmed(parsed.name) ?? rawHandle,
      externalAccountId: extId,
      handle: rawHandle.startsWith("@")
        ? rawHandle
        : `@${rawHandle.replace(/\s+/gu, "").toLowerCase()}`,
      ...(providerUserId !== undefined ? { providerUserId } : {}),
    };
  });

/**
 * Resolves the connected Meta Ads or Google Ads account from the upstream provider API.
 * Fails closed with `OAuthProfileLookupError` instead of fabricating synthetic account IDs.
 */
const resolveMetaAdAccountProfile = (
  publicHttp: PublicHttp["Service"],
  accessToken: string,
): Effect.Effect<ResolvedAdAccountProfile, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    const request = HttpClientRequest.get(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/adaccounts?fields=account_id,id,name,currency`,
    ).pipe(HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`));
    const response = yield* publicHttp.execute(request).pipe(Effect.orElseSucceed(() => null));
    if (response === null || response.status < 200 || response.status >= 300) {
      const detail = yield* describeUpstreamHttpFailure(response);
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: "meta",
        reason: `Meta ad account lookup failed (${detail})`,
      });
    }

    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* decodeJsonResponse(text, ProfileLookupSchema);
    if (parsed === null) {
      return yield* new OAuthProfileLookupError({
        code: "invalid_profile_response",
        provider: "meta",
        reason: "Meta ad account lookup returned an invalid JSON payload",
      });
    }

    const maybeDataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed.data);
    const account = Option.isSome(maybeDataList) ? maybeDataList.value[0] : undefined;
    const externalAccountId =
      nonEmptyTrimmed(account?.account_id) ?? nonEmptyTrimmed(account?.id?.replace(/^act_/u, ""));
    if (externalAccountId === null) {
      return yield* new OAuthProfileLookupError({
        code: "no_accessible_ad_account",
        provider: "meta",
        reason: "No accessible Meta Ad account was returned for this authorization",
      });
    }

    const currency = parseOptionalIso4217Currency(account?.currency);
    const providerUserId = yield* resolveMetaAppScopedUserId(publicHttp, accessToken);
    if (providerUserId === null) {
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: "meta",
        reason:
          "Failed to resolve Meta App-Scoped User ID (/me?fields=id), required for Meta Data Deletion compliance",
      });
    }

    return {
      ...(currency !== undefined ? { currency } : {}),
      displayName: nonEmptyTrimmed(account?.name) ?? `Meta Ad Account ${externalAccountId}`,
      externalAccountId,
      providerUserId,
    };
  });

const withOptionalGoogleDeveloperToken = (
  request: HttpClientRequest.HttpClientRequest,
  developerToken: Option.Option<Redacted.Redacted<string>>,
): HttpClientRequest.HttpClientRequest =>
  Option.isSome(developerToken)
    ? HttpClientRequest.setHeader(request, "developer-token", Redacted.value(developerToken.value))
    : request;

const lookupGoogleAdsCustomerDetails = (
  publicHttp: PublicHttp["Service"],
  {
    customerId,
    accessToken,
    developerToken,
  }: {
    readonly customerId: string;
    readonly accessToken: string;
    readonly developerToken: Option.Option<Redacted.Redacted<string>>;
  },
): Effect.Effect<{
  readonly currency?: Iso4217Currency;
  readonly descriptiveName: string | null;
}> =>
  Effect.gen(function* () {
    // Best-effort lookup of customer currency_code and descriptive_name via GAQL.
    // If unavailable, currency remains unset so ad writes fail closed until MetricsSyncWorker backfills it.
    const detailsReq = withOptionalGoogleDeveloperToken(
      HttpClientRequest.post(
        `https://googleads.googleapis.com/v26/customers/${encodeURIComponent(customerId)}/googleAds:search`,
      ).pipe(
        HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
        HttpClientRequest.setHeader("accept", "application/json"),
        HttpClientRequest.bodyText(
          '{"query":"SELECT customer.currency_code, customer.descriptive_name FROM customer LIMIT 1"}',
          "application/json",
        ),
      ),
      developerToken,
    );

    const detailsRes = yield* publicHttp.execute(detailsReq).pipe(Effect.orElseSucceed(() => null));
    if (detailsRes === null || detailsRes.status < 200 || detailsRes.status >= 300) {
      return { descriptiveName: null };
    }

    const detailsText = yield* detailsRes.text.pipe(Effect.orElseSucceed(() => ""));
    const detailsParsed = yield* decodeJsonResponse(detailsText, GoogleAdsCustomerSearchSchema);

    const customer = detailsParsed?.results?.[0]?.customer;
    const currency = parseOptionalIso4217Currency(customer?.currencyCode);
    const descriptiveName = nonEmptyTrimmed(customer?.descriptiveName);
    return {
      ...(currency !== undefined ? { currency } : {}),
      descriptiveName,
    };
  });

const resolveGoogleAdAccountProfile = (
  publicHttp: PublicHttp["Service"],
  accessToken: string,
  developerToken: Option.Option<Redacted.Redacted<string>>,
): Effect.Effect<ResolvedAdAccountProfile, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    // Google Ads accessible customer lookup (developer-token header is optional since Sep 2026)
    const request = withOptionalGoogleDeveloperToken(
      makeBearerJsonGetRequest(
        "https://googleads.googleapis.com/v26/customers:listAccessibleCustomers",
        accessToken,
      ),
      developerToken,
    );

    const response = yield* publicHttp.execute(request).pipe(Effect.orElseSucceed(() => null));
    if (response === null || response.status < 200 || response.status >= 300) {
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: "google",
        reason: `Google Ads accessible customer lookup failed (${response === null ? "network_error" : `HTTP ${String(response.status)}`})`,
      });
    }

    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* decodeJsonResponse(text, ProfileLookupSchema);
    if (parsed === null) {
      return yield* new OAuthProfileLookupError({
        code: "invalid_profile_response",
        provider: "google",
        reason: "Google Ads accessible customer lookup returned an invalid JSON payload",
      });
    }

    const firstResource = parsed.resourceNames?.[0];
    const customerId = nonEmptyTrimmed(firstResource?.replace(/^customers\//u, ""));
    if (customerId === null) {
      return yield* new OAuthProfileLookupError({
        code: "no_accessible_ad_account",
        provider: "google",
        reason: "No accessible Google Ads customer account was returned for this authorization",
      });
    }

    const details = yield* lookupGoogleAdsCustomerDetails(publicHttp, {
      customerId,
      accessToken,
      developerToken,
    });

    return {
      ...(details.currency !== undefined ? { currency: details.currency } : {}),
      displayName: details.descriptiveName ?? `Google Ads ${customerId}`,
      externalAccountId: customerId,
    };
  });

export const resolveAdAccountProfile = (
  publicHttp: PublicHttp["Service"],
  network: Exclude<AdNetwork, "tiktok">,
  accessToken: string,
  developerToken: Option.Option<Redacted.Redacted<string>>,
  xAdsCreds?: { readonly clientId: string; readonly clientSecret: string } | null,
): Effect.Effect<ResolvedAdAccountProfile, OAuthProfileLookupError> => {
  const handlers: Record<
    Exclude<AdNetwork, "tiktok">,
    () => Effect.Effect<ResolvedAdAccountProfile, OAuthProfileLookupError>
  > = {
    google: () => resolveGoogleAdAccountProfile(publicHttp, accessToken, developerToken),
    meta: () => resolveMetaAdAccountProfile(publicHttp, accessToken),
    x: () =>
      xAdsCreds !== undefined && xAdsCreds !== null
        ? resolveXAdAccountProfile({
            accessToken,
            consumerKey: xAdsCreds.clientId,
            consumerSecret: xAdsCreds.clientSecret,
            publicHttp,
          }).pipe(
            Effect.mapError(
              (error) =>
                new OAuthProfileLookupError({
                  code:
                    error.code === "no_accessible_ad_account"
                      ? "no_accessible_ad_account"
                      : "profile_lookup_failed",
                  provider: "x",
                  reason: error.reason,
                }),
            ),
          )
        : Effect.fail(
            new OAuthProfileLookupError({
              code: "no_accessible_ad_account",
              provider: "x",
              reason:
                "X Ads account discovery requires approved X Ads OAuth 1.0a partner credentials",
            }),
          ),
  };
  return handlers[network]();
};
