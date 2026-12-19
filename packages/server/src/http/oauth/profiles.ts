import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { PublicHttp } from "../../outbound/PublicHttp.ts";
import type { OAuthTokenResponseSchema } from "./descriptors.ts";
import { ProfileDataListSchema, ProfileLookupSchema, decodeJsonResponse } from "./descriptors.ts";

export class OAuthProfileLookupError extends Schema.TaggedError<
  OAuthProfileLookupError,
  { readonly brand: unique symbol }
>()("OAuthProfileLookupError", {
  code: Schema.Literals([
    "invalid_profile_response",
    "no_accessible_ad_account",
    "no_facebook_page",
    "no_instagram_business_account",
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
}

export interface ResolvedAdAccountProfile {
  readonly displayName: string;
  readonly externalAccountId: string;
}

const SOCIAL_PROFILE_LOOKUP_URLS: Readonly<Record<SocialPlatform, string | null>> = {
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

const nonEmptyTrimmed = (value: string | undefined): string | null => {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const tokenMetaAccountId = (tokenMeta: typeof OAuthTokenResponseSchema.Type): string | null =>
  nonEmptyTrimmed(tokenMeta.open_id) ??
  nonEmptyTrimmed(tokenMeta.data?.open_id) ??
  nonEmptyTrimmed(tokenMeta.sub) ??
  (tokenMeta.user_id !== undefined ? nonEmptyTrimmed(String(tokenMeta.user_id)) : null);

/**
 * Resolves the connected social account identity from the upstream provider API.
 * Fails closed with `OAuthProfileLookupError` instead of fabricating synthetic account IDs.
 */
export const resolveSocialProfile = (
  publicHttp: PublicHttp["Service"],
  platform: SocialPlatform,
  accessToken: string,
  tokenMeta: typeof OAuthTokenResponseSchema.Type,
): Effect.Effect<ResolvedSocialProfile, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    const lookupUrl = SOCIAL_PROFILE_LOOKUP_URLS[platform];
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

    const req = HttpClientRequest.get(lookupUrl).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
      HttpClientRequest.setHeader("accept", "application/json"),
    );

    const res = yield* publicHttp.execute(req).pipe(Effect.orElseSucceed(() => null));
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: platform,
        reason: `Profile lookup for "${platform}" failed (${res === null ? "network_error" : `HTTP ${String(res.status)}`})`,
      });
    }

    const rawText = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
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

    const dataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed.data);

    if (platform === "instagram") {
      const pageWithIg = Option.isSome(dataList)
        ? dataList.value.find(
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
      return {
        displayName: nonEmptyTrimmed(ig.name) ?? username,
        ...(pageToken !== null ? { effectiveAccessToken: pageToken } : {}),
        externalAccountId: igId,
        handle: `@${username.replace(/^@/u, "")}`,
      };
    }

    if (platform === "facebook") {
      const page = Option.isSome(dataList) ? dataList.value[0] : undefined;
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
      return {
        displayName: name,
        ...(pageToken !== null ? { effectiveAccessToken: pageToken } : {}),
        externalAccountId: extId,
        handle: `@${name.toLowerCase().replace(/[^a-z0-9]+/gu, "") || extId}`,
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
    return {
      displayName: nonEmptyTrimmed(parsed.name) ?? rawHandle,
      externalAccountId: extId,
      handle: rawHandle.startsWith("@")
        ? rawHandle
        : `@${rawHandle.replace(/\s+/gu, "").toLowerCase()}`,
    };
  });

/**
 * Resolves the connected Meta Ads or Google Ads account from the upstream provider API.
 * Fails closed with `OAuthProfileLookupError` instead of fabricating synthetic account IDs.
 */
export const resolveAdAccountProfile = (
  publicHttp: PublicHttp["Service"],
  network: AdNetwork,
  accessToken: string,
  developerToken: Option.Option<Redacted.Redacted<string>>,
): Effect.Effect<ResolvedAdAccountProfile, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    if (network === "meta") {
      const req = HttpClientRequest.get(
        "https://graph.facebook.com/v22.0/me/adaccounts?fields=account_id,id,name",
      ).pipe(HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`));
      const res = yield* publicHttp.execute(req).pipe(Effect.orElseSucceed(() => null));
      if (res === null || res.status < 200 || res.status >= 300) {
        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: network,
          reason: `Meta ad account lookup failed (${res === null ? "network_error" : `HTTP ${String(res.status)}`})`,
        });
      }

      const text = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
      const parsed = yield* decodeJsonResponse(text, ProfileLookupSchema);
      if (parsed === null) {
        return yield* new OAuthProfileLookupError({
          code: "invalid_profile_response",
          provider: network,
          reason: "Meta ad account lookup returned an invalid JSON payload",
        });
      }

      const dataList = Schema.decodeUnknownOption(ProfileDataListSchema)(parsed.data);
      const account = Option.isSome(dataList) ? dataList.value[0] : undefined;
      const externalAccountId =
        nonEmptyTrimmed(account?.account_id) ?? nonEmptyTrimmed(account?.id?.replace(/^act_/u, ""));
      if (externalAccountId === null) {
        return yield* new OAuthProfileLookupError({
          code: "no_accessible_ad_account",
          provider: network,
          reason: "No accessible Meta Ad account was returned for this authorization",
        });
      }

      return {
        displayName: nonEmptyTrimmed(account?.name) ?? `Meta Ad Account ${externalAccountId}`,
        externalAccountId,
      };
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
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* new OAuthProfileLookupError({
        code: "profile_lookup_failed",
        provider: network,
        reason: `Google Ads accessible customer lookup failed (${res === null ? "network_error" : `HTTP ${String(res.status)}`})`,
      });
    }

    const text = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* decodeJsonResponse(text, ProfileLookupSchema);
    if (parsed === null) {
      return yield* new OAuthProfileLookupError({
        code: "invalid_profile_response",
        provider: network,
        reason: "Google Ads accessible customer lookup returned an invalid JSON payload",
      });
    }

    const firstResource = parsed.resourceNames?.[0];
    const customerId = nonEmptyTrimmed(firstResource?.replace(/^customers\//u, ""));
    if (customerId === null) {
      return yield* new OAuthProfileLookupError({
        code: "no_accessible_ad_account",
        provider: network,
        reason: "No accessible Google Ads customer account was returned for this authorization",
      });
    }

    return {
      displayName: `Google Ads ${customerId}`,
      externalAccountId: customerId,
    };
  });
