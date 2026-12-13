import {
  listAccessibleCustomersCustomers,
  searchCustomersGoogleAds,
} from "@distilled.cloud/gcp/googleads_v26";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { Currency, maxAmount } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import {
  NetworkRefused,
  NetworkUnavailable,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { RefusalKind } from "peal-domain-ads/Placement/Refusal";
import type { Campaign, InsightDay, Snapshot } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type {
  ListedAccount,
  NetworkAdapter,
  NetworkSignIn,
  Reach,
} from "../../Ads/NetworkAdapter.ts";
import { SignInFailed } from "../../Ads/SignInFailed.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import { type GoogleClient, googleOAuth, googleOAuthEndpoints } from "../Google/GoogleOAuth.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { makeGoogleAdsManagement } from "./GoogleAdsManagement.ts";

// Google Ads, read only, from the old server's client (`ads/infrastructure/google/`
// on main), on the ads model's `NetworkAdapter`, through `@distilled.cloud/gcp`
// (`googleads_v26`): an account's facts, its campaigns and each campaign's
// daily cost, impressions and clicks, through `googleAds:search` (GAQL,
// v26). Nothing is ever written: making or running an object is refused
// before any request (`readOnly`), and a boost's object is never there.
//
// The connection's token is the person's refresh token: each call trades it
// at Google's token endpoint for an access token kept for that call only,
// never stored. The `developer-token` header, which the SDK does not
// declare, is sent where the operator set one (`GOOGLE_ADS_DEVELOPER_TOKEN`);
// Google's access levels belong to the OAuth client's Cloud project.

/** The scope the Google Ads API takes: there is no read-only one, and the adapter writes nothing. */
export const adwordsScope = "https://www.googleapis.com/auth/adwords";

export interface GoogleAdsSettings {
  readonly client: GoogleClient;
  /** `GOOGLE_ADS_DEVELOPER_TOKEN`, sent as `developer-token` when set. */
  readonly developerToken: Redacted.Redacted<string> | null;
  /** `PEAL_ADS_GOOGLE_WRITE=on`: lifts read-only guard on write mutations. */
  readonly writeEnabled?: boolean;
}

// A search's pages at most: 10,000 rows each.
const maxPages = 40;
// A page of rows writes far more than a platform's usual answer.
const searchLimits = { maxBytes: 16 * 1024 * 1024, timeout: Duration.seconds(60) };
/** The day's operations spent (`RESOURCE_EXHAUSTED`): the allowance comes back over a sliding day. */
export const dailyQuotaWait = Duration.hours(6);

const customerQuery =
  "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.status, customer.manager FROM customer";
// The accessible accounts a listing reads at most.
const maxAccessible = 50;
const campaignsQuery = "SELECT campaign.id, campaign.name, campaign.status FROM campaign";
const daysQuery = (since: string, until: string) =>
  `SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}' ORDER BY segments.date`;
const statusQuery = (campaignId: string) =>
  `SELECT campaign.id, campaign.status FROM campaign WHERE campaign.id = ${campaignId}`;

// What a row answers, as the REST interface writes it: int64s as strings,
// a field at its default left out. Each row is decoded on its own.
const CustomerRow = Schema.Struct({
  customer: Schema.Struct({
    id: Schema.optional(Schema.String),
    descriptiveName: Schema.optional(Schema.String),
    currencyCode: Schema.optional(Schema.String),
    timeZone: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
    manager: Schema.optional(Schema.Boolean),
  }),
});
const CampaignRow = Schema.Struct({
  campaign: Schema.Struct({
    id: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
  }),
});
const DayRow = Schema.Struct({
  campaign: Schema.Struct({ id: Schema.optional(Schema.String) }),
  segments: Schema.Struct({ date: Schema.optional(Schema.String) }),
  metrics: Schema.optional(
    Schema.Struct({
      costMicros: Schema.optional(Schema.String),
      impressions: Schema.optional(Schema.String),
      clicks: Schema.optional(Schema.String),
    }),
  ),
});

// Google Ads' refusal: a Status whose `details` hold a GoogleAdsFailure,
// each error's `errorCode` one key (its kind) naming the error.
const AdsFailure = Schema.Struct({
  error: Schema.Struct({
    details: Schema.Struct({
      errors: Schema.Struct({
        errorCode: Schema.optional(Schema.Record(Schema.String, Schema.String)),
        details: Schema.optional(
          Schema.Struct({
            quotaErrorDetails: Schema.optional(
              Schema.Struct({ retryDelay: Schema.optional(Schema.String) }),
            ),
          }),
        ),
      }).pipe(Schema.Array, Schema.optional),
    }).pipe(Schema.Array, Schema.optional),
  }),
});
const decodeAdsFailure = Schema.decodeUnknownOption(AdsFailure);

// The values of `AuthenticationError` that mean the token no longer works: only these ask to sign in again.
const tokenErrors: ReadonlySet<string> = new Set([
  "AUTHENTICATION_ERROR",
  "GOOGLE_ACCOUNT_AUTHENTICATION_FAILED",
  "GOOGLE_ACCOUNT_DELETED",
  "OAUTH_TOKEN_DISABLED",
  "OAUTH_TOKEN_EXPIRED",
  "OAUTH_TOKEN_HEADER_INVALID",
  "OAUTH_TOKEN_INVALID",
  "OAUTH_TOKEN_REVOKED",
]);
const kinds: ReadonlyMap<string, RefusalKind> = new Map([
  ["authorizationError.USER_PERMISSION_DENIED", "permission"],
  ["authenticationError.TWO_STEP_VERIFICATION_NOT_ENROLLED", "permission"],
  ["authenticationError.ADVANCED_PROTECTION_NOT_ENROLLED", "permission"],
  ["authorizationError.CUSTOMER_NOT_ENABLED", "accountUnusable"],
  ["authenticationError.CUSTOMER_NOT_FOUND", "accountUnusable"],
  ["authenticationError.NOT_ADS_USER", "accountUnusable"],
]);

const durationOf = (written: string | undefined) => {
  const seconds = /^(?<seconds>\d{1,9})(?:\.\d{1,9})?s$/u.exec(written ?? "")?.groups?.["seconds"];
  return seconds === undefined || Number(seconds) === 0 ? null : Number(seconds) * 1000;
};

type Reads = NetworkRefused | NetworkUnavailable | TokenRejected;

/** What a Google Ads answer that is not a success means: kept as `google.<kind>.<VALUE>`, never with Google's message. */
export const refusalOf = (failed: Failed): Reads => {
  if (failed._tag === "NoAnswer")
    return NetworkUnavailable.make({
      code: failed.noAnswer.reason ?? "noAnswer",
      retryAfterMillis: null,
    });
  if (failed._tag === "Unreadable")
    return NetworkUnavailable.make({ code: "unreadableAnswer", retryAfterMillis: null });
  const first = Option.getOrUndefined(decodeAdsFailure(failed.body))
    ?.error.details?.flatMap((detail) => detail.errors ?? [])
    .at(0);
  const named = first?.errorCode === undefined ? undefined : Object.entries(first.errorCode)[0];
  if (named === undefined) {
    if (failed.status === 401) return TokenRejected.make();
    if (failed.status === 429 || failed.status >= 500) {
      return NetworkUnavailable.make({
        code: `http${failed.status}`,
        retryAfterMillis: failed.retryAfterMillis,
      });
    }
    return NetworkRefused.make({ kind: "other", code: `http${failed.status}` });
  }
  const [key, value] = named;
  const code = `google.${key}.${value}`;
  if (key === "authenticationError" && tokenErrors.has(value)) return TokenRejected.make();
  if (key === "quotaError" && value === "RESOURCE_EXHAUSTED") {
    return NetworkUnavailable.make({ code, retryAfterMillis: Duration.toMillis(dailyQuotaWait) });
  }
  if (key === "quotaError" || failed.status === 429) {
    return NetworkUnavailable.make({
      code,
      retryAfterMillis: durationOf(first?.details?.quotaErrorDetails?.retryDelay),
    });
  }
  if (failed.status >= 500) return NetworkUnavailable.make({ code, retryAfterMillis: null });
  return NetworkRefused.make({ kind: kinds.get(`${key}.${value}`) ?? "other", code });
};

const accountStatuses: ReadonlyMap<string, AccountStatus> = new Map([
  ["ENABLED", "active"],
  ["CANCELED", "closed"],
  ["CLOSED", "closed"],
  ["SUSPENDED", "disabled"],
]);
const campaignStatuses: ReadonlyMap<string, Campaign["status"]> = new Map([
  ["ENABLED", "active"],
  ["PAUSED", "paused"],
  ["REMOVED", "archived"],
]);

// The ISO 4217 currencies without minor units; every other Google Ads currency has two.
const wholeUnitCurrencies: ReadonlySet<string> = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "UGX",
  "UYI",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

/** Micros as minor units of `currency`, read without a float and rounded up, so spend is never understated. */
export const minorUnitsOfMicros = (
  written: string | undefined,
  currency: string,
): number | null => {
  const micros = written ?? "0";
  if (!/^\d{1,25}$/u.test(micros)) return null;
  const per = wholeUnitCurrencies.has(currency) ? 1_000_000n : 10_000n;
  const value = BigInt(micros);
  const amount = value / per + (value % per === 0n ? 0n : 1n);
  return amount > BigInt(maxAmount) ? null : Number(amount);
};

const countOf = (written: string | undefined) => {
  const value = written ?? "0";
  return /^\d{1,10}$/u.test(value) && Number(value) <= 2_147_483_647 ? Number(value) : null;
};

const customerIdOf = (networkAccountId: NetworkAccountId) =>
  networkAccountId.slice(networkAccountId.indexOf(":") + 1);

const readOnly = NetworkRefused.make({ kind: "other", code: "readOnly" });

export const googleAdsNetwork = (settings: GoogleAdsSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const oauth = yield* googleOAuth(settings.client).pipe(
      Effect.provideService(PlatformHttp, http),
    );
    const headers =
      settings.developerToken === null
        ? {}
        : { "developer-token": Redacted.value(settings.developerToken) };

    /** A fresh access token for one call, from the connection's refresh token: never stored. */
    const accessFor = (reach: Reach) =>
      oauth.refresh(Redacted.value(reach.token), []).pipe(
        Effect.mapBoth({
          onFailure: (failure) =>
            failure._tag === "TokenRefused"
              ? TokenRejected.make()
              : NetworkUnavailable.make({ code: failure.code, retryAfterMillis: null }),
          onSuccess: (issued) => issued.accessToken,
        }),
      );

    /** Every row of a query, a page at a time, to its last page or the bound; a wait after the first page cuts it short. */
    const search = <A>(
      access: string,
      customerId: string,
      query: string,
      row: Schema.Codec<A, unknown>,
    ) =>
      Effect.gen(function* () {
        const rows: Array<A> = [];
        let pageToken: string | undefined;
        for (let page = 0; page < maxPages; page += 1) {
          const answer = yield* searchCustomersGoogleAds({
            customerId,
            query,
            ...(pageToken === undefined ? {} : { pageToken }),
          }).pipe(
            google(access, searchLimits, headers),
            Effect.provideService(PlatformHttp, http),
            Effect.mapError(refusalOf),
            Effect.result,
          );
          if (answer._tag === "Failure") {
            if (page > 0 && answer.failure._tag === "NetworkUnavailable")
              return { rows, complete: false };
            return yield* answer.failure;
          }
          for (const result of answer.success.results ?? []) {
            const decoded = Schema.decodeOption(row)(result);
            if (Option.isSome(decoded)) rows.push(decoded.value);
          }
          pageToken =
            answer.success.nextPageToken === "" ? undefined : answer.success.nextPageToken;
          if (pageToken === undefined) return { rows, complete: true };
        }

        return { rows, complete: false };
      });

    const factsOf = (access: string, customerId: string) =>
      Effect.gen(function* () {
        const { rows } = yield* search(access, customerId, customerQuery, CustomerRow);
        const customer = rows[0]?.customer;
        const currency = Schema.decodeUnknownOption(Currency)(customer?.currencyCode);
        if (customer === undefined || Option.isNone(currency))
          return yield* NetworkRefused.make({ kind: "other", code: "unreadable" });

        return {
          // Google Ads gives no account-level cap Peal reads.
          currency: currency.value,
          status: accountStatuses.get(customer.status ?? "") ?? "unknown",
          spendCap: null,
          amountSpent: null,
        };
      });

    /**
     * Google's OAuth 2.0 for web server applications: offline, with
     * consent each time so Google gives a refresh token, PKCE, `openid` for
     * the person's id and the `adwords` scope. The person's token is the
     * refresh token. Their accounts are those Google lists as accessible,
     * each read as itself; a manager's clients, read only through the
     * manager (`login-customer-id`, which the connection does not keep),
     * are not offered.
     */
    const signIn: NetworkSignIn = {
      authorizationUrl: ({ state, codeChallenge, redirectUri }) => {
        const url = new URL(googleOAuthEndpoints.authorization);
        url.search = new URLSearchParams({
          access_type: "offline",
          client_id: settings.client.clientId,
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
          include_granted_scopes: "false",
          prompt: "consent",
          redirect_uri: redirectUri,
          response_type: "code",
          scope: ["openid", adwordsScope].join(" "),
          state,
        }).toString();
        return url.href;
      },
      exchange: ({ code, codeVerifier, redirectUri }) =>
        oauth
          .exchange({
            code,
            verifier: Redacted.value(codeVerifier),
            redirectUri,
            needed: [[adwordsScope]],
          })
          .pipe(
            Effect.mapError((failure) =>
              failure._tag === "Unavailable"
                ? NetworkUnavailable.make({ code: failure.code, retryAfterMillis: null })
                : SignInFailed.make({
                    reason: failure.reason === "denied" ? "refused" : "codeRejected",
                  }),
            ),
            Effect.flatMap((issued) =>
              issued.subject === null || issued.refreshToken === null
                ? Effect.fail(SignInFailed.make({ reason: "codeRejected" }))
                : Effect.succeed({
                    person: issued.subject,
                    token: Redacted.make(issued.refreshToken),
                  }),
            ),
          ),
      accounts: (token) =>
        Effect.gen(function* () {
          const access = yield* accessFor({
            networkAccountId: NetworkAccountId.make("google:0"),
            token,
          });
          const ids = yield* accessibleCustomers(access, settings.developerToken).pipe(
            Effect.provideService(PlatformHttp, http),
          );
          const accounts: Array<ListedAccount> = [];
          let complete = ids.length <= maxAccessible;
          for (const id of ids.slice(0, maxAccessible)) {
            const listed = yield* search(access, id, customerQuery, CustomerRow).pipe(
              Effect.result,
            );
            if (listed._tag === "Failure") {
              // One account that refuses is left out; the others are listed.
              if (listed.failure._tag === "NetworkRefused") {
                complete = false;
                continue;
              }
              return yield* listed.failure;
            }
            const customer = listed.success.rows[0]?.customer;
            const currency = Schema.decodeUnknownOption(Currency)(customer?.currencyCode);
            if (customer === undefined || customer.manager === true || Option.isNone(currency))
              continue;
            const name = (customer.descriptiveName ?? "")
              .replace(/\s+/gu, " ")
              .trim()
              .slice(0, 512);
            accounts.push({
              networkAccountId: NetworkAccountId.make(`google:${id}`),
              name: name === "" ? `Account ${id}` : name,
              currency: currency.value,
              timeZone: Option.getOrNull(Schema.decodeUnknownOption(TimeZone)(customer.timeZone)),
              status: accountStatuses.get(customer.status ?? "") ?? "unknown",
            });
          }

          return { accounts, complete };
        }),
    };

    const adapter: NetworkAdapter = {
      network: "google",
      signIn,
      describe: (reach) =>
        Effect.flatMap(accessFor(reach), (access) =>
          factsOf(access, customerIdOf(reach.networkAccountId)),
        ),
      create: () => Effect.fail(readOnly),
      // Nothing is ever made on Google Ads: a boost's object is never there.
      find: () => Effect.succeed({ _tag: "Absent" } as const),
      setRunning: () => Effect.fail(readOnly),
      isRunning: (reach) =>
        Effect.gen(function* () {
          if (!/^\d{1,20}$/u.test(reach.objectId)) return { _tag: "Unknown" } as const;
          const access = yield* accessFor(reach);
          const { rows } = yield* search(
            access,
            customerIdOf(reach.networkAccountId),
            statusQuery(reach.objectId),
            CampaignRow,
          );

          const status = rows[0]?.campaign.status;
          return status === undefined
            ? ({ _tag: "Unknown" } as const)
            : ({ _tag: "Found", running: status === "ENABLED" } as const);
        }),
      read: (reach) =>
        Effect.gen(function* () {
          const customerId = customerIdOf(reach.networkAccountId);
          const access = yield* accessFor(reach);
          const facts = yield* factsOf(access, customerId);
          const campaigns = yield* search(access, customerId, campaignsQuery, CampaignRow);
          const now = yield* DateTime.now;
          const until = DateTime.formatIsoDateUtc(now);
          const days = yield* search(access, customerId, daysQuery(reach.since, until), DayRow);

          const kept: Array<InsightDay> = [];
          for (const row of days.rows) {
            const day = row.segments.date;
            const spend = minorUnitsOfMicros(row.metrics?.costMicros, facts.currency);
            const impressions = countOf(row.metrics?.impressions);
            const clicks = countOf(row.metrics?.clicks);
            if (
              row.campaign.id === undefined ||
              day === undefined ||
              !/^\d{4}-\d{2}-\d{2}$/u.test(day)
            )
              continue;
            if (spend === null || impressions === null || clicks === null) continue;
            kept.push({
              objectId: row.campaign.id,
              day,
              spend,
              impressions,
              reach: null,
              clicks,
              results: null,
            });
          }
          const snapshot: Snapshot = {
            campaigns: campaigns.rows.flatMap((row) =>
              row.campaign.id === undefined
                ? []
                : [
                    {
                      campaignId: row.campaign.id,
                      name: (row.campaign.name ?? "").slice(0, 1024),
                      status: campaignStatuses.get(row.campaign.status ?? "") ?? "other",
                    },
                  ],
            ),
            // A day listed twice is kept once, as last listed.
            days: [
              ...new Map(kept.map((day) => [`${day.objectId}/${day.day}`, day] as const)).values(),
            ],
            complete: campaigns.complete && days.complete,
          };
          return snapshot;
        }),
      management: makeGoogleAdsManagement({
        http,
        headers,
        writeEnabled: settings.writeEnabled === true,
        accessFor,
      }),
    };
    return adapter;
  });

/**
 * The accounts a Google sign-in reaches (`customers:listAccessibleCustomers`),
 * by id: what the ads sign-in, once built, offers to connect. A Google
 * account with no Google Ads account reaches none.
 */
export const accessibleCustomers = (
  accessToken: string,
  developerToken: Redacted.Redacted<string> | null,
) =>
  listAccessibleCustomersCustomers({}).pipe(
    google(
      accessToken,
      {},
      developerToken === null ? {} : { "developer-token": Redacted.value(developerToken) },
    ),
    Effect.map((answer) =>
      (answer.resourceNames ?? []).flatMap((name) => {
        const id = /^customers\/(?<id>\d{1,20})$/u.exec(name)?.groups?.["id"];
        return id === undefined ? [] : [id];
      }),
    ),
    Effect.catch((failed: Failed) => {
      const refusal = refusalOf(failed);
      return refusal._tag === "NetworkRefused" &&
        refusal.code === "google.authenticationError.NOT_ADS_USER"
        ? Effect.succeed([])
        : Effect.fail(refusal);
    }),
  );
