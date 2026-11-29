import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { AdAccountBusy } from "./ad-account-busy.ts";
import { AdAccountNotFound } from "./ad-account-not-found.ts";
import { AdAccountSpendCapExceeded } from "./ad-account-spend-cap-exceeded.ts";
import { AdAccountUnusable } from "./ad-account-unusable.ts";
import { AdConnectionNotFound } from "./ad-connection-not-found.ts";
import { AdNetworkUnavailable } from "./ad-network-unavailable.ts";
import { AdSignInFailed } from "./ad-sign-in-failed.ts";
import { AdSpendingNotEnabled } from "./ad-spending-not-enabled.ts";
import { AdSpendingUnavailable } from "./ad-spending-unavailable.ts";
import { AdsUnavailable } from "./ads-unavailable.ts";
import { CalendarDaySchema } from "./analytics.ts";
import { Authentication } from "./authentication.ts";
import { BoostInvalid } from "./boost-invalid.ts";
import { BoostKeyReused } from "./boost-key-reused.ts";
import { BoostNotFound } from "./boost-not-found.ts";
import { BoostStateConflict } from "./boost-state-conflict.ts";
import { CeilingCurrencyMismatch } from "./ceiling-currency-mismatch.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { Int64Schema } from "./int64.ts";
import { InvalidDateRange } from "./invalid-date-range.ts";
import { PostNotPromotable } from "./post-not-promotable.ts";
import { SpendCeilingExceeded } from "./spend-ceiling-exceeded.ts";
import { UsageAllowanceReached } from "./usage-allowance-reached.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

// The server's ads context (src/ads/domain) is the source of the
// vocabularies and limits below; a test keeps the two equal.

/** The ad networks Peal reaches. */
export const AdNetworkSchema = Schema.Literals(["meta", "google"]).annotate({
  description:
    "An ad network: `meta` is Meta's, for ads on Facebook and Instagram; `google` is Google Ads, read only (campaigns and their daily numbers, no ads, no boosts). Others may join them.",
  identifier: "AdNetwork",
});

export type AdNetwork = typeof AdNetworkSchema.Type;

/** What a server offers of ads, as its operator set it. */
export const AdsModeSchema = Schema.Literals(["off", "read", "spend"]).annotate(
  {
    description:
      "What the server offers of ads: `off` nothing, `read` connecting ad accounts and reading their campaigns and numbers, `spend` boosting too.",
    identifier: "AdsMode",
  }
);

/** The youngest and oldest ages a boost may name; 65 is "65 and over". */
export const minBoostAge = 18;
export const maxBoostAge = 65;

/** The most countries one boost targets. */
export const maxBoostCountries = 25;

/** The longest run of a boost, in days, and how far ahead it may start. */
export const maxBoostRunDays = 90;
export const maxBoostStartAheadDays = 30;

/** The longest text naming who benefits from an ad, or who pays for it. */
export const maxBoostPartyLength = 512;

/** The largest amount Peal keeps, in minor units. */
export const maxAdAmount = 1_000_000_000_000;

/** The most ad accounts one request connects. */
export const maxAdAccountsPerRequest = 25;

/** How many days of an ad's numbers are kept: 13 months. */
export const adInsightRetentionDays = 396;

/**
 * The share over a daily budget an ad network may spend on one day, which
 * Peal counts when it says what a daily budget commits: Meta spends up to
 * 175% of a daily budget in a day.
 */
export const dailyOverspendPercent = 75;

/**
 * The most a daily budget costs in a calendar week, Sunday to Saturday, in
 * days of it: Meta spends at most 7 times a daily budget in a week.
 */
export const weeklySpendLimitDays = 7;

const CurrencySchema = Schema.String.check(
  Schema.isPattern(/^[A-Z]{3}$/u, {
    expected: "a currency as three capital letters, such as EUR",
  })
).annotate({
  description: "An ISO 4217 currency code, in capitals: `EUR`, `USD`.",
});

const AmountSchema = Int64Schema.check(
  Schema.isBetween({ maximum: maxAdAmount, minimum: 0 })
).annotate({
  description:
    "An amount in the currency's minor units, as the ad network counts them: cents for EUR and USD, yen for JPY. Divide by 10 to the power of the account's `minorUnitDigits` to show it.",
});

const minorUnitDigitsDescription =
  "How many decimal digits the account's currency has below its unit, as its network counts them: 2 for most currencies, 0 for those without a minor unit. Divide an amount by 10 to this power to show it.";

export const AdMoneySchema = Schema.Struct({
  amount: AmountSchema.annotateKey({
    description:
      "The amount, a whole number of the currency's minor units: cents for EUR and USD.",
  }),
  currency: CurrencySchema.annotateKey({
    description: "The amount's currency, an ISO 4217 code in capitals.",
  }),
}).annotate({
  description:
    "An amount of money: a whole number of the currency's minor units, and its currency.",
  identifier: "AdMoney",
});

export type AdMoney = typeof AdMoneySchema.Type;

export const AdAccountStatusSchema = Schema.Literals([
  "active",
  "inGracePeriod",
  "unsettled",
  "pendingReview",
  "disabled",
  "closed",
  "unknown",
]).annotate({
  description:
    "Where an ad account stands at its network: `active` can run ads; `inGracePeriod` still runs, with a payment to settle; `unsettled` has a failed payment; `pendingReview` is being checked; `disabled` was turned off by the network; `closed`; `unknown` is a status Peal does not know yet. Only `active` takes a new boost.",
  identifier: "AdAccountStatus",
});

export const AdAccessSchema = Schema.Literals([
  "working",
  "reconnectNeeded",
]).annotate({
  description:
    "Whether Peal's reads of the ad network work: `reconnectNeeded` once the network refused the sign-in's token, until its person signs in again.",
  identifier: "AdAccess",
});

export const AdConnectionSchema = Schema.Struct({
  access: AdAccessSchema.annotateKey({
    description: "Whether the network still takes the sign-in.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the sign-in was created, in UTC (ISO 8601).",
  }),
  expiresAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the network said the sign-in ends, in UTC (ISO 8601); null when it gave no end.",
  }),
  grantedBy: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The user id of the member who signed in; null once their account is closed.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The sign-in's id.",
  }),
  maySpend: Schema.Boolean.annotateKey({
    description:
      "Whether the person allowed what making and running ads takes, on a server that offers spending. Always false on Google Ads, which Peal only reads.",
  }),
  network: AdNetworkSchema.annotateKey({
    description: "The ad network signed in to.",
  }),
}).annotate({
  description:
    "A member's sign-in to an ad network, through which Peal reads the ad accounts it reaches. Its token is never answered.",
  identifier: "AdConnection",
});

export type AdConnection = typeof AdConnectionSchema.Type;

export const AdAccountUnsupportedSchema = Schema.Literal(
  "timeZoneUnknown"
).annotate({
  description:
    "Why Peal cannot connect an ad account: `timeZoneUnknown`, the network gave a time zone Peal does not know. Others may join it.",
  identifier: "AdAccountUnsupported",
});

export const ReachableAdAccountSchema = Schema.Struct({
  connected: Schema.Boolean.annotateKey({
    description: "Whether the workspace already connects the account.",
  }),
  currency: CurrencySchema.annotateKey({
    description: "The account's currency, an ISO 4217 code in capitals.",
  }),
  externalId: Schema.String.annotateKey({
    description:
      "The account's id at its network, which `connectAccounts` takes in `externalIds`.",
  }),
  name: Schema.String.annotateKey({
    description: "The account's name at its network.",
  }),
  spendCap: Schema.NullOr(AmountSchema).annotateKey({
    description:
      "The account's own spending cap at its network, in its currency's minor units; null when it has none.",
  }),
  status: AdAccountStatusSchema.annotateKey({
    description: "Where the account stands at its network.",
  }),
  timeZone: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The account's time zone, an IANA name such as Europe/Paris; null when the network gave one Peal does not know.",
  }),
  unsupported: Schema.NullOr(AdAccountUnsupportedSchema).annotateKey({
    description: "Why Peal cannot connect the account; null when it can.",
  }),
}).annotate({
  description:
    "An ad account a sign-in reaches at its network, before the workspace connects it.",
  identifier: "ReachableAdAccount",
});

export type ReachableAdAccount = typeof ReachableAdAccountSchema.Type;

export const AdAccountCapabilitiesSchema = Schema.Struct({
  ads: Schema.Boolean.annotateKey({
    description:
      "Whether the account's ads are listed. False where the network's numbers are read by campaign (Google Ads): `listAds` answers none.",
  }),
  boosts: Schema.Boolean.annotateKey({
    description:
      "Whether posts may be boosted on the account and its spending turned on. False on a network Peal only reads (Google Ads), whatever the server offers.",
  }),
  reach: Schema.Boolean.annotateKey({
    description:
      "Whether the account's numbers carry reach. Where they do not, `reach` reads 0.",
  }),
  results: Schema.Boolean.annotateKey({
    description:
      "Whether the account's numbers carry results. Where they do not, `results` is null.",
  }),
}).annotate({
  description:
    "What Peal reads and does on an ad account, as its network allows: a client hides what is false (the ads list, boosting and spending, reach, results).",
  identifier: "AdAccountCapabilities",
});

export type AdAccountCapabilities = typeof AdAccountCapabilitiesSchema.Type;

export const AdAccountSchema = Schema.Struct({
  access: AdAccessSchema.annotateKey({
    description:
      "Whether Peal's reads of the account work through its sign-in.",
  }),
  amountSpent: Schema.NullOr(AmountSchema).annotateKey({
    description:
      "What the account spent against its own spending cap, in its currency's minor units, as last read; null where the network gives none (Google Ads).",
  }),
  capabilities: Schema.optionalKey(AdAccountCapabilitiesSchema).annotateKey({
    description:
      "What Peal reads and does on the account, as its network allows. Older servers leave it out: they knew only Meta, which allows all of it.",
  }),
  connectedAt: InstantSchema.annotateKey({
    description:
      "When the account was connected to the workspace, in UTC (ISO 8601).",
  }),
  connectionId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the sign-in the account is read through, as `listConnections` answers it.",
  }),
  currency: CurrencySchema.annotateKey({
    description:
      "The account's currency, an ISO 4217 code in capitals. Every amount of the account is in it.",
  }),
  externalId: Schema.String.annotateKey({
    description: "The account's id at its network.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The ad account's id in Peal.",
  }),
  minorUnitDigits: Schema.Literals([0, 2]).annotateKey({
    description: minorUnitDigitsDescription,
  }),
  monthlyCeiling: Schema.NullOr(AmountSchema).annotateKey({
    description:
      "The most the account's boosts made through Peal may commit in one calendar month of its time zone, in its currency's minor units; null while spending is off.",
  }),
  name: Schema.String.annotateKey({
    description: "The account's name at its network.",
  }),
  network: AdNetworkSchema.annotateKey({
    description: "The account's ad network.",
  }),
  newAdsUntrackedUntil: Schema.optionalKey(
    Schema.NullOr(InstantSchema)
  ).annotateKey({
    description:
      "On a server that bills, once the billing account used the managed ads its month allows: until when the account's new ads are not tracked, the first of next month in UTC (ISO 8601). Their numbers are not read; ads already counted, and those of boosts made through Peal, keep updating. Null while new ads are tracked. Older servers leave it out.",
  }),
  reachedThrough: Schema.optionalKey(Schema.NullOr(Schema.String)).annotateKey({
    description:
      "On Google Ads, the id of the manager account the account is read through, in digits; null when it is reached directly, and on Meta. Older servers leave it out.",
  }),
  spendCap: Schema.NullOr(AmountSchema).annotateKey({
    description:
      "The account's own spending cap at its network, in its currency's minor units; null when it has none.",
  }),
  spendingEnabled: Schema.Boolean.annotateKey({
    description:
      "Whether an owner allowed the account to spend through Peal (`setSpending`).",
  }),
  status: AdAccountStatusSchema.annotateKey({
    description: "Where the account stands at its network.",
  }),
  syncedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the account's campaigns and numbers were last read whole, in UTC (ISO 8601): every hour on Meta, every six hours on Google Ads. Null until the first whole read.",
  }),
  timeZone: Schema.String.annotateKey({
    description:
      "The account's time zone, an IANA name such as Europe/Paris. Its calendar days, weeks and months run in it.",
  }),
  unreachableSince: Schema.optionalKey(
    Schema.NullOr(InstantSchema)
  ).annotateKey({
    description:
      "Since when no way reaches the account at its network, in UTC (ISO 8601): the manager it was read through no longer holds it, and the sign-in reaches it no other way. Its reads are put off, and what was read of it is kept. Null while it is read. Older servers leave it out.",
  }),
}).annotate({
  description:
    "An ad account connected to the workspace, with what Peal last read of it and whether it may spend through Peal. Its amounts are in its currency's minor units.",
  identifier: "AdAccount",
});

export type AdAccount = typeof AdAccountSchema.Type;

export const AdSpendingSchema = Schema.Struct({
  account: AdAccountSchema.annotateKey({ description: "The ad account." }),
  committedThisMonth: AmountSchema.annotateKey({
    description:
      "What the account's boosts made through Peal commit in the current calendar month of its time zone, in its currency's minor units. Above `monthlyCeiling` when the ceiling was lowered under running boosts.",
  }),
}).annotate({
  description:
    "An ad account with what its boosts made through Peal commit this month, against its monthly ceiling.",
  identifier: "AdSpending",
});

export type AdSpending = typeof AdSpendingSchema.Type;

export const AdSpendingDecisionSchema = Schema.Struct({
  enabled: Schema.Boolean.annotateKey({
    description: "Whether the account may spend through Peal.",
  }),
  monthlyCeiling: Schema.optionalKey(AdMoneySchema).annotateKey({
    description:
      "The most the account's boosts may commit in one calendar month of its time zone: `amount` in minor units, and `currency`, which must be the account's. Required to turn spending on.",
  }),
}).annotate({
  description:
    "What an owner decides of an ad account's spending through Peal: whether it may spend, and its monthly ceiling.",
  identifier: "AdSpendingDecision",
});

export const AdObjectStatusSchema = Schema.Literals([
  "active",
  "paused",
  "inReview",
  "rejected",
  "withIssues",
  "archived",
  "deleted",
  "unknown",
]).annotate({
  description:
    "Whether a campaign or an ad runs, in Peal's words, whatever its network calls it (`rawStatus` keeps the network's): `active`; `paused`, itself or by what holds it; `inReview`; `rejected` by the network; `withIssues`, until something is fixed; `archived` or `deleted`, kept for their numbers; `unknown`.",
  identifier: "AdObjectStatus",
});

export const CampaignObjectiveSchema = Schema.Literals([
  "awareness",
  "traffic",
  "engagement",
  "leads",
  "appPromotion",
  "sales",
  "other",
]).annotate({
  description:
    "What a campaign is for, in Peal's words whatever its network calls it: `awareness`, `traffic`, `engagement`, `leads`, `appPromotion` or `sales`, and `other` for the rest.",
  identifier: "CampaignObjective",
});

export const PaidTotalsSchema = Schema.Struct({
  clicks: Int64Schema.annotateKey({
    description: "Clicks on the ads, as the network counts them.",
  }),
  impressions: Int64Schema.annotateKey({
    description: "How many times the ads were shown.",
  }),
  reach: Int64Schema.annotateKey({
    description:
      "The sum of each day's reach, the people who saw the ads that day: someone seen on several days counts on each. 0 where the account's `capabilities.reach` is false.",
  }),
  results: Schema.NullOr(Int64Schema).annotateKey({
    description:
      "Reactions, comments and shares the network counts on the promoted post. Null when it reported none, which is not zero, and where the account's `capabilities.results` is false.",
  }),
  spend: AmountSchema.annotateKey({
    description:
      "What the ads spent, in the ad account's currency's minor units.",
  }),
}).annotate({
  description:
    "What some ads did over some days, as their network counted them.",
  identifier: "PaidTotals",
});

export type PaidTotals = typeof PaidTotalsSchema.Type;

export const AdCampaignSchema = Schema.Struct({
  dailyBudget: Schema.NullOr(AmountSchema).annotateKey({
    description:
      "The campaign's budget for each day, in the account's currency's minor units; null when the campaign has no daily budget of its own.",
  }),
  endsAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the campaign ends, in UTC (ISO 8601); null when it has no end.",
  }),
  externalId: Schema.String.annotateKey({
    description:
      "The campaign's id at its network, which `listAds` takes as `campaignId`.",
  }),
  kind: Schema.optionalKey(Schema.NullOr(Schema.String)).annotateKey({
    description:
      "The network's own word for the campaign's kind, where it gives one (Google Ads' channel: `SEARCH`, `PERFORMANCE_MAX`); null on Meta, whose `objective` says it. Older servers leave it out.",
  }),
  name: Schema.String.annotateKey({
    description: "The campaign's name at its network.",
  }),
  objective: CampaignObjectiveSchema.annotateKey({
    description: "What the campaign is for.",
  }),
  rawStatus: Schema.String.annotateKey({
    description: "The campaign's status, as its network writes it.",
  }),
  startsAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the campaign starts, in UTC (ISO 8601); null when the network gave no start.",
  }),
  status: AdObjectStatusSchema.annotateKey({
    description: "Whether the campaign runs, in Peal's words.",
  }),
  syncedAt: InstantSchema.annotateKey({
    description: "When Peal last read the campaign, in UTC (ISO 8601).",
  }),
  totalBudget: Schema.NullOr(AmountSchema).annotateKey({
    description:
      "The campaign's budget for its whole run, in the account's currency's minor units; null when the campaign has no total budget of its own.",
  }),
  totals: PaidTotalsSchema.annotateKey({
    description: "What the campaign did over the report's days.",
  }),
}).annotate({
  description:
    "A campaign of an ad account as last read from its network, made through Peal or not, with what it did over the report's days.",
  identifier: "AdCampaign",
});

export const AdSchema = Schema.Struct({
  adSetExternalId: Schema.String.annotateKey({
    description: "The id at the network of the ad set the ad is in.",
  }),
  campaignExternalId: Schema.String.annotateKey({
    description: "The id at the network of the ad's campaign.",
  }),
  externalId: Schema.String.annotateKey({
    description: "The ad's id at its network.",
  }),
  name: Schema.String.annotateKey({
    description: "The ad's name at its network.",
  }),
  postId: Schema.NullOr(Schema.String.annotate({ format: "uuid" })).annotateKey(
    {
      description:
        "The id of the workspace's own post the ad promotes; null when it promotes something else.",
    }
  ),
  rawStatus: Schema.String.annotateKey({
    description: "The ad's status, as its network writes it.",
  }),
  status: AdObjectStatusSchema.annotateKey({
    description: "Whether the ad runs, in Peal's words.",
  }),
  totals: PaidTotalsSchema.annotateKey({
    description: "What the ad did over the report's days.",
  }),
}).annotate({
  description:
    "An ad of an ad account as last read from its network, with what it did over the report's days.",
  identifier: "Ad",
});

const reportOf = <A, I>(rows: Schema.Codec<A, I>, rowsDescription: string) => ({
  account: AdAccountSchema.annotateKey({
    description: "The ad account the report is about.",
  }),
  from: CalendarDaySchema.annotateKey({
    description:
      "The first day the report covers, on the account's calendar (its time zone).",
  }),
  rows: Schema.Array(rows).annotateKey({ description: rowsDescription }),
  to: CalendarDaySchema.annotateKey({
    description:
      "The last day the report covers, included, on the account's calendar.",
  }),
});

export const AdCampaignReportSchema = Schema.Struct(
  reportOf(
    AdCampaignSchema,
    "The account's campaigns, a thousand at most, each with what it did over the days."
  )
).annotate({
  description:
    "An ad account's campaigns over a range of days of its calendar, with what each did.",
  identifier: "AdCampaignReport",
});

export const AdReportSchema = Schema.Struct(
  reportOf(
    AdSchema,
    "The account's ads, a thousand at most, each with what it did over the days. Empty where the account's `capabilities.ads` is false."
  )
).annotate({
  description:
    "An ad account's ads over a range of days of its calendar, with what each did.",
  identifier: "AdReport",
});

export const AdInsightDaySchema = Schema.Struct({
  day: CalendarDaySchema.annotateKey({
    description: "The day, on the account's calendar.",
  }),
  totals: PaidTotalsSchema.annotateKey({
    description:
      "What the account's ads, or its campaigns on Google Ads, did that day.",
  }),
}).annotate({
  description: "What an ad account's ads did on one day of its calendar.",
  identifier: "AdInsightDay",
});

export const AdInsightReportSchema = Schema.Struct(
  reportOf(AdInsightDaySchema, "The account's numbers, one row a day.")
).annotate({
  description:
    "What an ad account's ads did each day over a range of its calendar.",
  identifier: "AdInsightReport",
});

export const BoostBudgetSchema = Schema.Struct({
  amount: AmountSchema.check(Schema.isGreaterThan(0)).annotateKey({
    description:
      "The budget, in the ad account's currency's minor units: more than 0.",
  }),
  kind: Schema.Literals(["total", "daily"]).annotateKey({
    description: "`total` for the whole run, `daily` for each day of it.",
  }),
}).annotate({
  description:
    "A boost's budget in the ad account's minor units: `total` for its whole run, or `daily` for each day of it.",
  identifier: "BoostBudget",
});

const ageDescription = `${String(maxBoostAge)} means "${String(maxBoostAge)} and over"`;

export const BoostAudienceSchema = Schema.Struct({
  ageMax: Schema.Int.check(
    Schema.isBetween({ maximum: maxBoostAge, minimum: minBoostAge })
  ).annotateKey({
    description: `The oldest age the boost is shown to, from ${String(minBoostAge)} to ${String(maxBoostAge)}; ${ageDescription}.`,
  }),
  ageMin: Schema.Int.check(
    Schema.isBetween({ maximum: maxBoostAge, minimum: minBoostAge })
  ).annotateKey({
    description: `The youngest age the boost is shown to, from ${String(minBoostAge)} to ${String(maxBoostAge)}.`,
  }),
  countries: Schema.Array(
    Schema.String.check(
      Schema.isPattern(/^[A-Z]{2}$/u, {
        expected: "a country as two capital letters, such as FR",
      })
    )
  )
    .check(Schema.isBetweenLength(1, maxBoostCountries), Schema.isUnique())
    .annotateKey({
      description: `The countries the boost is shown in, as ISO 3166-1 alpha-2 codes in capitals (\`FR\`): 1 to ${String(maxBoostCountries)}, each once.`,
    }),
}).annotate({
  description: `Who a boost is shown to: people in some countries (ISO 3166-1 alpha-2 codes in capitals, ${maxBoostCountries} at most), between two ages (${minBoostAge} to ${maxBoostAge}, ${maxBoostAge} meaning "${maxBoostAge} and over"). Nothing finer.`,
  identifier: "BoostAudience",
});

export const SpecialAdCategorySchema = Schema.Literals([
  "none",
  "housing",
  "employment",
  "financialProductsServices",
  "issuesElectionsPolitics",
]).annotate({
  description:
    "What the advertiser declares the ad is about. Peal boosts `none` only: an ad about housing, employment, financial products and services, or social issues, elections or politics is refused, as each restricts targeting in ways Peal does not handle.",
  identifier: "SpecialAdCategory",
});

const party = Schema.String.check(
  Schema.isBetweenLength(1, maxBoostPartyLength)
);

export const NewBoostSchema = Schema.Struct({
  accountId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the ad account to spend from, as `listAccounts` answers it. An owner must have allowed it to spend.",
  }),
  audience: BoostAudienceSchema.annotateKey({
    description: "Who the boost is shown to.",
  }),
  beneficiary: Schema.optionalKey(party).annotateKey({
    description: `Who benefits from the ad, 1 to ${String(maxBoostPartyLength)} characters. Required when the audience is in the European Union.`,
  }),
  budget: BoostBudgetSchema.annotateKey({ description: "The boost's budget." }),
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the channel the post is boosted on, one it was published on: a Facebook Page, or an Instagram account connected through its Page.",
  }),
  currency: CurrencySchema.annotateKey({
    description:
      "The budget's currency, an ISO 4217 code in capitals, which must be the ad account's.",
  }),
  endsAt: InstantSchema.annotateKey({
    description: `When the run ends, in UTC (ISO 8601). Required: a boost never runs without an end, and runs ${String(maxBoostRunDays)} days at most.`,
  }),
  payer: Schema.optionalKey(party).annotateKey({
    description: `Who pays for the ad, 1 to ${String(maxBoostPartyLength)} characters. Required when the audience is in the European Union.`,
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the published post to boost.",
  }),
  specialAdCategory: SpecialAdCategorySchema.annotateKey({
    description: "What the ad is about. Only `none` is taken.",
  }),
  startsAt: Schema.optionalKey(InstantSchema).annotateKey({
    description: `When the run starts, in UTC (ISO 8601), at most ${String(maxBoostStartAheadDays)} days ahead; now when left out.`,
  }),
}).annotate({
  description:
    "A boost as asked for: which published post, on which channel and ad account, for whom, with what budget and over which days. `quoteBoost` checks one, `createBoost` makes it.",
  identifier: "NewBoost",
});

export type NewBoost = typeof NewBoostSchema.Type;

export const BoostQuoteSchema = Schema.Struct({
  capRoom: Schema.NullOr(AmountSchema).annotateKey({
    description:
      "What the account's own spending cap leaves after its boosts, in minor units; null when it has no cap.",
  }),
  ceiling: AmountSchema.annotateKey({
    description: "The account's monthly ceiling, in minor units.",
  }),
  commitment: AmountSchema.annotateKey({
    description:
      "The most the boost can cost, in minor units: what is counted against the ceiling.",
  }),
  committed: AmountSchema.annotateKey({
    description:
      "What the account's other boosts commit in the fullest calendar month the run touches, in minor units.",
  }),
  currency: CurrencySchema.annotateKey({
    description:
      "The currency of every amount here, the ad account's: an ISO 4217 code in capitals.",
  }),
  days: Schema.Int.annotateKey({
    description:
      "How many calendar days of the account's time zone the run touches.",
  }),
  endsAt: InstantSchema.annotateKey({
    description: "When the run would end, in UTC (ISO 8601).",
  }),
  minorUnitDigits: Schema.Literals([0, 2]).annotateKey({
    description: minorUnitDigitsDescription,
  }),
  startsAt: InstantSchema.annotateKey({
    description:
      "When the run would start, in UTC (ISO 8601): now when the request left it out.",
  }),
}).annotate({
  description:
    "What a boost as asked would commit at most, and the room the ad account has for it, in the account's currency's minor units. Nothing is reserved.",
  identifier: "BoostQuote",
});

export const BoostStateSchema = Schema.Literals([
  "requested",
  "active",
  "paused",
  "ended",
  "stopped",
  "failed",
  "unconfirmed",
]).annotate({
  description:
    "Where a boost stands: `requested`, accepted and being made, paused, spending nothing; `active`, running; `paused` by a member; `ended`, its end date passed; `stopped` by a member, for good; `failed`, it could not be made and nothing ran; `unconfirmed`, Peal told the network to run it and could not read back whether it does: it may be spending, its budget stays counted, and stopping it settles it.",
  identifier: "BoostState",
});

export type BoostState = typeof BoostStateSchema.Type;

export const BoostFailureReasonSchema = Schema.Literals([
  "accountUnusable",
  "accountSpendCap",
  "ceilingExceeded",
  "spendingOff",
  "currencyMismatch",
  "budgetTooLow",
  "postNotPromotable",
  "permissionMissing",
  "reconnectNeeded",
  "networkUnavailable",
  "refused",
  "spendingUnavailable",
]).annotate({
  description:
    "Why a boost failed, with nothing spent: `accountUnusable`, the ad account cannot run ads now; `accountSpendCap`, its own cap leaves too little room; `ceilingExceeded` or `spendingOff`, the ceiling was lowered or spending turned off meanwhile; `currencyMismatch`; `budgetTooLow`, under the network's minimum; `postNotPromotable`, the post was deleted or cannot be shown as an ad; `permissionMissing`, the sign-in lacks a permission; `reconnectNeeded`, the network refused the sign-in; `networkUnavailable`, the network kept refusing for now; `refused`, for a reason of the network's own (`networkCode`); `spendingUnavailable`, the server no longer offers spending.",
  identifier: "BoostFailureReason",
});

export type BoostFailureReason = typeof BoostFailureReasonSchema.Type;

export const BoostSchema = Schema.Struct({
  accountId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the ad account the boost spends from.",
  }),
  audience: BoostAudienceSchema.annotateKey({
    description: "Who the boost is shown to.",
  }),
  beneficiary: Schema.NullOr(Schema.String).annotateKey({
    description: "Who benefits from the ad; null when it was not given.",
  }),
  budget: BoostBudgetSchema.annotateKey({ description: "The boost's budget." }),
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the channel the post is boosted on.",
  }),
  committed: AmountSchema.annotateKey({
    description:
      "The most the boost can cost, in the account's currency's minor units, counted against the monthly ceiling. It only goes down: once stopped, to what the boost can have cost.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the boost was asked for, in UTC (ISO 8601).",
  }),
  currency: CurrencySchema.annotateKey({
    description:
      "The budget's currency, the ad account's: an ISO 4217 code in capitals.",
  }),
  endsAt: InstantSchema.annotateKey({
    description: "When the run ends, in UTC (ISO 8601).",
  }),
  failureReason: Schema.NullOr(BoostFailureReasonSchema).annotateKey({
    description: "Why the boost failed; null unless `state` is `failed`.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The boost's id.",
  }),
  networkCode: Schema.NullOr(Schema.String).annotateKey({
    description: "The network's own code for its refusal; null otherwise.",
  }),
  objective: Schema.Literal("engagement").annotateKey({
    description:
      "What the boost is for: `engagement`, more people reacting to the post. Others may join it.",
  }),
  payer: Schema.NullOr(Schema.String).annotateKey({
    description: "Who pays for the ad; null when it was not given.",
  }),
  platform: Schema.Literals(["facebook", "instagram"]).annotateKey({
    description:
      "Where the ad shows: `facebook` for a Facebook Page's post, `instagram` for an Instagram account's.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the boosted post.",
  }),
  startsAt: InstantSchema.annotateKey({
    description: "When the run starts, in UTC (ISO 8601).",
  }),
  state: BoostStateSchema.annotateKey({
    description: "Where the boost stands.",
  }),
  stateAt: InstantSchema.annotateKey({
    description:
      "Since when the boost has been in its `state`, in UTC (ISO 8601).",
  }),
  updatedAt: InstantSchema.annotateKey({
    description: "When the boost last changed, in UTC (ISO 8601).",
  }),
}).annotate({
  description:
    "One published post promoted as an ad on one ad account, made through Peal, with what it commits against the account's monthly ceiling.",
  identifier: "Boost",
});

export type Boost = typeof BoostSchema.Type;

export const BoostStepOutcomeSchema = Schema.Literals([
  "done",
  "refused",
  "found",
  "absent",
  "unknown",
]).annotate({
  description:
    "How a request to the ad network ended: `done`, confirmed; `refused`, the network answered that nothing changed; `found` or `absent`, its answer was lost and looking the object up found it done, or not; `unknown`, the look-up could not tell.",
  identifier: "BoostStepOutcome",
});

export const BoostStepSchema = Schema.Struct({
  finishedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the request ended, in UTC (ISO 8601); null while it is in flight.",
  }),
  networkCode: Schema.NullOr(Schema.String).annotateKey({
    description: "The network's own code for its refusal; null otherwise.",
  }),
  outcome: Schema.NullOr(BoostStepOutcomeSchema).annotateKey({
    description: "How the request ended; null while it is in flight.",
  }),
  startedAt: InstantSchema.annotateKey({
    description: "When Peal sent the request, in UTC (ISO 8601).",
  }),
  step: Schema.Literals([
    "createCampaign",
    "createAdSet",
    "createAd",
    "activateAd",
    "activateAdSet",
    "activateCampaign",
    "pause",
    "resume",
  ]).annotateKey({
    description:
      "What the request did: make the campaign, its ad set or its ad, each paused (`createCampaign`, `createAdSet`, `createAd`); turn the ad, the ad set or the campaign on (`activateAd`, `activateAdSet`, `activateCampaign`, the one request that spends); or `pause` or `resume` the boost.",
  }),
}).annotate({
  description:
    "A request Peal sent the ad network for a boost, from the boost's journal.",
  identifier: "BoostStep",
});

export const BoostDetailSchema = Schema.Struct({
  boost: BoostSchema.annotateKey({ description: "The boost." }),
  steps: Schema.Array(BoostStepSchema).annotateKey({
    description: "The requests Peal sent the network for it, oldest first.",
  }),
}).annotate({
  description:
    "A boost with the journal of the requests Peal sent the ad network for it.",
  identifier: "BoostDetail",
});

export const BoostPageSchema = Schema.Struct({
  boosts: Schema.Array(BoostSchema).annotateKey({
    description: "The page's boosts, newest first, 50 at most.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description: "Pass it as `cursor` for the next page; null on the last one.",
  }),
}).annotate({
  description: "A page of the workspace's boosts.",
  identifier: "BoostPage",
});

const organicCount = (what: string) =>
  Schema.NullOr(Schema.Int).annotateKey({
    description: `${what}, as last read; null where the platform tells none, which is not zero.`,
  });

export const OrganicCountsSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the channel the post went out on.",
  }),
  impressions: organicCount("How many times the post was shown"),
  likes: organicCount("The post's likes"),
  readAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When analytics last read the counts, in UTC (ISO 8601). Null before the first read, or where the platform's counts are not read: the counts are then null too.",
  }),
  replies: organicCount("The post's replies"),
  reposts: organicCount("The post's reposts"),
}).annotate({
  description:
    "A post's organic counts on one channel, as analytics last read them.",
  identifier: "OrganicCounts",
});

export const PostAdPerformanceSchema = Schema.Struct({
  boosts: Schema.Array(BoostSchema).annotateKey({
    description: "The post's boosts made through Peal.",
  }),
  organic: Schema.Array(OrganicCountsSchema).annotateKey({
    description:
      "The post's organic counts, one entry per channel it went out on. Empty for someone who may not read analytics.",
  }),
  paid: Schema.Array(
    Schema.Struct({
      account: AdAccountSchema.annotateKey({
        description: "The ad account the ads are on.",
      }),
      ads: Schema.Int.annotateKey({
        description: "How many of the account's ads promote the post.",
      }),
      totals: PaidTotalsSchema.annotateKey({
        description: "What those ads did, in the account's currency.",
      }),
    })
  ).annotateKey({
    description:
      "What the ads that promote the post did, one entry per ad account, as amounts of different currencies never add.",
  }),
}).annotate({
  description:
    "A published post's organic counts and paid numbers side by side, never summed: paid numbers are part of what a platform counts on the post.",
  identifier: "PostAdPerformance",
});

export const AdAuditActionSchema = Schema.Literals([
  "accountConnected",
  "accountDisconnected",
  "spendingEnabled",
  "spendingDisabled",
  "ceilingChanged",
  "boostRequested",
  "boostStarted",
  "boostUnconfirmed",
  "boostFailed",
  "boostPaused",
  "boostResumed",
  "boostStopped",
  "boostEnded",
]).annotate({
  description:
    "What an audit entry records: an ad account connected or disconnected, its spending turned on or off, its monthly ceiling changed, or a boost asked for (`boostRequested`), started, left unconfirmed, failed, paused, resumed, stopped or ended.",
  identifier: "AdAuditAction",
});

export const AdAuditEntrySchema = Schema.Struct({
  accountId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the ad account the entry is about; null when it is about none.",
  }),
  action: AdAuditActionSchema.annotateKey({
    description: "What happened.",
  }),
  amounts: Schema.Record(Schema.String, Int64Schema).annotateKey({
    description:
      "The amounts the entry records, by name (`ceiling`, `previousCeiling`, `budget`, `committed`), in the minor units of `currency`.",
  }),
  at: InstantSchema.annotateKey({
    description: "When it happened, in UTC (ISO 8601).",
  }),
  boostId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the boost the entry is about; null when it is about none.",
  }),
  by: Schema.NullOr(
    Schema.Struct({
      id: Schema.String.annotate({ format: "uuid" }).annotateKey({
        description: "The id of the user or of the API key.",
      }),
      kind: Schema.Literals(["user", "apiKey"]).annotateKey({
        description: "`user` for a member, `apiKey` for an API key.",
      }),
      viaClient: Schema.NullOr(Schema.String).annotateKey({
        description:
          "The client id of the application that acted for the member, when one did; null otherwise.",
      }),
    })
  ).annotateKey({
    description:
      "Who did it: a member, or an API key. Null for what Peal's own jobs found (a start confirmed, an end, a failure), and once the member's account is closed.",
  }),
  currency: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The currency of `amounts`, an ISO 4217 code in capitals; null when the entry gives none.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The entry's id.",
  }),
}).annotate({
  description:
    "A line of the ads audit trail: a decision about spending or a change to a boost, with who made it and the amounts.",
  identifier: "AdAuditEntry",
});

export const AdAuditPageSchema = Schema.Struct({
  entries: Schema.Array(AdAuditEntrySchema).annotateKey({
    description: "The page's entries, newest first, 100 at most.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description: "Pass it as `cursor` for the next page; null on the last one.",
  }),
}).annotate({
  description: "A page of the ads audit trail.",
  identifier: "AdAuditPage",
});

export const AdsStatusSchema = Schema.Struct({
  mode: AdsModeSchema.annotateKey({
    description: "What the server offers of ads.",
  }),
  networks: Schema.Array(AdNetworkSchema).annotateKey({
    description: "The ad networks the server reaches.",
  }),
}).annotate({
  description: "What this server offers of ads, and on which networks.",
  identifier: "AdsStatus",
});

export const AdSignInSchema = Schema.Struct({
  authorizationUrl: Schema.String.annotate({ format: "uri" }).annotateKey({
    description: "The network's page to send the member's browser to.",
  }),
}).annotate({
  description:
    "A sign-in to an ad network, started: the network's page where the member allows Peal.",
  identifier: "AdSignIn",
});

export const AdSignInCallbackSchema = Schema.Struct({
  code: Schema.optionalKey(Schema.String).annotateKey({
    description:
      "The `code` the network's page sent back, when the person allowed Peal.",
  }),
  error: Schema.optionalKey(Schema.String).annotateKey({
    description:
      "The `error` the network's page sent back, when the person refused or the sign-in failed.",
  }),
  state: Schema.String.annotateKey({
    description: "The `state` the network's page sent back.",
  }),
}).annotate({
  description:
    "What the network's sign-in page sent back to the redirect address, passed on as it came.",
  identifier: "AdSignInCallback",
});

export const AdSignInResultSchema = Schema.Struct({
  accounts: Schema.Array(ReachableAdAccountSchema).annotateKey({
    description: "The ad accounts the sign-in reaches. None is connected yet.",
  }),
  connection: AdConnectionSchema.annotateKey({
    description: "The sign-in.",
  }),
}).annotate({
  description:
    "A sign-in to an ad network, completed, and the ad accounts it reaches.",
  identifier: "AdSignInResult",
});

export const AdAccountsToConnectSchema = Schema.Struct({
  externalIds: Schema.Array(Schema.String)
    .check(Schema.isBetweenLength(1, maxAdAccountsPerRequest))
    .annotateKey({
      description: `The ids at the network of the accounts to connect, as \`reachableAccounts\` answers them (\`externalId\`): 1 to ${String(maxAdAccountsPerRequest)}.`,
    }),
}).annotate({
  description: "The ad accounts of a sign-in to connect.",
  identifier: "AdAccountsToConnect",
});

const account = {
  accountId: Schema.String.annotate({
    description: "The ad account's id in Peal, as `listAccounts` answers it.",
    format: "uuid",
  }),
};

const connection = {
  connectionId: Schema.String.annotate({
    description: "The sign-in's id, as `listConnections` answers it.",
    format: "uuid",
  }),
};

const boost = {
  boostId: Schema.String.annotate({
    description: "The boost's id, as `listBoosts` answers it.",
    format: "uuid",
  }),
};

const network = {
  network: AdNetworkSchema.annotateKey({
    description: "The ad network to sign in to.",
  }),
};

const days = {
  from: Schema.optionalKey(CalendarDaySchema).annotateKey({
    description:
      "The first day, YYYY-MM-DD on the account's calendar. With `to`, at most 366 days, both included; the last 30 days when left out.",
  }),
  to: Schema.optionalKey(CalendarDaySchema).annotateKey({
    description:
      "The last day, YYYY-MM-DD on the account's calendar, included.",
  }),
};

const cursor = Schema.optionalKey(
  Schema.String.annotate({
    description: "The `nextCursor` of the page before, for the next page.",
  })
);

const rangeNote =
  "over the days `from` to `to` of the account's calendar, both included and at most 366 days: the last 30 when left out";

const controlErrors = [
  Forbidden,
  BoostNotFound,
  BoostStateConflict,
  AdAccountUnusable,
  AdNetworkUnavailable,
] as const;

/**
 * Ads: connecting ad accounts, reading their campaigns and numbers, and
 * boosting a published post. Off unless the server's operator turned ads
 * on. Everything that spends is the owners' and admins' (ads:spend),
 * within a monthly ceiling an owner set, and is never done by staff acting
 * as a member; an OAuth client needs the scopes workspace:publish and
 * workspace:ads for it.
 */
export class AdsApi extends HttpApiGroup.make("ads")
  .add(
    HttpApiEndpoint.get("status", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: AdsStatusSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Says what this server offers of ads (`off`, `read` or `spend`) and on which networks. Needs ads:read.",
        externalDocs: docsLink("/developers/ads", "Ads through the API"),
        summary: "Get what the server offers of ads",
      })
    ),
    HttpApiEndpoint.get("listConnections", "/connections", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(AdConnectionSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's sign-ins to ad networks, oldest first: who signed in, whether the network still takes the sign-in, and whether it may run ads. Never a token. Needs ads:read.",
        externalDocs: docsLink(
          "/guides/engage/ads#connect",
          "Ads: connect ad accounts"
        ),
        summary: "List ad network sign-ins",
      })
    ),
    HttpApiEndpoint.post("connect", "/connections/:network", {
      error: [Forbidden, AdsUnavailable],
      headers: workspaceHeaders,
      params: network,
      success: AdSignInSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Starts a sign-in to an ad network and answers the page to send the member's browser to. The sign-in asks for reading only on a server that offers no spending. Only a person does this, signed in to Peal in their own session, who manages ad accounts (ads:manage): never an API key, an application or staff acting as them.",
        externalDocs: docsLink(
          "/guides/engage/ads#connect",
          "Ads: connect ad accounts"
        ),
        summary: "Start an ad network sign-in",
      })
    ),
    HttpApiEndpoint.post("completeConnect", "/connections/:network/callback", {
      error: [Forbidden, AdsUnavailable, AdSignInFailed, AdNetworkUnavailable],
      headers: workspaceHeaders,
      params: network,
      payload: AdSignInCallbackSchema,
      success: AdSignInResultSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Completes a sign-in with what the network's page sent back, and answers the ad accounts it reaches. Nothing is connected yet: `connectAccounts` connects those chosen. A sign-in is completed once, within 15 minutes, by who started it. Needs ads:manage, in person.",
        externalDocs: docsLink(
          "/guides/engage/ads#connect",
          "Ads: connect ad accounts"
        ),
        summary: "Complete an ad network sign-in",
      })
    ),
    HttpApiEndpoint.get(
      "reachableAccounts",
      "/connections/:connectionId/accounts",
      {
        error: [
          Forbidden,
          AdsUnavailable,
          AdConnectionNotFound,
          AdNetworkUnavailable,
        ],
        headers: workspaceHeaders,
        params: connection,
        success: Schema.Array(ReachableAdAccountSchema),
      }
    ).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the ad accounts a sign-in reaches now, as the network gives them: currency, time zone, status and spend cap, and whether the workspace already connects each. Only who signed in reads it (ads:manage, in person).",
        externalDocs: docsLink(
          "/guides/engage/ads#connect",
          "Ads: connect ad accounts"
        ),
        summary: "List the ad accounts a sign-in reaches",
      })
    ),
    HttpApiEndpoint.post(
      "connectAccounts",
      "/connections/:connectionId/accounts",
      {
        error: [
          Forbidden,
          AdsUnavailable,
          AdConnectionNotFound,
          AdAccountNotFound,
          AdNetworkUnavailable,
        ],
        headers: workspaceHeaders,
        params: connection,
        payload: AdAccountsToConnectSchema,
        success: Schema.Array(AdAccountSchema),
      }
    ).annotateMerge(
      OpenApi.annotations({
        description: `Connects some of the ad accounts a sign-in reaches, ${maxAdAccountsPerRequest} at most, by the ids the network gives them. The network is asked again which accounts the sign-in reaches: one it does not reach is \`AdAccountNotFound\`, and nothing is connected. An account connected before stays as it is. Spending is off on every new account until an owner turns it on. Only who signed in does this (ads:manage, in person).`,
        externalDocs: docsLink(
          "/guides/engage/ads#connect",
          "Ads: connect ad accounts"
        ),
        summary: "Connect ad accounts",
      })
    ),
    HttpApiEndpoint.delete("disconnect", "/connections/:connectionId", {
      error: [Forbidden, AdConnectionNotFound, AdAccountBusy],
      headers: workspaceHeaders,
      params: connection,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Removes a sign-in, its token, the ad accounts it connects and what was read of them; their boosts' records stay with the workspace, and what they committed still counts once the same account is connected again. Refused while one of their boosts runs, may run, is paused or is being made (`AdAccountBusy`): stop them first. What runs at the network that Peal did not make is left as it is. Needs ads:manage.",
        externalDocs: docsLink(
          "/guides/engage/ads#disconnect",
          "Ads: disconnect"
        ),
        summary: "Remove an ad network sign-in",
      })
    ),
    HttpApiEndpoint.get("listAccounts", "/accounts", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(AdAccountSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's connected ad accounts, oldest first, with whether each may spend through Peal and its monthly ceiling. Needs ads:read.",
        externalDocs: docsLink(
          "/guides/engage/ads#reading",
          "Ads: what Peal reads"
        ),
        summary: "List ad accounts",
      })
    ),
    HttpApiEndpoint.get("getAccount", "/accounts/:accountId", {
      error: [Forbidden, AdAccountNotFound],
      headers: workspaceHeaders,
      params: account,
      success: AdSpendingSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Shows an ad account with what its boosts made through Peal commit in the current calendar month of its time zone. Needs ads:read.",
        externalDocs: docsLink(
          "/guides/engage/boosts#ceiling",
          "Boost a post: the monthly ceiling"
        ),
        summary: "Get an ad account and its spending",
      })
    ),
    HttpApiEndpoint.delete("removeAccount", "/accounts/:accountId", {
      error: [Forbidden, AdAccountNotFound, AdAccountBusy],
      headers: workspaceHeaders,
      params: account,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Disconnects an ad account: what was read of it goes with it, and its boosts' records stay with the workspace, so what they committed still counts against the ceiling once the same account is connected again. Refused while one of its boosts runs, may run, is paused or is being made (`AdAccountBusy`), as a paused campaign may run again. Needs ads:manage.",
        externalDocs: docsLink(
          "/guides/engage/ads#disconnect",
          "Ads: disconnect"
        ),
        summary: "Disconnect an ad account",
      })
    ),
    HttpApiEndpoint.put("setSpending", "/accounts/:accountId/spending", {
      error: [
        Forbidden,
        AdAccountNotFound,
        AdSpendingUnavailable,
        CeilingCurrencyMismatch,
        AdAccountBusy,
      ],
      headers: workspaceHeaders,
      params: account,
      payload: AdSpendingDecisionSchema,
      success: AdSpendingSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Decides whether an ad account may spend through Peal, and how much: `enabled` with a `monthlyCeiling` in the account's currency, the most its boosts may commit in one calendar month of its time zone. A ceiling may always be lowered, under running boosts too: they run on, and nothing new starts or resumes until there is room. Turning spending off is refused while a boost runs or may run (`AdAccountBusy`). Turning it on is refused (`AdSpendingUnavailable`) on a server that offers no spending, and on an account whose `capabilities.boosts` is false (Google Ads, which Peal only reads). Only an owner does this, signed in to Peal in their own session (ads:authorize): never an admin, an API key, an application or staff acting as an owner. Peal never turns spending on or raises a ceiling on its own.",
        externalDocs: docsLink(
          "/guides/engage/boosts#ceiling",
          "Boost a post: the monthly ceiling"
        ),
        summary: "Allow an ad account to spend, with a monthly ceiling",
      })
    ),
    HttpApiEndpoint.get("listCampaigns", "/accounts/:accountId/campaigns", {
      error: [Forbidden, AdAccountNotFound, InvalidDateRange],
      headers: workspaceHeaders,
      params: account,
      query: days,
      success: AdCampaignReportSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists an ad account's campaigns as last read from its network (every hour on Meta, every six hours on Google Ads), those made outside Peal included, with what they did ${rangeNote}: their ads' days, or their own on Google Ads, whose \`reach\` reads 0 and \`results\` null. A thousand at most. Needs ads:read.`,
        externalDocs: docsLink(
          "/guides/engage/ads#reading",
          "Ads: what Peal reads"
        ),
        summary: "List an ad account's campaigns",
      })
    ),
    HttpApiEndpoint.get("listAds", "/accounts/:accountId/ads", {
      error: [Forbidden, AdAccountNotFound, InvalidDateRange],
      headers: workspaceHeaders,
      params: account,
      query: {
        ...days,
        campaignId: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "Only the ads of this campaign: its id at the network, as `listCampaigns` answers it (`externalId`).",
          })
        ),
      },
      success: AdReportSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists an ad account's ads as last read, those of one campaign with \`campaignId\` (the network's id), each with the workspace's own post it promotes when it is one, and what it did ${rangeNote}. A thousand at most. An account whose \`capabilities.ads\` is false (Google Ads, read by campaign) answers none. Needs ads:read.`,
        externalDocs: docsLink(
          "/guides/engage/ads#reading",
          "Ads: what Peal reads"
        ),
        summary: "List an ad account's ads",
      })
    ),
    HttpApiEndpoint.get("listInsights", "/accounts/:accountId/insights", {
      error: [Forbidden, AdAccountNotFound, InvalidDateRange],
      headers: workspaceHeaders,
      params: account,
      query: days,
      success: AdInsightReportSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Sums what an ad account's ads, or its campaigns on Google Ads, did each day: spend, impressions, reach, clicks and results, ${rangeNote}. A day is kept ${adInsightRetentionDays} days. Where \`capabilities.reach\` or \`capabilities.results\` is false, \`reach\` reads 0 and \`results\` null. Needs ads:read.`,
        externalDocs: docsLink(
          "/guides/engage/ads#reading",
          "Ads: what Peal reads"
        ),
        summary: "Get an ad account's daily numbers",
      })
    ),
    HttpApiEndpoint.get("postPerformance", "/posts/:postId", {
      error: Forbidden,
      headers: workspaceHeaders,
      params: {
        postId: Schema.String.annotate({
          description: "The published post's id.",
          format: "uuid",
        }),
      },
      success: PostAdPerformanceSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Shows a published post's organic counts on each channel beside what the ads that promote it did, by ad account, and its boosts. Paid numbers are part of what a platform counts on the post: the two are shown side by side, never summed. The organic side is empty for someone who may not read analytics. Needs ads:read.",
        externalDocs: docsLink(
          "/guides/engage/ads#post-performance",
          "Ads: organic and paid for a post"
        ),
        summary: "Get a post's organic and paid numbers",
      })
    ),
    HttpApiEndpoint.post("quoteBoost", "/boosts/quote", {
      error: [
        Forbidden,
        AdSpendingUnavailable,
        AdAccountNotFound,
        AdAccountUnusable,
        AdSpendingNotEnabled,
        PostNotPromotable,
        BoostInvalid,
        SpendCeilingExceeded,
        AdAccountSpendCapExceeded,
      ],
      headers: workspaceHeaders,

      payload: NewBoostSchema,
      success: BoostQuoteSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Checks a boost as \`createBoost\` would, and says what it would commit and the room it has, without reserving or sending anything: show it before the last step. A total budget commits its amount; a daily budget commits, for each calendar week of the account's zone (Sunday to Saturday) the run touches, its amount and ${dailyOverspendPercent}% more for each day of the run in that week, which the network may spend on any day, and never more than ${weeklySpendLimitDays} times its amount, the most the network spends in a week. Needs ads:spend.`,
        externalDocs: docsLink(
          "/developers/ads#api-boost",
          "Ads through the API: quote, then boost"
        ),
        summary: "Check a boost and what it would commit",
      })
    ),
    HttpApiEndpoint.post("createBoost", "/boosts", {
      error: [
        Forbidden,
        AdSpendingUnavailable,
        AdAccountNotFound,
        AdAccountUnusable,
        AdSpendingNotEnabled,
        PostNotPromotable,
        BoostInvalid,
        SpendCeilingExceeded,
        AdAccountSpendCapExceeded,
        BoostKeyReused,
        UsageAllowanceReached,
      ],
      headers: {
        ...workspaceHeaders,
        "idempotency-key": Schema.String.check(
          Schema.isBetweenLength(1, 255)
        ).annotate({
          description:
            "A key of 1 to 255 characters you choose for this boost. The same key with the same request answers the boost it made, and never makes another.",
        }),
      },

      payload: NewBoostSchema,
      success: BoostSchema.pipe(HttpApiSchema.status(202)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `**Spends money.** Boosts a post the workspace published on a Facebook Page, or on an Instagram account connected through its Page, as an ad on Meta: it spends up to the budget, from the ad account's payment method, until \`endsAt\`. The \`Idempotency-Key\` header is required: the same key with the same request answers the boost it made, and never makes another. The boost is accepted as \`requested\`, its budget counted against the ceiling, and made in the background, paused, then run; read it to see how that ended. It is refused, with nothing reserved or sent, when the server offers no spending, no owner allowed the account to spend, the account or its sign-in cannot run ads (as on an account whose \`capabilities.boosts\` is false, Google Ads: \`AdAccountUnusable\`), the post cannot be boosted, the boost breaks Peal's rules (an end date within ${maxBoostRunDays} days is required), or the monthly ceiling or the account's own spend cap has no room. On a server that bills, it is refused the same way while the billing account, without a payment method, used the managed ads its month includes (UsageAllowanceReached \`paymentMethodRequired\`); running boosts are never touched. Needs ads:spend; never staff acting as a member.`,
        externalDocs: docsLink(
          "/developers/ads#api-boost",
          "Ads through the API: quote, then boost"
        ),
        summary: "Boost a published post",
      })
    ),
    HttpApiEndpoint.get("listBoosts", "/boosts", {
      error: Forbidden,
      headers: workspaceHeaders,

      query: {
        cursor,
        postId: Schema.optionalKey(
          Schema.String.annotate({
            description: "Only the boosts of this post: its id.",
            format: "uuid",
          })
        ),
      },
      success: BoostPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's boosts, newest first, 50 a page, those of one post with `postId`. Pass the page's `nextCursor` as `cursor` for the next one. Needs ads:read.",
        externalDocs: docsLink(
          "/guides/engage/boosts#states",
          "Boost a post: states"
        ),
        summary: "List boosts",
      })
    ),
    HttpApiEndpoint.get("getBoost", "/boosts/:boostId", {
      error: [Forbidden, BoostNotFound],
      headers: workspaceHeaders,
      params: boost,
      success: BoostDetailSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Shows a boost and the journal of the requests Peal sent the network for it, each with how it ended. Needs ads:read.",
        externalDocs: docsLink(
          "/guides/engage/boosts#states",
          "Boost a post: states"
        ),
        summary: "Get a boost",
      })
    ),
    HttpApiEndpoint.post("pauseBoost", "/boosts/:boostId/pause", {
      error: controlErrors,
      headers: workspaceHeaders,
      params: boost,
      success: BoostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Pauses a boost that runs or may run: its campaign is told to pause, and the boost is `paused` once the network confirms. Asked twice, it is done once. Its budget stays counted against the ceiling. Needs ads:spend or ads:manage.",
        externalDocs: docsLink(
          "/guides/engage/boosts#control",
          "Boost a post: pause, resume and stop"
        ),
        summary: "Pause a boost",
      })
    ),
    HttpApiEndpoint.post("resumeBoost", "/boosts/:boostId/resume", {
      error: [
        ...controlErrors,
        AdSpendingUnavailable,
        AdSpendingNotEnabled,
        SpendCeilingExceeded,
        AdAccountSpendCapExceeded,
      ],
      headers: workspaceHeaders,
      params: boost,
      success: BoostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "**Spends money.** Runs a paused boost again, until its end. Resuming spends, so it is checked as a new boost is: spending still allowed, the account usable, and the ceiling, as it now is, not passed by what the account's boosts commit. Needs ads:spend.",
        externalDocs: docsLink(
          "/guides/engage/boosts#control",
          "Boost a post: pause, resume and stop"
        ),
        summary: "Resume a paused boost",
      })
    ),
    HttpApiEndpoint.post("stopBoost", "/boosts/:boostId/stop", {
      error: controlErrors,
      headers: workspaceHeaders,
      params: boost,
      success: BoostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Stops a boost for good: its campaign is told to pause, and the boost is `stopped` once the network confirms; one not yet made is never made. Asked twice, it is done once. A stopped boost does not run again. What it committed is counted down to what it can have cost: nothing if it never ran, the days it ran for a daily budget, its whole budget for a total one. Needs ads:spend or ads:manage.",
        externalDocs: docsLink(
          "/guides/engage/boosts#control",
          "Boost a post: pause, resume and stop"
        ),
        summary: "Stop a boost",
      })
    ),
    HttpApiEndpoint.get("auditTrail", "/audit", {
      error: Forbidden,
      headers: workspaceHeaders,

      query: { cursor },
      success: AdAuditPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the ads audit trail, newest first, 100 a page: every decision about spending and every change to a boost, with who made it and the amounts. Kept 13 months. Answers to owners alone (ads:authorize).",
        externalDocs: docsLink(
          "/guides/engage/boosts#audit",
          "Boost a post: the audit trail"
        ),
        summary: "List the ads audit trail",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/ads") {}
