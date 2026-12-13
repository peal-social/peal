import {
  createAdAccountAds,
  createAdAccountAdsets,
  createAdAccountCampaigns,
  getAd,
  getAdAccount,
  getCampaign,
  getUser,
  listAdAccountAds,
  listAdAccountAdsets,
  listAdAccountCampaigns,
  listAdAccountInsights,
  listUserAccounts,
  listUserAdaccounts,
  listUserPermissions,
  updateCampaign,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import type { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { Mode } from "peal-domain-ads/Mode";
import { Currency, maxAmount } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import type { AccountFacts, ObjectKind } from "peal-domain-ads/Placement/Network.external";
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { RefusalKind } from "peal-domain-ads/Placement/Refusal";
import type { Campaign, InsightDay, Snapshot } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type {
  AdStory,
  ListedAccount,
  NetworkAdapter,
  NetworkSignIn,
  Reach,
} from "../../Ads/NetworkAdapter.ts";
import type { Placed } from "../../Ads/Placings.ts";
import { SignInFailed } from "../../Ads/SignInFailed.ts";
import {
  type As,
  decoded,
  type Failed,
  getQuery,
  graph,
  type GraphUsage,
  graphVersion,
  IdText,
  Made,
  type MetaApp,
  type MetaHosts,
  nextCursor,
  Paging,
  refusalOf,
  usageWatch,
  versioned,
} from "../Meta/Graph.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { metaAdsManagement } from "./MetaAdsManagement.ts";

// Meta's ad network, for boosts of Facebook Page posts and Instagram media,
// from the old server's Marketing API client (`ads/infrastructure/meta/` on
// main) and the Marketing API's reference (v27.0), through
// `@distilled.cloud/meta-business` (`withSdk` by `graph`, the main app's
// `appsecret_proof` on every call): the sign-in (Facebook Login with the
// ads permissions) and the ad accounts it reaches, an account's facts, a
// boost's three objects made paused and named after the boost, found again
// by that name, turned on or off, and the sweep's reads (campaigns, each
// ad's and each campaign's days).
//
// The adapter orders nothing: the model's placement saga decides every
// request and its crash points (made paused, turned on from the innermost
// out, a lost answer looked up and never sent again, a lost answer on the
// campaign's activation leaving the boost unconfirmed). The adapter's part
// is to answer truly: a write whose answer was lost, unreadable, or that
// Meta failed on (a 5xx, codes 1 and 2, `is_transient`) is
// `OutcomeUnknown`, never a refusal; a refusal is Meta saying it did
// nothing, by its code and subcode, never its message.
//
// Hand-written over `PlatformHttp`, because the SDK has no token calls: the
// OAuth code and long-lived exchanges.

/** What the adapter is built with. */
export interface MetaAdsSettings {
  /** Meta's main app: the one Facebook Pages connect with, whose callbacks reach the ad sign-ins too. */
  readonly app: MetaApp;
  readonly hosts: MetaHosts;
  /** `read` asks to read ad accounts only; `spend` asks to make ads too. */
  readonly mode: Mode;
}

/** From Meta's "Authorization" page of the Marketing API: reading, and making ads that show a Page's post. */
export const readScope = "ads_read";
export const spendScopes = [
  "ads_management",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_ads",
] as const;

/** The name Peal gives each object of a boost, which a lookup finds it by. */
export const nameOf = (boostId: BoostId): string => `Peal boost ${boostId}`;

// Listings: an account holds 6,000 campaigns, ad sets and ads at most ("Ad Account" reference).
const pageSize = 200;
const maxPages = 30;
const insightPageSize = 500;
const maxInsightPages = 200;

// "Ad Account" reference, `account_status`.
const accountStatuses: ReadonlyMap<number, AccountStatus> = new Map([
  [1, "active"],
  [2, "disabled"],
  [3, "unsettled"],
  [7, "pendingReview"],
  [8, "unsettled"],
  [9, "inGracePeriod"],
  [100, "closed"],
  [101, "closed"],
]);

// `effective_status` of a campaign.
const campaignStatuses: ReadonlyMap<string, Campaign["status"]> = new Map([
  ["ACTIVE", "active"],
  ["PAUSED", "paused"],
  ["CAMPAIGN_PAUSED", "paused"],
  ["ADSET_PAUSED", "paused"],
  ["PENDING_REVIEW", "inReview"],
  ["PREAPPROVED", "inReview"],
  ["IN_PROCESS", "inReview"],
  ["DISAPPROVED", "rejected"],
  ["ARCHIVED", "archived"],
  ["DELETED", "archived"],
]);

// Meta's "Currencies" page: amounts in the currency's smallest denomination,
// a hundredth for most (offset 100) and the unit itself for these (offset 1).
const wholeUnitCurrencies: ReadonlySet<string> = new Set([
  "CLP",
  "COP",
  "CRC",
  "HUF",
  "IDR",
  "ISK",
  "JPY",
  "KRW",
  "PYG",
  "TWD",
  "VND",
]);
const digitsOf = (currency: string) => (wholeUnitCurrencies.has(currency) ? 0 : 2);

const wholeNumber = /^\d{1,15}$/u;
const decimal = /^(?<whole>\d{1,13})(?:\.(?<fraction>\d{1,6}))?$/u;

/** A decimal amount in whole units (insights' `spend`) as minor units, read digit by digit and rounded up: spend is never understated. */
export const minorUnitsOf = (written: string, currency: string): number | null => {
  const groups = decimal.exec(written)?.groups;
  if (groups === undefined) return null;
  const digits = digitsOf(currency);
  const fraction = (groups["fraction"] ?? "").padEnd(6, "0");
  const amount =
    Number(`${groups["whole"] ?? "0"}${fraction.slice(0, digits)}`) +
    (/[1-9]/u.test(fraction.slice(digits)) ? 1 : 0);
  return amount > maxAmount ? null : amount;
};

/** A cap or an amount spent, which the API writes in minor units; one with a decimal point read as whole units, the larger reading. */
const capOf = (written: string | number | undefined, currency: string): number | null => {
  if (written === undefined) return null;
  const text = String(written);
  const amount = wholeNumber.test(text) ? Number(text) : minorUnitsOf(text, currency);
  return amount === null || amount > maxAmount ? null : amount;
};

const countOf = (written: string | number | undefined): number | null => {
  const text = String(written ?? "0");
  return wholeNumber.test(text) && Number(text) <= 2_147_483_647 ? Number(text) : null;
};

// --- The answers' shapes, as the Marketing API's reference gives them -----

const Token = Schema.Struct({
  access_token: Schema.NonEmptyString,
  expires_in: Schema.optional(Schema.Finite),
});
const User = Schema.Struct({ id: IdText });
const Permissions = Schema.Struct({
  data: Schema.Array(Schema.Struct({ permission: Schema.String, status: Schema.String })),
});
const Text = Schema.Union([Schema.String, Schema.Finite]);
const Account = Schema.Struct({
  account_id: IdText,
  name: Schema.optional(Schema.String),
  currency: Schema.String,
  timezone_name: Schema.optional(Schema.String),
  account_status: Schema.optional(Schema.Finite),
  spend_cap: Schema.optional(Text),
  amount_spent: Schema.optional(Text),
});
const Accounts = Schema.Struct({ data: Schema.Array(Schema.Unknown), paging: Paging });
const Named = Schema.Struct({ id: IdText, name: Schema.optional(Schema.String) });
const NamedList = Schema.Struct({ data: Schema.Array(Named), paging: Paging });
const CampaignRow = Schema.Struct({
  id: IdText,
  name: Schema.optional(Schema.String),
  effective_status: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
});
const Campaigns = Schema.Struct({ data: Schema.Array(CampaignRow), paging: Paging });
const Status = Schema.Struct({ status: Schema.optional(Schema.String) });
const InsightRow = Schema.Struct({
  campaign_id: Schema.optional(IdText),
  ad_id: Schema.optional(IdText),
  date_start: Schema.String,
  spend: Schema.optional(Text),
  impressions: Schema.optional(Text),
  reach: Schema.optional(Text),
  clicks: Schema.optional(Text),
  actions: Schema.Struct({ action_type: Schema.String, value: Text }).pipe(
    Schema.Array,
    Schema.optional,
  ),
});
const Insights = Schema.Struct({ data: Schema.Array(InsightRow), paging: Paging });
const LinkedPage = Schema.Struct({
  id: IdText,
  instagram_business_account: Schema.optional(Schema.Struct({ id: IdText })),
});
const Pages = Schema.Struct({ data: Schema.Array(LinkedPage), paging: Paging });

const accountFields = [
  "account_id",
  "name",
  "currency",
  "timezone_name",
  "account_status",
  "spend_cap",
  "amount_spent",
];

// --- How Meta refused ------------------------------------------------------

// "Budget is too low", at creation and at update, and the ad set's own.
const budgetSubcodes: ReadonlySet<number> = new Set([1_885_272, 1_885_650, 1_487_901]);
// "You're no longer allowed to use Facebook Products to advertise".
const accountSubcodes: ReadonlySet<number> = new Set([1_404_163]);
// An action blocked for now.
const blockedSubcodes: ReadonlySet<number> = new Set([1_404_078, 2_859_015]);

type Reads = NetworkRefused | NetworkUnavailable | TokenRejected;
type Writes = Reads | OutcomeUnknown;

/** What a failed read means: Meta busy or out is for now; its own refusal by code; a refused token signs in again. */
export const readFailure = (failed: Failed): Reads => {
  if (failed._tag === "NoAnswer")
    return NetworkUnavailable.make({
      code: failed.noAnswer.reason ?? "noAnswer",
      retryAfterMillis: null,
    });
  if (failed._tag === "Unreadable")
    return NetworkUnavailable.make({ code: "unreadableAnswer", retryAfterMillis: null });
  return Match.value(refusalOf(failed)).pipe(
    Match.withReturnType<Reads>(),
    Match.tag("token", (refusal) =>
      // A permission the token lacks: the same sign-in never gives it, and the token works for the rest.
      refusal.permission
        ? NetworkRefused.make({ kind: "permission", code: refusal.code })
        : TokenRejected.make(),
    ),
    Match.tag("rateLimited", (refusal) =>
      NetworkUnavailable.make({
        code: "rateLimited",
        retryAfterMillis: refusal.retryAfterMillis,
      }),
    ),
    Match.tag("unavailable", (refusal) =>
      NetworkUnavailable.make({ code: refusal.code, retryAfterMillis: null }),
    ),
    Match.tag("duplicate", "gone", "refused", (refusal) => {
      const code = "code" in refusal ? refusal.code : "duplicate";
      const subcode = failed.subcode;
      if (subcode !== null && blockedSubcodes.has(subcode))
        return NetworkUnavailable.make({ code, retryAfterMillis: failed.retryAfterMillis });
      let kind: RefusalKind;
      if (subcode !== null && budgetSubcodes.has(subcode)) {
        kind = "budgetTooLow";
      } else if (subcode !== null && accountSubcodes.has(subcode)) {
        kind = "accountUnusable";
      } else if (failed.code === 3) {
        kind = "permission";
      } else {
        kind = "other";
      }
      return NetworkRefused.make({ kind, code });
    }),
    Match.exhaustive,
  );
};

/**
 * What a failed write means: a request that never left changed nothing;
 * no answer, an unreadable answer or Meta failing on it says nothing of
 * what it did (`OutcomeUnknown`); any other answer is Meta's refusal.
 */
export const writeFailure = (failed: Failed): Writes => {
  if (failed._tag === "NoAnswer") {
    return failed.noAnswer.sent === "unsent"
      ? NetworkUnavailable.make({
          code: failed.noAnswer.reason ?? "unsent",
          retryAfterMillis: null,
        })
      : OutcomeUnknown.make();
  }
  if (failed._tag === "Unreadable") return OutcomeUnknown.make();
  if (refusalOf(failed)._tag === "unavailable") return OutcomeUnknown.make();
  return readFailure(failed);
};

const actOf = (reach: Pick<Reach, "networkAccountId">) =>
  `act_${reach.networkAccountId.slice(reach.networkAccountId.indexOf(":") + 1)}`;

const idOf = (value: string | number) => String(value);

const nameText = (written: string | undefined, fallback: string, max: number) => {
  const name = (written ?? "").replace(/\s+/gu, " ").trim().slice(0, max);
  return name === "" ? fallback : name;
};

/**
 * What a boost's creative opts out of, so it shows the post the member
 * chose and nothing else (Marketing API v27.0): multi-advertiser ads
 * ("Ads created on or after August 19, 2024 that do not specify the
 * `enroll_status` field will be opted into multi-advertiser ads by
 * default") and product showcase ("Version 27.0", Ad Creative).
 */
const shownAlone = {
  contextual_multi_ads: { enroll_status: "OPT_OUT" },
  degrees_of_freedom_spec: {
    creative_features_spec: {
      product_extensions: { action_metadata: { type: "MANUAL" }, enroll_status: "OPT_OUT" },
    },
  },
} as const;

export const metaAdsNetwork = (settings: MetaAdsSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const { app, hosts } = settings;
    const asToken = (token: Redacted.Redacted<string>): As => ({
      token: Redacted.value(token),
      origin: hosts.facebookGraph,
      proofOf: app,
    });
    const on = <A, E extends { readonly _tag: string }>(
      token: Redacted.Redacted<string>,
      call: Effect.Effect<A, E, MetaBusinessOpContext>,
      observe?: (usage: GraphUsage) => void,
    ) => call.pipe(graph(asToken(token), {}, observe), Effect.provideService(PlatformHttp, http));

    const factsOf = (
      token: Redacted.Redacted<string>,
      reach: Reach,
      observe?: (usage: GraphUsage) => void,
    ) =>
      on(token, getAdAccount({ ad_account_id: actOf(reach), fields: accountFields }), observe).pipe(
        Effect.flatMap(decoded(Account)),
        Effect.mapError(readFailure),
        Effect.flatMap((account) => {
          const currency = Schema.decodeOption(Currency)(account.currency);
          if (Option.isNone(currency))
            return Effect.fail(NetworkRefused.make({ kind: "other", code: "unreadable" }));
          const cap = capOf(account.spend_cap, currency.value);
          const facts: AccountFacts = {
            currency: currency.value,
            status: accountStatuses.get(account.account_status ?? -1) ?? "unknown",
            // "A value of 0 means no spending-cap."
            spendCap: cap === null || cap === 0 ? null : cap,
            amountSpent: capOf(account.amount_spent, currency.value),
          };
          return Effect.succeed(facts);
        }),
      );

    // --- Making a boost's objects ------------------------------------------

    /** The Page an Instagram media's ad runs as: the one the account is linked to, among the connection's person's Pages. */
    const pageOf = (token: Redacted.Redacted<string>, instagramAccountId: string) =>
      Effect.gen(function* () {
        let after: string | null = null;
        for (let page = 0; page < 10; page += 1) {
          const listed = yield* on(
            token,
            listUserAccounts({
              user_id: "me",
              fields: ["id", "instagram_business_account{id}"],
              limit: 100,
              ...(after === null ? {} : { after }),
            }),
          ).pipe(Effect.flatMap(decoded(Pages)), Effect.mapError(readFailure));
          const found = listed.data.find(
            (each) =>
              each.instagram_business_account !== undefined &&
              idOf(each.instagram_business_account.id) === instagramAccountId,
          );
          if (found !== undefined) return idOf(found.id);
          after = nextCursor(listed.paging);
          if (after === null) break;
        }
        return yield* NetworkRefused.make({ kind: "permission", code: "pageNotReached" });
      });

    const creativeOf = (token: Redacted.Redacted<string>, placing: Placed) =>
      Effect.gen(function* () {
        const shown = placing.post;
        if (shown === null)
          return yield* NetworkRefused.make({ kind: "postNotPromotable", code: "postNotFound" });

        if (shown.platform === "facebook") {
          // "ID of a Facebook Page post to use in an ad": `<page>_<post>`.
          const storyId = shown.platformPostId.includes("_")
            ? shown.platformPostId
            : `${shown.platformAccountId}_${shown.platformPostId}`;
          return { ...shownAlone, object_story_id: storyId };
        }
        return {
          ...shownAlone,
          instagram_user_id: shown.platformAccountId,
          object_id: yield* pageOf(token, shown.platformAccountId),
          source_instagram_media_id: shown.platformPostId,
        };
      });

    const made = <T>(answer: T) =>
      decoded(Made)(answer).pipe(Effect.map(({ id }) => ({ objectId: idOf(id) })));

    const create: NetworkAdapter["create"] = (reach) => {
      const { token, placing } = reach;
      const name = nameOf(reach.boostId);
      const order = placing.order;
      return Match.value(reach.object).pipe(
        Match.literalsExhaustive({
          campaign: () =>
            on(
              token,
              createAdAccountCampaigns({
                ad_account_id: actOf(reach),
                name,
                objective: "OUTCOME_ENGAGEMENT",
                buying_type: "AUCTION",
                // The budget is the ad set's.
                is_adset_budget_sharing_enabled: false,
                // Required on every campaign; Peal boosts none of the special categories.
                special_ad_categories: [],
                status: "PAUSED",
              }),
            ).pipe(Effect.flatMap(made), Effect.mapError(writeFailure)),
          adSet: () => {
            if (reach.parentId === null)
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "noCampaign" }));
            const budget =
              order.budget._tag === "Daily"
                ? { daily_budget: order.budget.amount }
                : { lifetime_budget: order.budget.amount };
            return on(
              token,
              createAdAccountAdsets({
                ad_account_id: actOf(reach),
                campaign_id: reach.parentId,
                name,
                status: "PAUSED",
                billing_event: "IMPRESSIONS",
                optimization_goal: "POST_ENGAGEMENT",
                bid_strategy: "LOWEST_COST_WITHOUT_CAP",
                start_time: DateTime.formatIso(order.startsAt),
                end_time: DateTime.formatIso(order.endsAt),
                ...budget,
                targeting: {
                  geo_locations: { countries: [...order.targeting.countries] },
                  age_min: order.targeting.ageMin,
                  age_max: order.targeting.ageMax,
                  // The audience is the member's choice, never widened ("Advantage+ audience", v27.0).
                  targeting_automation: { advantage_audience: 0 },
                },
                // Who benefits from the ad and who pays for it, which an ad set shown in the EU carries.
                ...(order.beneficiary === null ? {} : { dsa_beneficiary: order.beneficiary }),
                ...(order.payer === null ? {} : { dsa_payor: order.payer }),
              }),
            ).pipe(Effect.flatMap(made), Effect.mapError(writeFailure));
          },
          ad: () => {
            if (reach.parentId === null)
              return Effect.fail(NetworkRefused.make({ kind: "other", code: "noAdSet" }));
            const adsetId = reach.parentId;
            return creativeOf(token, placing).pipe(
              Effect.flatMap((creative) =>
                on(
                  token,
                  createAdAccountAds({
                    ad_account_id: actOf(reach),
                    name,
                    adset_id: adsetId,
                    creative,
                    status: "PAUSED",
                  }),
                ).pipe(Effect.flatMap(made), Effect.mapError(writeFailure)),
              ),
            );
          },
        }),
      );
    };

    /**
     * An object of the boost by the name Peal gave it, among the account's
     * of its kind in any status (one made paused may read as in review, and
     * is still the one to go on with): `Absent` only when the listing was
     * read whole, `Unknown` when it was cut short.
     */
    const find: NetworkAdapter["find"] = (reach) =>
      Effect.gen(function* () {
        const name = nameOf(reach.boostId);
        const listing = (object: ObjectKind, after: string | null) => {
          const request = {
            ad_account_id: actOf(reach),
            fields: ["id", "name"],
            limit: pageSize,
            ...(after === null ? {} : { after }),
          };
          if (object === "campaign") return on(reach.token, listAdAccountCampaigns(request));
          if (object === "adSet") return on(reach.token, listAdAccountAdsets(request));
          return on(reach.token, listAdAccountAds(request));
        };
        let after: string | null = null;
        for (let page = 0; page < maxPages; page += 1) {
          const listed = yield* listing(reach.object, after).pipe(
            Effect.flatMap(decoded(NamedList)),
            Effect.mapError(readFailure),
          );
          const found = listed.data.find((each) => each.name === name);
          if (found !== undefined) return { _tag: "Found" as const, objectId: idOf(found.id) };
          after = nextCursor(listed.paging);
          if (after === null) return { _tag: "Absent" as const };
        }

        return { _tag: "Unknown" as const };
      });

    /** Sets an object's status, by its id: a state, so it may be sent again. Every kind is `POST /{id}` with `status`. */
    const setRunning: NetworkAdapter["setRunning"] = (reach) =>
      on(
        reach.token,
        updateCampaign({
          campaign_id: reach.objectId,
          status: reach.running ? "ACTIVE" : "PAUSED",
        }),
      ).pipe(Effect.mapError(writeFailure), Effect.asVoid);

    /** Reads an object's own status back: `ACTIVE` runs, `PAUSED` does not, anything else cannot tell. */
    const isRunning: NetworkAdapter["isRunning"] = (reach) =>
      on(reach.token, getCampaign({ campaign_id: reach.objectId, fields: ["status"] })).pipe(
        Effect.flatMap(decoded(Status)),
        Effect.mapBoth({
          onFailure: readFailure,
          onSuccess: ({ status }) => {
            if (status === "ACTIVE") return { _tag: "Found", running: true } as const;
            if (status === "PAUSED") return { _tag: "Found", running: false } as const;
            return { _tag: "Unknown" } as const;
          },
        }),
      );

    // --- The sweep's read ------------------------------------------------------

    /**
     * An account's campaigns and the days since `since`, each ad's and each
     * campaign's own (`level=ad`, `level=campaign`, a day a row), up to the
     * day after today, so the last day is covered whichever way Meta reads
     * `until`. A listing stops where Meta says its limits are near (75%,
     * `X-App-Usage`, `X-Business-Use-Case-Usage`, `X-Ad-Account-Usage`):
     * the read is then not `complete`, and archives nothing.
     */
    const read: NetworkAdapter["read"] = (reach) =>
      Effect.gen(function* () {
        const watch = usageWatch();
        const facts = yield* factsOf(reach.token, reach, watch.observe);
        const currency = facts.currency;
        const campaigns: Array<Campaign> = [];
        let complete = true;
        let after: string | null = null;
        for (let page = 0; ; page += 1) {
          if (watch.halted() || page === maxPages) {
            complete = false;
            break;
          }
          const listed = yield* on(
            reach.token,
            listAdAccountCampaigns({
              ad_account_id: actOf(reach),
              fields: ["id", "name", "status", "effective_status"],
              limit: pageSize,
              ...(after === null ? {} : { after }),
            }),
            watch.observe,
          ).pipe(Effect.flatMap(decoded(Campaigns)), Effect.mapError(readFailure));
          for (const row of listed.data) {
            campaigns.push({
              campaignId: idOf(row.id),
              name: nameText(row.name, idOf(row.id), 1024),
              status: campaignStatuses.get(row.effective_status ?? row.status ?? "") ?? "other",
            });
          }
          after = nextCursor(listed.paging);
          if (after === null) break;
        }
        const now = yield* DateTime.now;
        const until = DateTime.formatIsoDateUtc(DateTime.add(now, { days: 1 }));
        const days: Array<InsightDay> = [];
        for (const level of ["campaign", "ad"] as const) {
          let cursor: string | null = null;
          for (let page = 0; ; page += 1) {
            if (watch.halted() || page === maxInsightPages) {
              complete = false;
              break;
            }
            const listed = yield* on(
              reach.token,
              listAdAccountInsights({
                ad_account_id: actOf(reach),
                level,
                time_increment: "1",
                time_range: { since: reach.since, until },
                fields: [
                  level === "ad" ? "ad_id" : "campaign_id",
                  "spend",
                  "impressions",
                  "reach",
                  "clicks",
                  "actions",
                ],
                limit: insightPageSize,
                ...(cursor === null ? {} : { after: cursor }),
              }),
              watch.observe,
            ).pipe(Effect.flatMap(decoded(Insights)), Effect.mapError(readFailure));
            for (const row of listed.data) {
              const objectId = level === "ad" ? row.ad_id : row.campaign_id;
              const spend = minorUnitsOf(String(row.spend ?? "0"), currency);
              const impressions = countOf(row.impressions);
              const reached = countOf(row.reach);
              const clicks = countOf(row.clicks);
              // What boosting a post is for: the reactions, comments and shares Meta counts on it.
              const engaged = row.actions?.find((each) => each.action_type === "post_engagement");
              // A value that cannot be kept as written leaves its row out rather than guessed.
              if (objectId === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(row.date_start)) continue;
              if (spend === null || impressions === null || reached === null || clicks === null)
                continue;
              days.push({
                objectId: idOf(objectId),
                day: row.date_start,
                spend,
                impressions,
                reach: reached,
                clicks,
                results: engaged === undefined ? null : countOf(engaged.value),
              });
            }
            cursor = nextCursor(listed.paging);
            if (cursor === null) break;
          }
        }

        const snapshot: Snapshot = {
          campaigns,
          // A day listed twice is kept once, as last listed.
          days: [
            ...new Map(days.map((day) => [`${day.objectId}/${day.day}`, day] as const)).values(),
          ],
          complete,
        };
        return snapshot;
      });

    // --- Ad stories (creative posts for ad comment tracking) ----------------

    const AdCreativeStory = Schema.Struct({
      id: IdText,
      created_time: Schema.optionalKey(Schema.String),
      creative: Schema.optionalKey(
        Schema.Struct({
          effective_object_story_id: Schema.optionalKey(Schema.String),
          effective_instagram_media_id: Schema.optionalKey(Schema.String),
        }),
      ),
    });
    const AdCreativeStories = Schema.Struct({
      data: Schema.Array(AdCreativeStory),
      paging: Schema.optionalKey(Paging),
    });

    const storiesFromAd = (ad: typeof AdCreativeStory.Type): ReadonlyArray<AdStory> => {
      const adId = idOf(ad.id);
      const createdAt =
        ad.created_time === undefined ? null : Option.getOrNull(DateTime.make(ad.created_time));
      const creative = ad.creative;
      if (creative === undefined) return [];
      const found: Array<AdStory> = [];
      if (
        creative.effective_object_story_id !== undefined &&
        creative.effective_object_story_id.length > 0
      ) {
        const storyId = creative.effective_object_story_id;
        const pageId = storyId.includes("_") ? (storyId.split("_")[0] ?? null) : null;
        found.push({
          adId,
          platform: "facebook",
          platformAccountId: pageId !== null && pageId.length > 0 ? pageId : null,
          platformPostId: storyId,
          createdAt,
        });
      }
      if (
        creative.effective_instagram_media_id !== undefined &&
        creative.effective_instagram_media_id.length > 0
      ) {
        found.push({
          adId,
          platform: "instagram",
          platformAccountId: null,
          platformPostId: creative.effective_instagram_media_id,
          createdAt,
        });
      }
      return found;
    };

    const adStories: NonNullable<NetworkAdapter["adStories"]> = (reach) =>
      Effect.gen(function* () {
        const watch = usageWatch();
        const collected: Array<AdStory> = [];
        let after: string | null = null;
        for (let page = 0; page < maxPages; page += 1) {
          if (watch.halted()) break;
          const listed = yield* on(
            reach.token,
            listAdAccountAds({
              ad_account_id: actOf(reach),
              fields: [
                "id",
                "created_time",
                "creative{effective_object_story_id,effective_instagram_media_id}",
              ],
              limit: pageSize,
              ...(after === null ? {} : { after }),
            }),
            watch.observe,
          ).pipe(Effect.flatMap(decoded(AdCreativeStories)), Effect.mapError(readFailure));
          for (const row of listed.data) collected.push(...storiesFromAd(row));
          after = nextCursor(listed.paging);
          if (after === null) break;
        }

        return collected;
      });

    const adStory: NonNullable<NetworkAdapter["adStory"]> = (reach) =>
      on(
        reach.token,
        getAd({
          ad_id: reach.adId,
          fields: [
            "id",
            "created_time",
            "creative{effective_object_story_id,effective_instagram_media_id}",
          ],
        }),
      ).pipe(
        Effect.flatMap(decoded(AdCreativeStory)),
        Effect.mapBoth({ onFailure: readFailure, onSuccess: (ad) => storiesFromAd(ad)[0] ?? null }),
      );

    // --- The sign-in -------------------------------------------------------

    const scopes = settings.mode === "spend" ? [readScope, ...spendScopes] : [readScope];

    const tokenFor = (fields: Readonly<Record<string, string>>) =>
      getQuery(
        versioned(hosts.facebookGraph, graphVersion, "/oauth/access_token"),
        { ...fields, client_id: app.appId, client_secret: Redacted.value(app.appSecret) },
        Token,
      ).pipe(Effect.provideService(PlatformHttp, http));

    // A sign-in step that fails: Meta busy is for later; any other refusal is the code not traded.
    const signingIn = (failed: Failed) => {
      const failure = readFailure(failed);
      return failure._tag === "NetworkUnavailable"
        ? failure
        : SignInFailed.make({ reason: "codeRejected" });
    };

    /**
     * Facebook Login on Meta's main app, with the ads permissions (`ads_read`,
     * and with `spend` those that make an ad of a Page's post); Meta's
     * dialog takes no PKCE, so the challenge is not sent. The code buys a
     * user token, exchanged for a long-lived one: the connection's token.
     * The person is their app-scoped id (`/me`), which Meta's deauthorize
     * and data deletion callbacks name. Without `ads_read` granted, the
     * person refused.
     */
    const signIn: NetworkSignIn = {
      authorizationUrl: ({ state, redirectUri }) => {
        const url = versioned(hosts.facebookDialog, graphVersion, "/dialog/oauth");
        url.search = new URLSearchParams({
          // Asks again for permissions the person declined before.
          auth_type: "rerequest",
          client_id: app.appId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: scopes.join(","),
          state,
        }).toString();
        return url.href;
      },
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const short = yield* tokenFor({ code, redirect_uri: redirectUri });
          const long = yield* tokenFor({
            grant_type: "fb_exchange_token",
            fb_exchange_token: short.access_token,
          });
          const token = Redacted.make(long.access_token);
          const user = yield* on(token, getUser({ user_id: "me", fields: ["id"] })).pipe(
            Effect.flatMap(decoded(User)),
          );
          const permissions = yield* on(token, listUserPermissions({ user_id: "me" })).pipe(
            Effect.flatMap(decoded(Permissions)),
          );
          const granted = permissions.data
            .filter((each) => each.status === "granted")
            .map((each) => each.permission);
          if (!granted.includes(readScope)) return yield* SignInFailed.make({ reason: "refused" });

          return { person: idOf(user.id), token };
        }).pipe(
          Effect.mapError((failure) =>
            failure._tag === "SignInFailed" ? failure : signingIn(failure),
          ),
        ),
      accounts: (token) =>
        Effect.gen(function* () {
          const accounts: Array<ListedAccount> = [];
          let after: string | null = null;
          for (let page = 0; page < maxPages; page += 1) {
            const listed = yield* on(
              token,
              listUserAdaccounts({
                user_id: "me",
                fields: accountFields,
                limit: pageSize,
                ...(after === null ? {} : { after }),
              }),
            ).pipe(Effect.flatMap(decoded(Accounts)), Effect.mapError(readFailure));
            for (const each of listed.data) {
              // An account whose id or currency Peal cannot keep is left out.
              const account = Option.getOrUndefined(Schema.decodeUnknownOption(Account)(each));
              const currency = Schema.decodeUnknownOption(Currency)(account?.currency);
              const networkAccountId = Schema.decodeOption(NetworkAccountId)(
                `meta:${account === undefined ? "" : idOf(account.account_id)}`,
              );
              if (
                account === undefined ||
                Option.isNone(currency) ||
                Option.isNone(networkAccountId)
              )
                continue;
              accounts.push({
                networkAccountId: networkAccountId.value,
                name: nameText(account.name, `Account ${idOf(account.account_id)}`, 512),
                currency: currency.value,
                timeZone: Option.getOrNull(
                  Schema.decodeUnknownOption(TimeZone)(account.timezone_name),
                ),
                status: accountStatuses.get(account.account_status ?? -1) ?? "unknown",
              });
            }
            after = nextCursor(listed.paging);
            if (after === null) return { accounts, complete: true };
          }

          return { accounts, complete: false };
        }),
    };

    const adapter: NetworkAdapter = {
      network: "meta",
      signIn,
      describe: (reach) => factsOf(reach.token, reach),
      create,
      find,
      setRunning,
      isRunning,
      read,
      adStories,
      adStory,
      management: metaAdsManagement(on, readFailure, writeFailure),
    };
    return adapter;
  });
