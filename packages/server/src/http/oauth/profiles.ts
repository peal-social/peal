import type { AdNetwork, Iso4217Currency } from "@peal/shared/Ads";
import { Iso4217Currency as Iso4217CurrencySchema } from "@peal/shared/Ads";
import type { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Match from "effect/Match";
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
  META_PAGE_LIST_LIMIT,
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

const SOCIAL_PROFILE_LOOKUP_URLS: Readonly<
  Record<Exclude<SocialPlatform, "bluesky" | "tiktok">, string>
> = {
  facebook: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?limit=${META_PAGE_LIST_LIMIT}&fields=id,name,access_token`,
  instagram: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?limit=${META_PAGE_LIST_LIMIT}&fields=id,name,access_token,instagram_business_account{id,username,name}`,
  linkedin: "https://api.linkedin.com/v2/userinfo",
  threads: "https://graph.threads.net/v1.0/me?fields=id,username,name",
  x: "https://api.x.com/2/users/me",
  youtube: "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
};

const LINKEDIN_ORG_ACLS_URL =
  "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100";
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

/** Names an organization. Without an answer it is still a Page to connect, shown by its number. */
const describeLinkedInOrganization = (
  publicHttp: PublicHttp["Service"],
  {
    accessToken,
    linkedinApiVersion,
    orgId,
    roleAssignee,
  }: {
    readonly accessToken: string;
    readonly linkedinApiVersion: string;
    readonly orgId: string;
    readonly roleAssignee: string | null;
  },
): Effect.Effect<ResolvedSocialProfile> =>
  Effect.gen(function* () {
    const request = HttpClientRequest.get(
      `https://api.linkedin.com/rest/organizations/${encodeURIComponent(orgId)}`,
    ).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.setHeader("LinkedIn-Version", linkedinApiVersion),
      HttpClientRequest.setHeader("x-restli-protocol-version", "2.0.0"),
    );
    const response = yield* publicHttp.execute(request).pipe(Effect.orElseSucceed(() => null));
    const body =
      response !== null && response.status >= 200 && response.status < 300
        ? yield* response.text.pipe(Effect.orElseSucceed(() => ""))
        : "";
    const info =
      body.length > 0 ? yield* decodeJsonResponse(body, LinkedInOrganizationResponseSchema) : null;

    const localizedName = nonEmptyTrimmed(info?.localizedName);
    const vanityName = nonEmptyTrimmed(info?.vanityName);
    const rawHandle =
      vanityName ??
      (localizedName !== null
        ? localizedName.toLowerCase().replace(/[^a-z0-9]+/gu, "") || orgId
        : orgId);

    return {
      displayName: localizedName ?? vanityName ?? `LinkedIn Page ${orgId}`,
      externalAccountId: `${LINKEDIN_ORG_URN_PREFIX}${orgId}`,
      handle: `@${rawHandle.replace(/^@/u, "")}`,
      ...(roleAssignee !== null ? { providerUserId: roleAssignee } : {}),
    };
  });

const resolveLinkedInOrganizationProfiles = (
  publicHttp: PublicHttp["Service"],
  accessToken: string,
  linkedinApiVersion = LINKEDIN_API_VERSION,
): Effect.Effect<Array.NonEmptyReadonlyArray<ResolvedSocialProfile>, OAuthProfileLookupError> =>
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
    // Someone with two roles on a Page gets it twice.
    const roleAssigneeByOrgId = new Map<string, string | null>();
    for (const entry of approvedElements) {
      const organization =
        nonEmptyTrimmed(entry.organization) ?? nonEmptyTrimmed(entry.organizationTarget);
      const orgId = organization === null ? null : extractLinkedInOrgId(organization);
      if (orgId !== null && !roleAssigneeByOrgId.has(orgId)) {
        roleAssigneeByOrgId.set(orgId, nonEmptyTrimmed(entry.roleAssignee));
      }
    }

    const organizations = [...roleAssigneeByOrgId];
    if (!Array.isReadonlyArrayNonEmpty(organizations)) {
      return yield* new OAuthProfileLookupError({
        code: "no_linkedin_organization",
        provider: "linkedin",
        reason:
          "No administered LinkedIn Company Page was returned for this authorization. Ensure the authorizing member is a Page administrator and the Community Management API scopes are granted.",
      });
    }

    return yield* Effect.forEach(
      organizations,
      ([orgId, roleAssignee]) =>
        describeLinkedInOrganization(publicHttp, {
          accessToken,
          linkedinApiVersion,
          orgId,
          roleAssignee,
        }),
      { concurrency: 5 },
    );
  });

type MetaListItem = (typeof ProfileDataListSchema.Type)[number];

const facebookPageProfile = (page: MetaListItem): Option.Option<ResolvedSocialProfile> => {
  const pageId = nonEmptyTrimmed(page.id);
  if (pageId === null) {
    return Option.none();
  }

  const name = nonEmptyTrimmed(page.name) ?? "Facebook Page";
  const pageToken = nonEmptyTrimmed(page.access_token);

  return Option.some({
    displayName: name,
    ...(pageToken !== null ? { effectiveAccessToken: pageToken } : {}),
    externalAccountId: pageId,
    handle: `@${name.toLowerCase().replace(/[^a-z0-9]+/gu, "") || pageId}`,
  });
};

const instagramAccountProfile = (page: MetaListItem): Option.Option<ResolvedSocialProfile> => {
  const account = page.instagram_business_account;
  const accountId = nonEmptyTrimmed(account?.id);
  if (accountId === null) {
    return Option.none();
  }

  const username =
    nonEmptyTrimmed(account?.username) ?? nonEmptyTrimmed(account?.name) ?? accountId;
  const pageToken = nonEmptyTrimmed(page.access_token);

  return Option.some({
    displayName: nonEmptyTrimmed(account?.name) ?? username,
    ...(pageToken !== null ? { effectiveAccessToken: pageToken } : {}),
    externalAccountId: accountId,
    handle: `@${username.replace(/^@/u, "")}`,
  });
};

type ProfileLookup = typeof ProfileLookupSchema.Type;
type ProfileResult = Effect.Effect<ResolvedSocialProfile, OAuthProfileLookupError>;

const failProfileLookup = (provider: SocialPlatform, reason: string) =>
  Effect.fail(new OAuthProfileLookupError({ code: "profile_lookup_failed", provider, reason }));

/** The one object under `data`, where X and TikTok put the account. */
const profileDataOf = ({ data }: ProfileLookup) =>
  data !== undefined && !("length" in data) ? data : undefined;

const youtubeProfile = (lookup: ProfileLookup): ProfileResult => {
  const channel = lookup.items?.[0];
  const channelId = nonEmptyTrimmed(channel?.id);
  if (channelId === null) {
    return failProfileLookup(
      "youtube",
      "No YouTube channel was returned for the authorized Google account",
    );
  }

  const customUrl = nonEmptyTrimmed(channel?.snippet?.customUrl) ?? channelId;

  return Effect.succeed({
    displayName: nonEmptyTrimmed(channel?.snippet?.title) ?? "YouTube Channel",
    externalAccountId: channelId,
    handle: customUrl.startsWith("@") ? customUrl : `@${customUrl}`,
  });
};

const xProfile = (lookup: ProfileLookup): ProfileResult => {
  const user = profileDataOf(lookup);
  const userId = nonEmptyTrimmed(user?.id);
  if (userId === null) {
    return failProfileLookup("x", "X /2/users/me response did not include a user id");
  }

  const username = nonEmptyTrimmed(user?.username) ?? userId;

  return Effect.succeed({
    displayName: nonEmptyTrimmed(user?.name) ?? username,
    externalAccountId: userId,
    handle: `@${username.replace(/^@/u, "")}`,
  });
};

const tiktokProfile = (lookup: ProfileLookup): ProfileResult => {
  const user = profileDataOf(lookup)?.user;
  const openId = nonEmptyTrimmed(user?.open_id);
  if (openId === null) {
    return failProfileLookup("tiktok", "TikTok user info response did not include an open_id");
  }

  const username = nonEmptyTrimmed(user?.username) ?? openId;

  return Effect.succeed({
    displayName: nonEmptyTrimmed(user?.display_name) ?? username,
    externalAccountId: openId,
    handle: `@${username.replace(/^@/u, "")}`,
  });
};

/** A LinkedIn member or a Threads account, who is also the person Meta or LinkedIn names later. */
const personProfile = (platform: "linkedin" | "threads", lookup: ProfileLookup): ProfileResult => {
  const personId = nonEmptyTrimmed(lookup.sub) ?? nonEmptyTrimmed(lookup.id);
  if (personId === null) {
    return failProfileLookup(
      platform,
      `Profile lookup for "${platform}" did not include an account identifier`,
    );
  }

  const externalAccountId =
    platform === "linkedin" && !personId.startsWith("urn:li:")
      ? `urn:li:person:${personId}`
      : personId;
  const handle = nonEmptyTrimmed(lookup.username) ?? nonEmptyTrimmed(lookup.name) ?? personId;

  return Effect.succeed({
    displayName: nonEmptyTrimmed(lookup.name) ?? handle,
    externalAccountId,
    handle: handle.startsWith("@") ? handle : `@${handle.replace(/\s+/gu, "").toLowerCase()}`,
    providerUserId: externalAccountId,
  });
};

const noMetaAccount = {
  facebook: {
    code: "no_facebook_page",
    reason: "No managed Facebook Page was found for this authorization",
  },
  instagram: {
    code: "no_instagram_business_account",
    reason:
      "No Instagram Business account linked to a managed Facebook Page was found for this authorization",
  },
} as const;

const resolveMetaProfiles = (
  publicHttp: PublicHttp["Service"],
  {
    accessToken,
    lookup,
    platform,
  }: {
    readonly accessToken: string;
    readonly lookup: ProfileLookup;
    readonly platform: "facebook" | "instagram";
  },
): Effect.Effect<Array.NonEmptyReadonlyArray<ResolvedSocialProfile>, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    const pages = Option.getOrElse(
      Schema.decodeUnknownOption(ProfileDataListSchema)(lookup.data),
      () => [],
    );
    const profiles = Array.getSomes(
      Array.map(pages, platform === "facebook" ? facebookPageProfile : instagramAccountProfile),
    );
    if (!Array.isReadonlyArrayNonEmpty(profiles)) {
      return yield* new OAuthProfileLookupError({ ...noMetaAccount[platform], provider: platform });
    }

    const providerUserId = yield* resolveMetaAppScopedUserId(publicHttp, accessToken);
    if (providerUserId === null) {
      return yield* failProfileLookup(
        platform,
        "Failed to resolve Meta App-Scoped User ID (/me?fields=id), required for Meta Data Deletion compliance",
      );
    }

    return Array.map(profiles, (profile) => ({ ...profile, providerUserId }));
  });

/** TikTok refuses a request for the username when the person didn't share their profile. */
const tiktokLookupUrl = (grantedScopes: string | undefined): string => {
  const sharesProfile =
    !grantedScopes || grantedScopes.split(/[\s,]+/u).includes("user.info.profile");

  return `https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name${sharesProfile ? ",username" : ""}`;
};

const lookUpProfile = (
  publicHttp: PublicHttp["Service"],
  {
    accessToken,
    platform,
    url,
  }: { readonly accessToken: string; readonly platform: SocialPlatform; readonly url: string },
): Effect.Effect<ProfileLookup, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    const response = yield* publicHttp
      .execute(makeBearerJsonGetRequest(url, accessToken))
      .pipe(Effect.orElseSucceed(() => null));
    if (response === null || response.status < 200 || response.status >= 300) {
      const detail = yield* describeUpstreamHttpFailure(response);

      return yield* failProfileLookup(
        platform,
        `Profile lookup for "${platform}" failed (${detail})`,
      );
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

    return parsed;
  });

/**
 * Resolves the accounts a sign-in can connect from the upstream provider API: every Page of a
 * Facebook, Instagram or LinkedIn Page sign-in, and the one account of any other.
 * Fails closed with `OAuthProfileLookupError` instead of fabricating synthetic account IDs.
 */
export const resolveSocialProfiles = (
  publicHttp: PublicHttp["Service"],
  platform: SocialPlatform,
  accessToken: string,
  tokenMeta: typeof OAuthTokenResponseSchema.Type,
  loginKind?: SocialLoginKind | null,
  options?: {
    readonly grantedScopes?: string | undefined;
    readonly linkedinApiVersion?: string | undefined;
  },
): Effect.Effect<Array.NonEmptyReadonlyArray<ResolvedSocialProfile>, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    if (platform === "linkedin" && loginKind === "linkedinPage") {
      return yield* resolveLinkedInOrganizationProfiles(
        publicHttp,
        accessToken,
        options?.linkedinApiVersion,
      );
    }

    // Bluesky OAuth has no fixed profile endpoint here; require an ID from the token response.
    if (platform === "bluesky") {
      const tokenId = tokenMetaAccountId(tokenMeta);

      return tokenId === null
        ? yield* failProfileLookup(
            platform,
            `OAuth token response for "${platform}" did not include an account identifier`,
          )
        : [
            {
              displayName: `${platform} account`,
              externalAccountId: tokenId,
              handle: `@${tokenId}`,
            },
          ];
    }

    const lookup = yield* lookUpProfile(publicHttp, {
      accessToken,
      platform,
      url:
        platform === "tiktok"
          ? tiktokLookupUrl(options?.grantedScopes)
          : SOCIAL_PROFILE_LOOKUP_URLS[platform],
    });
    if (platform === "facebook" || platform === "instagram") {
      return yield* resolveMetaProfiles(publicHttp, { accessToken, lookup, platform });
    }

    const profile = yield* Match.value(platform).pipe(
      Match.when("tiktok", () => tiktokProfile(lookup)),
      Match.when("x", () => xProfile(lookup)),
      Match.when("youtube", () => youtubeProfile(lookup)),
      Match.whenOr("linkedin", "threads", (person) => personProfile(person, lookup)),
      Match.exhaustive,
    );

    return [profile];
  });

const metaAdAccountProfile = (account: MetaListItem): Option.Option<ResolvedAdAccountProfile> => {
  const accountId =
    nonEmptyTrimmed(account.account_id) ?? nonEmptyTrimmed(account.id?.replace(/^act_/u, ""));
  if (accountId === null) {
    return Option.none();
  }

  const currency = parseOptionalIso4217Currency(account.currency);

  return Option.some({
    ...(currency !== undefined ? { currency } : {}),
    displayName: nonEmptyTrimmed(account.name) ?? `Meta Ad Account ${accountId}`,
    externalAccountId: accountId,
  });
};

/**
 * Resolves the Meta Ads accounts a sign-in can connect from the upstream provider API.
 * Fails closed with `OAuthProfileLookupError` instead of fabricating synthetic account IDs.
 */
const resolveMetaAdAccountProfiles = (
  publicHttp: PublicHttp["Service"],
  accessToken: string,
): Effect.Effect<Array.NonEmptyReadonlyArray<ResolvedAdAccountProfile>, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    const request = HttpClientRequest.get(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/adaccounts?limit=${META_PAGE_LIST_LIMIT}&fields=account_id,id,name,currency`,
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
    const accounts = Array.getSomes(
      Array.map(
        Option.getOrElse(maybeDataList, () => []),
        metaAdAccountProfile,
      ),
    );
    if (!Array.isReadonlyArrayNonEmpty(accounts)) {
      return yield* new OAuthProfileLookupError({
        code: "no_accessible_ad_account",
        provider: "meta",
        reason: "No accessible Meta Ad account was returned for this authorization",
      });
    }

    const providerUserId = yield* resolveMetaAppScopedUserId(publicHttp, accessToken);
    if (providerUserId === null) {
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: "meta",
        reason:
          "Failed to resolve Meta App-Scoped User ID (/me?fields=id), required for Meta Data Deletion compliance",
      });
    }

    return Array.map(accounts, (account) => ({ ...account, providerUserId }));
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

const resolveGoogleAdAccountProfiles = (
  publicHttp: PublicHttp["Service"],
  accessToken: string,
  developerToken: Option.Option<Redacted.Redacted<string>>,
): Effect.Effect<Array.NonEmptyReadonlyArray<ResolvedAdAccountProfile>, OAuthProfileLookupError> =>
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

    const customerIds = Array.getSomes(
      Array.map(parsed.resourceNames ?? [], (resourceName) =>
        Option.fromNullishOr(nonEmptyTrimmed(resourceName.replace(/^customers\//u, ""))),
      ),
    );
    if (!Array.isReadonlyArrayNonEmpty(customerIds)) {
      return yield* new OAuthProfileLookupError({
        code: "no_accessible_ad_account",
        provider: "google",
        reason: "No accessible Google Ads customer account was returned for this authorization",
      });
    }

    return yield* Effect.forEach(
      customerIds,
      (customerId) =>
        lookupGoogleAdsCustomerDetails(publicHttp, {
          customerId,
          accessToken,
          developerToken,
        }).pipe(
          Effect.map(({ currency, descriptiveName }) => ({
            ...(currency !== undefined ? { currency } : {}),
            displayName: descriptiveName ?? `Google Ads ${customerId}`,
            externalAccountId: customerId,
          })),
        ),
      { concurrency: 5 },
    );
  });

export const resolveAdAccountProfiles = (
  publicHttp: PublicHttp["Service"],
  network: Exclude<AdNetwork, "tiktok">,
  accessToken: string,
  developerToken: Option.Option<Redacted.Redacted<string>>,
  xAdsCreds?: { readonly clientId: string; readonly clientSecret: string } | null,
): Effect.Effect<
  Array.NonEmptyReadonlyArray<ResolvedAdAccountProfile>,
  OAuthProfileLookupError
> => {
  const handlers: Record<
    Exclude<AdNetwork, "tiktok">,
    () => Effect.Effect<
      Array.NonEmptyReadonlyArray<ResolvedAdAccountProfile>,
      OAuthProfileLookupError
    >
  > = {
    google: () => resolveGoogleAdAccountProfiles(publicHttp, accessToken, developerToken),
    meta: () => resolveMetaAdAccountProfiles(publicHttp, accessToken),
    x: () =>
      xAdsCreds !== undefined && xAdsCreds !== null
        ? resolveXAdAccountProfile({
            accessToken,
            consumerKey: xAdsCreds.clientId,
            consumerSecret: xAdsCreds.clientSecret,
            publicHttp,
          }).pipe(
            Effect.mapBoth({
              onFailure: (error) =>
                new OAuthProfileLookupError({
                  code:
                    error.code === "no_accessible_ad_account"
                      ? "no_accessible_ad_account"
                      : "profile_lookup_failed",
                  provider: "x",
                  reason: error.reason,
                }),
              onSuccess: Array.of,
            }),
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
