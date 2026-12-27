import { listAccounts, listFundingInstruments } from "@distilled.cloud/x/ads/ads";
import * as XAdsCredentials from "@distilled.cloud/x/ads/Credentials";
import * as XAdsOAuth1a from "@distilled.cloud/x/ads/OAuth1a";
import * as XAdsRetry from "@distilled.cloud/x/ads/Retry";
import type { Iso4217Currency } from "@peal/shared/Ads";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { normalizeAdCurrency } from "../../adapters/ads/AdAdapter.ts";
import type { PublicHttp } from "../../outbound/PublicHttp.ts";

export const X_ADS_REQUEST_TOKEN_URL = "https://api.x.com/oauth/request_token";
export const X_ADS_AUTHORIZE_URL = "https://api.x.com/oauth/authorize";
export const X_ADS_ACCESS_TOKEN_URL = "https://api.x.com/oauth/access_token";

export class XAdsOAuth1Error extends Schema.TaggedError<
  XAdsOAuth1Error,
  { readonly brand: unique symbol }
>()("XAdsOAuth1Error", {
  code: Schema.Literals([
    "no_accessible_ad_account",
    "oauth1_sign_failed",
    "profile_lookup_failed",
    "request_token_failed",
    "token_exchange_failed",
  ]),
  reason: Schema.String,
}) {}

/**
 * Builds an RFC 5849 OAuth 1.0a HMAC-SHA1 `Authorization` header for X Ads 3-legged OAuth
 * (`request_token` with `oauth_callback`, or `access_token` with `oauth_token` + `oauth_verifier`).
 */
export const buildXAdsOAuth1FlowHeader = (input: {
  readonly consumerKey: string;
  readonly consumerSecret: string;
  readonly method: string;
  readonly oauthCallback?: string;
  readonly oauthToken?: string;
  readonly oauthTokenSecret?: string;
  readonly oauthVerifier?: string;
  readonly url: string;
}): Effect.Effect<string, XAdsOAuth1Error> =>
  Effect.gen(function* () {
    const timestamp = String(Math.floor((yield* Clock.currentTimeMillis) / 1000));
    const nonce = XAdsOAuth1a.generateNonce();
    const parsedUrl = new URL(input.url);

    const oauthParams: Array<readonly [string, string]> = [
      ...(input.oauthCallback !== undefined
        ? ([["oauth_callback", input.oauthCallback]] as const)
        : []),
      ["oauth_consumer_key", input.consumerKey],
      ["oauth_nonce", nonce],
      ["oauth_signature_method", "HMAC-SHA1"],
      ["oauth_timestamp", timestamp],
      ...(input.oauthToken !== undefined ? ([["oauth_token", input.oauthToken]] as const) : []),
      ...(input.oauthVerifier !== undefined
        ? ([["oauth_verifier", input.oauthVerifier]] as const)
        : []),
      ["oauth_version", "1.0"],
    ];

    const queryParams: Array<readonly [string, string]> = [];
    for (const [name, value] of parsedUrl.searchParams.entries()) {
      queryParams.push([name, value]);
    }

    const baseUrl = XAdsOAuth1a.normalizeBaseUrl(parsedUrl);
    const normalized = XAdsOAuth1a.normalizeParameters([...queryParams, ...oauthParams]);
    const baseString = XAdsOAuth1a.buildSignatureBaseString(input.method, baseUrl, normalized);
    const signingKey = XAdsOAuth1a.buildSigningKey(
      input.consumerSecret,
      input.oauthTokenSecret ?? "",
    );
    const signature = yield* XAdsOAuth1a.hmacSha1Base64(signingKey, baseString).pipe(
      Effect.mapError(
        (error) =>
          new XAdsOAuth1Error({
            code: "oauth1_sign_failed",
            reason: `Failed to sign X Ads OAuth 1.0a request: ${String(error)}`,
          }),
      ),
    );

    const headerParams: Array<readonly [string, string]> = [
      ...oauthParams,
      ["oauth_signature", signature],
    ];

    return `OAuth ${headerParams
      .map(
        ([name, value]) =>
          `${XAdsOAuth1a.percentEncode(name)}="${XAdsOAuth1a.percentEncode(value)}"`,
      )
      .join(", ")}`;
  });

/**
 * Step 1 of X Ads 3-legged OAuth 1.0a: obtains a temporary `oauth_token` & `oauth_token_secret`.
 */
export const requestXAdsOAuth1Token = (input: {
  readonly callbackUrl: string;
  readonly consumerKey: string;
  readonly consumerSecret: string;
  readonly publicHttp: PublicHttp["Service"];
}): Effect.Effect<
  { readonly oauthToken: string; readonly oauthTokenSecret: string },
  XAdsOAuth1Error
> =>
  Effect.gen(function* () {
    const authHeader = yield* buildXAdsOAuth1FlowHeader({
      consumerKey: input.consumerKey,
      consumerSecret: input.consumerSecret,
      method: "POST",
      oauthCallback: input.callbackUrl,
      url: X_ADS_REQUEST_TOKEN_URL,
    });

    const request = HttpClientRequest.post(X_ADS_REQUEST_TOKEN_URL).pipe(
      HttpClientRequest.setHeader("authorization", authHeader),
      HttpClientRequest.setHeader("accept", "*/*"),
    );

    const response = yield* input.publicHttp.execute(request).pipe(
      Effect.mapError(
        (error) =>
          new XAdsOAuth1Error({
            code: "request_token_failed",
            reason: `X Ads OAuth 1.0a request_token network error: ${String(error)}`,
          }),
      ),
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new XAdsOAuth1Error({
        code: "request_token_failed",
        reason: `X Ads OAuth 1.0a request_token returned HTTP ${String(response.status)}`,
      });
    }

    const bodyText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = new URLSearchParams(bodyText);
    const oauthToken = parsed.get("oauth_token")?.trim() ?? "";
    const oauthTokenSecret = parsed.get("oauth_token_secret")?.trim() ?? "";
    const callbackConfirmed = parsed.get("oauth_callback_confirmed");

    if (oauthToken.length === 0 || oauthTokenSecret.length === 0 || callbackConfirmed === "false") {
      return yield* new XAdsOAuth1Error({
        code: "request_token_failed",
        reason: "X Ads OAuth 1.0a request_token response missing oauth_token or secret",
      });
    }

    return { oauthToken, oauthTokenSecret };
  });

/**
 * Step 3 of X Ads 3-legged OAuth 1.0a: exchanges `oauth_token` + `oauth_verifier` for long-lived
 * `oauth_token:oauth_token_secret` credentials formatted for `XAdsAdapter`.
 */
export const exchangeXAdsOAuth1Token = (input: {
  readonly consumerKey: string;
  readonly consumerSecret: string;
  readonly oauthToken: string;
  readonly oauthTokenSecret: string;
  readonly oauthVerifier: string;
  readonly publicHttp: PublicHttp["Service"];
}): Effect.Effect<{ readonly accessToken: string }, XAdsOAuth1Error> =>
  Effect.gen(function* () {
    const authHeader = yield* buildXAdsOAuth1FlowHeader({
      consumerKey: input.consumerKey,
      consumerSecret: input.consumerSecret,
      method: "POST",
      oauthToken: input.oauthToken,
      oauthTokenSecret: input.oauthTokenSecret,
      oauthVerifier: input.oauthVerifier,
      url: X_ADS_ACCESS_TOKEN_URL,
    });

    const request = HttpClientRequest.post(X_ADS_ACCESS_TOKEN_URL).pipe(
      HttpClientRequest.setHeader("authorization", authHeader),
      HttpClientRequest.setHeader("accept", "*/*"),
    );

    const response = yield* input.publicHttp.execute(request).pipe(
      Effect.mapError(
        (error) =>
          new XAdsOAuth1Error({
            code: "token_exchange_failed",
            reason: `X Ads OAuth 1.0a access_token network error: ${String(error)}`,
          }),
      ),
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new XAdsOAuth1Error({
        code: "token_exchange_failed",
        reason: `X Ads OAuth 1.0a access_token returned HTTP ${String(response.status)}`,
      });
    }

    const bodyText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = new URLSearchParams(bodyText);
    const finalToken = parsed.get("oauth_token")?.trim() ?? "";
    const finalSecret = parsed.get("oauth_token_secret")?.trim() ?? "";

    if (finalToken.length === 0 || finalSecret.length === 0) {
      return yield* new XAdsOAuth1Error({
        code: "token_exchange_failed",
        reason: "X Ads OAuth 1.0a access_token response missing final token or secret",
      });
    }

    return { accessToken: `${finalToken}:${finalSecret}` };
  });

/**
 * Discovers the user's primary accessible X Ads account (`GET /12/accounts`) and native currency
 * (`GET /12/accounts/:account_id/funding_instruments`) via `@distilled.cloud/x/ads`.
 */
export const resolveXAdAccountProfile = (input: {
  readonly accessToken: string;
  readonly consumerKey: string;
  readonly consumerSecret: string;
  readonly publicHttp: PublicHttp["Service"];
}): Effect.Effect<
  {
    readonly currency?: Iso4217Currency;
    readonly displayName: string;
    readonly externalAccountId: string;
  },
  XAdsOAuth1Error
> =>
  Effect.gen(function* () {
    const separatorIdx = input.accessToken.indexOf(":");
    const oauthToken = separatorIdx >= 0 ? input.accessToken.slice(0, separatorIdx) : "";
    const oauthTokenSecret = separatorIdx >= 0 ? input.accessToken.slice(separatorIdx + 1) : "";

    if (
      input.consumerKey.length === 0 ||
      input.consumerSecret.length === 0 ||
      oauthToken.length === 0 ||
      oauthTokenSecret.length === 0
    ) {
      return yield* new XAdsOAuth1Error({
        code: "no_accessible_ad_account",
        reason: "X Ads account discovery requires valid OAuth 1.0a consumer and token credentials",
      });
    }

    const credsLayer = XAdsCredentials.fromOAuth1({
      accessToken: Redacted.make(oauthToken),
      accessTokenSecret: Redacted.make(oauthTokenSecret),
      consumerKey: Redacted.make(input.consumerKey),
      consumerSecret: Redacted.make(input.consumerSecret),
    });

    const pages = yield* listAccounts.pages({ count: 50 }).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(credsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.mapError(
        (error) =>
          new XAdsOAuth1Error({
            code: "profile_lookup_failed",
            reason: `X Ads account lookup failed: ${String(error)}`,
          }),
      ),
    );

    const accounts = pages
      .flatMap((page) => page.data ?? [])
      .filter(
        (account): account is typeof account & { readonly id: string } =>
          account.id !== undefined && account.id.length > 0 && account.deleted !== true,
      );

    const primary = accounts[0];
    if (primary === undefined) {
      return yield* new XAdsOAuth1Error({
        code: "no_accessible_ad_account",
        reason: "No active X Ads account found for this authorized X user",
      });
    }

    const currency = yield* listFundingInstruments({ account_id: primary.id }).pipe(
      XAdsRetry.none,
      Effect.provide(credsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.map((response) => {
        for (const fi of response.data ?? []) {
          const normalized = normalizeAdCurrency(fi.currency);
          if (normalized !== undefined) {
            return normalized;
          }
        }

        return undefined;
      }),
      Effect.orElseSucceed(() => undefined),
    );

    const displayName =
      primary.name !== undefined && primary.name.trim().length > 0
        ? primary.name.trim()
        : `X Ads ${primary.id}`;

    return {
      ...(currency !== undefined ? { currency } : {}),
      displayName,
      externalAccountId: primary.id,
    };
  });
