import { microsToMinorUnits, minorUnitsToMicros } from "@peal/shared/Ads";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { randomTokenHex } from "../../http/HttpHelpers.ts";
import type { AdNetworkAdapter } from "./AdAdapter.ts";
import { AdAdapterError, parseProposedDailyBudgetCents } from "./AdAdapter.ts";

export const X_ADS_BASE = "https://ads-api.x.com/12";
export const X_ADS_OAUTH1A_SUNSET_ISO = "2027-03-31";

const XCampaignDataSchema = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      daily_budget_amount_local_micro: Schema.optionalKey(Schema.Int),
      entity_status: Schema.optionalKey(Schema.String),
      id: Schema.String,
      name: Schema.optionalKey(Schema.String),
    }),
  ),
});

const XCampaignListSchema = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        daily_budget_amount_local_micro: Schema.optionalKey(Schema.Int),
        entity_status: Schema.optionalKey(Schema.String),
        id: Schema.String,
        name: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});

const percentEncode = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/gu,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * Signs an X Ads API v12 OAuth 1.0a request using WebCrypto HMAC-SHA1 (zero `node:crypto`).
 */
export const buildOAuth1aAuthorizationHeader = (input: {
  readonly consumerKey: string;
  readonly consumerSecret: string;
  readonly method: string;
  readonly token: string;
  readonly tokenSecret: string;
  readonly url: string;
}): Effect.Effect<string, AdAdapterError> =>
  Effect.gen(function* () {
    const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const nonce = randomTokenHex(12);
    const parsedUrl = new URL(input.url);
    const baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;

    const oauthParams = {
      oauth_consumer_key: input.consumerKey,
      oauth_nonce: nonce,
      oauth_signature_method: "HMAC-SHA1",
      oauth_timestamp: String(nowSec),
      oauth_token: input.token,
      oauth_version: "1.0",
    };

    const allParams: [string, string][] = [];
    for (const [k, v] of Object.entries(oauthParams)) {
      allParams.push([percentEncode(k), percentEncode(v)]);
    }
    parsedUrl.searchParams.forEach((v, k) => {
      allParams.push([percentEncode(k), percentEncode(v)]);
    });
    allParams.sort(([ka, va], [kb, vb]) =>
      ka === kb ? va.localeCompare(vb) : ka.localeCompare(kb),
    );

    const paramString = allParams.map(([k, v]) => `${k}=${v}`).join("&");
    const signatureBase = `${input.method.toUpperCase()}&${percentEncode(baseUrl)}&${percentEncode(paramString)}`;
    const signingKey = `${percentEncode(input.consumerSecret)}&${percentEncode(input.tokenSecret)}`;

    const signature = yield* Effect.tryPromise({
      catch: (err) => new AdAdapterError({ network: "x", reason: String(err) }),
      try: async () => {
        const encoder = new TextEncoder();
        const key = await globalThis.crypto.subtle.importKey(
          "raw",
          encoder.encode(signingKey),
          { hash: "SHA-1", name: "HMAC" },
          false,
          ["sign"],
        );
        const sigBuf = await globalThis.crypto.subtle.sign(
          "HMAC",
          key,
          encoder.encode(signatureBase),
        );
        const bytes = new Uint8Array(sigBuf);
        let binary = "";
        for (const byte of bytes) {
          binary += String.fromCodePoint(byte);
        }

        return globalThis.btoa(binary);
      },
    });

    const headerParts = [
      ...Object.entries(oauthParams).map(([k, v]) => `${k}="${percentEncode(v)}"`),
      `oauth_signature="${percentEncode(signature)}"`,
    ];

    return `OAuth ${headerParts.join(", ")}`;
  });

const featureDisabledError = () =>
  new AdAdapterError({
    network: "x",
    reason: `FEATURE_DISABLED: X Ads API v12 is disabled by default (OAuth 1.0a sunsets ${X_ADS_OAUTH1A_SUNSET_ISO}). Set X_ADS_ENABLED=true with approved X Ads partner credentials to enable.`,
  });

/**
 * Conditional X Ads API `v12` adapter:
 * - Strictly fail-closed (`FEATURE_DISABLED`) unless `X_ADS_ENABLED=true`
 * - Uses `https://ads-api.x.com/12` with WebCrypto OAuth 1.0a HMAC-SHA1 signing
 * - Micros budget conversion via `minorUnitsToMicros` / `microsToMinorUnits`
 * - Paused-by-default (`entity_status: "PAUSED"`)
 */
export const makeXAdsAdapter = (
  httpClient: HttpClient.HttpClient,
  options?: {
    readonly consumerKey?: string;
    readonly consumerSecret?: string;
    readonly enabled?: boolean;
  },
): AdNetworkAdapter => {
  const enabled = options?.enabled === true;

  const ensureEnabled = (): Effect.Effect<
    { readonly consumerKey: string; readonly consumerSecret: string },
    AdAdapterError
  > => {
    if (!enabled) {
      return Effect.fail(featureDisabledError());
    }
    const consumerKey = options?.consumerKey?.trim() ?? "";
    const consumerSecret = options?.consumerSecret?.trim() ?? "";
    if (consumerKey.length === 0 || consumerSecret.length === 0) {
      return Effect.fail(
        new AdAdapterError({
          network: "x",
          reason:
            "X_ADS_CONSUMER_KEY and X_ADS_CONSUMER_SECRET are required when X_ADS_ENABLED=true.",
        }),
      );
    }

    return Effect.succeed({ consumerKey, consumerSecret });
  };

  const executeSigned = <A>(
    method: "GET" | "POST" | "PUT",
    url: string,
    accessToken: Redacted.Redacted<string>,
    schema: Schema.Decoder<A, never>,
  ): Effect.Effect<A, AdAdapterError> =>
    Effect.gen(function* () {
      const { consumerKey, consumerSecret } = yield* ensureEnabled();
      const rawToken = Redacted.value(accessToken);
      const [token, tokenSecret = ""] = rawToken.split(":");
      const authHeader = yield* buildOAuth1aAuthorizationHeader({
        consumerKey,
        consumerSecret,
        method,
        token: token ?? rawToken,
        tokenSecret,
        url,
      });

      let req: HttpClientRequest.HttpClientRequest;
      if (method === "POST") {
        req = HttpClientRequest.post(url);
      } else if (method === "PUT") {
        req = HttpClientRequest.put(url);
      } else {
        req = HttpClientRequest.get(url);
      }
      req = HttpClientRequest.setHeader(req, "authorization", authHeader);

      const res = yield* httpClient
        .execute(req)
        .pipe(Effect.mapError((err) => new AdAdapterError({ network: "x", reason: String(err) })));

      if (res.status >= 400) {
        const body = yield* res.text.pipe(Effect.orElseSucceed(() => ""));

        return yield* new AdAdapterError({
          network: "x",
          reason: `X Ads HTTP ${String(res.status)}: ${body.slice(0, 300)}`,
        });
      }

      return yield* res.json.pipe(
        Effect.flatMap((json) => Schema.decodeEffect(schema)(json)),
        Effect.mapError((err) => new AdAdapterError({ network: "x", reason: String(err) })),
      );
    });

  return {
    applyAndVerify: Effect.fn(function* (input) {
      yield* ensureEnabled();
      const accountId = encodeURIComponent(input.credentials.externalAccountId);
      const currency = input.credentials.currency ?? "USD";

      if (input.kind === "addNegativeKeyword" || input.kind === "boostOrganicPost") {
        return yield* new AdAdapterError({
          network: "x",
          reason: `X Ads adapter does not support kind "${input.kind}"`,
        });
      }

      if (input.kind === "createPausedCampaign") {
        const budgetMinor = yield* parseProposedDailyBudgetCents(
          "x",
          input.proposedDailyBudgetCents,
          input.proposedValue,
        ).pipe(Effect.orElseSucceed(() => 5000));
        const budgetMicros = minorUnitsToMicros(budgetMinor, currency);
        const url = `${X_ADS_BASE}/accounts/${accountId}/campaigns?name=${encodeURIComponent(input.proposedValue)}&entity_status=PAUSED&daily_budget_amount_local_micro=${String(budgetMicros)}`;
        const created = yield* executeSigned(
          "POST",
          url,
          input.credentials.accessToken,
          XCampaignDataSchema,
        );
        const campaignId = created.data?.id;
        if (campaignId === undefined) {
          return yield* new AdAdapterError({
            network: "x",
            reason: "X Ads campaign creation returned no campaign id",
          });
        }

        return {
          liveVerifiedValue: `${campaignId}:${created.data?.entity_status ?? "PAUSED"}`,
          previousValueSnapshot: `delete:${campaignId}`,
        };
      }

      const campId = encodeURIComponent(input.targetRef);
      const before = yield* executeSigned(
        "GET",
        `${X_ADS_BASE}/accounts/${accountId}/campaigns/${campId}`,
        input.credentials.accessToken,
        XCampaignDataSchema,
      );

      if (input.kind === "updateBudget") {
        const prevMinor = microsToMinorUnits(
          before.data?.daily_budget_amount_local_micro ?? 0,
          currency,
        );
        const nextMinor = yield* parseProposedDailyBudgetCents(
          "x",
          input.proposedDailyBudgetCents,
          input.proposedValue,
        );
        const nextMicros = minorUnitsToMicros(nextMinor, currency);
        yield* executeSigned(
          "PUT",
          `${X_ADS_BASE}/accounts/${accountId}/campaigns/${campId}?daily_budget_amount_local_micro=${String(nextMicros)}`,
          input.credentials.accessToken,
          XCampaignDataSchema,
        );
        const after = yield* executeSigned(
          "GET",
          `${X_ADS_BASE}/accounts/${accountId}/campaigns/${campId}`,
          input.credentials.accessToken,
          XCampaignDataSchema,
        );
        const verifiedMinor = microsToMinorUnits(
          after.data?.daily_budget_amount_local_micro ?? 0,
          currency,
        );
        if (verifiedMinor !== nextMinor) {
          return yield* new AdAdapterError({
            network: "x",
            reason: `X Ads live verification mismatch: expected ${String(nextMinor)}, got ${String(verifiedMinor)}`,
          });
        }

        return {
          liveVerifiedValue: String(verifiedMinor),
          previousValueSnapshot: String(prevMinor),
        };
      }

      const nextStatus = input.kind === "pauseCampaign" ? "PAUSED" : "ACTIVE";
      const prevStatus = before.data?.entity_status ?? "PAUSED";
      yield* executeSigned(
        "PUT",
        `${X_ADS_BASE}/accounts/${accountId}/campaigns/${campId}?entity_status=${nextStatus}`,
        input.credentials.accessToken,
        XCampaignDataSchema,
      );
      const after = yield* executeSigned(
        "GET",
        `${X_ADS_BASE}/accounts/${accountId}/campaigns/${campId}`,
        input.credentials.accessToken,
        XCampaignDataSchema,
      );
      if ((after.data?.entity_status ?? "") !== nextStatus) {
        return yield* new AdAdapterError({
          network: "x",
          reason: `X Ads live verification mismatch: expected "${nextStatus}", got "${after.data?.entity_status ?? ""}"`,
        });
      }

      return {
        liveVerifiedValue: nextStatus,
        previousValueSnapshot: prevStatus,
      };
    }),

    fetchCampaignSnapshots: Effect.fn(function* ({
      attributionWindow,
      conversionAction,
      credentials,
    }) {
      yield* ensureEnabled();
      const accountId = encodeURIComponent(credentials.externalAccountId);
      const list = yield* executeSigned(
        "GET",
        `${X_ADS_BASE}/accounts/${accountId}/campaigns`,
        credentials.accessToken,
        XCampaignListSchema,
      );

      return (list.data ?? []).map((camp) => ({
        attributionWindow,
        campaignName: camp.name ?? camp.id,
        clicks: 0,
        conversionAction,
        conversionValueUsdCents: 0,
        conversions: 0,
        externalCampaignId: camp.id,
        impressions: 0,
        network: "x" as const,
        spendUsdCents: 0,
      }));
    }),

    network: "x",

    rollbackChange: Effect.fn(function* (input) {
      yield* ensureEnabled();
      const accountId = encodeURIComponent(input.credentials.externalAccountId);
      const currency = input.credentials.currency ?? "USD";

      if (input.previousValueSnapshot.startsWith("delete:")) {
        const createdId = encodeURIComponent(input.previousValueSnapshot.slice("delete:".length));
        yield* executeSigned(
          "PUT",
          `${X_ADS_BASE}/accounts/${accountId}/campaigns/${createdId}?entity_status=PAUSED`,
          input.credentials.accessToken,
          XCampaignDataSchema,
        );

        return { reverted: true };
      }

      const campId = encodeURIComponent(input.targetRef);
      if (/^\d+$/u.test(input.previousValueSnapshot)) {
        const prevMinor = Number.parseInt(input.previousValueSnapshot, 10);
        const prevMicros = minorUnitsToMicros(prevMinor, currency);
        yield* executeSigned(
          "PUT",
          `${X_ADS_BASE}/accounts/${accountId}/campaigns/${campId}?daily_budget_amount_local_micro=${String(prevMicros)}`,
          input.credentials.accessToken,
          XCampaignDataSchema,
        );

        return { reverted: true };
      }

      if (input.previousValueSnapshot === "ACTIVE" || input.previousValueSnapshot === "PAUSED") {
        yield* executeSigned(
          "PUT",
          `${X_ADS_BASE}/accounts/${accountId}/campaigns/${campId}?entity_status=${input.previousValueSnapshot}`,
          input.credentials.accessToken,
          XCampaignDataSchema,
        );

        return { reverted: true };
      }

      return yield* new AdAdapterError({
        network: "x",
        reason: `Unsupported X Ads rollback snapshot "${input.previousValueSnapshot}"`,
      });
    }),
  };
};
