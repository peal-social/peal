import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { AdNetworkSchema } from "./ad-network.ts";
import {
  AdAlertListSchema,
  AdCampaignDetailsSchema,
  AdPageSchema,
  AdReviewSchema,
  AdSchema,
  AdSetPageSchema,
  AdSetSchema,
  AdTreeSchema,
  BulkCampaignStatusResultSchema,
  BulkCampaignStatusSchema,
  CreateAdSetSchema,
  CreateCampaignSchema,
  CreateStandaloneAdSchema,
  defaultAdPageSize,
  defaultAdSetPageSize,
  DuplicateAdObjectResultSchema,
  DuplicateAdObjectSchema,
  maxAdPageSize,
  maxAdSetPageSize,
  SetAdStatusSchema,
  StandaloneAdResultSchema,
  UpdateAdSchema,
  UpdateAdSetSchema,
  UpdateCampaignSchema,
} from "./AdsSchemas.ts";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdObjectNotFound,
  AdOperationUnsupported,
  AdReconnectNeeded,
  BoostExists,
  BoostNotFound,
  BoostsRunning,
  CallInFlight,
  CeilingEmpty,
  CeilingExceeded,
  commandHeaders,
  CurrencyMismatch,
  HeldElsewhere,
  IdempotencyKeyReused,
  InvalidBoost,
  InvalidCursor,
  InvalidDateRange,
  ManagedAdsLimitReached,
  PostNotPromotable,
  SpendingOff,
  SpendingUnavailable,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageOf, pageQuery } from "./Page.ts";
import { adNetworkWrites } from "./Replay.ts";

// A workspace's ad accounts, their monthly spending ceilings, and what ad
// networks this server offers (`/api/v1/ads`). Connecting an ad account goes
// through the network's sign-in in the web app.

export const maxAdAccountPageSize = 200;
export const defaultAdAccountPageSize = 50;
export const maxBoostPageSize = 100;
export const defaultBoostPageSize = 30;
export const maxCampaignPageSize = 200;
export const defaultCampaignPageSize = 50;
/** The most days an insights read may span (13 months plus 1 month retention). */
export const maxInsightsRangeDays = 396;
/** The most campaigns one campaign insights answer returns, highest spend first. */
export const maxCampaignInsights = 500;
/** The most boosts of one post a post insights answer returns, newest first. */
export const maxPostInsightsBoosts = 100;
/** The most countries one boost may target. */
export const maxBoostCountries = 25;
/** The youngest and oldest ages a boost may target (18 to 65). */
export const minBoostAge = 18;
export const maxBoostAge = 65;
/** The longest run Peal accepts for a boost, in days. */
export const maxBoostRunDays = 90;
/** How far ahead a boost may be scheduled to start, in days. */
export const maxBoostStartAheadDays = 30;
/** The largest monetary amount accepted or returned, in minor units of the account's currency. */
export const maxAdMoneyAmount = 1_000_000_000_000;

/** What this server offers of one ad network. */
export const AdNetworkModeSchema = Schema.Literals(["off", "read", "spend"]).annotate({
  identifier: "AdNetworkMode",
  description:
    "`off`: disabled on this server; `read`: accounts connect and campaigns and insights are read without spending; `spend`: boosting is enabled on accounts whose owner allowed spending.",
});
export type AdNetworkMode = typeof AdNetworkModeSchema.Type;

/** Structured capability matrix for one ad network. */
export const AdNetworkCapabilitiesSchema = Schema.Struct({
  postBoost: Schema.Boolean,
  standaloneCreate: Schema.Boolean,
  hierarchyCrud: Schema.Boolean,
  creatives: Schema.Boolean,
  insightsBreakdowns: Schema.Boolean,
  asyncReports: Schema.Boolean,
  targetingDiscovery: Schema.Boolean,
  customAudiences: Schema.Boolean,
  companyAudiences: Schema.Boolean,
  leadGen: Schema.Boolean,
  messagingAds: Schema.Boolean,
  callAds: Schema.Boolean,
  trackingTags: Schema.Boolean,
  conversionsApi: Schema.Boolean,
  keywords: Schema.Boolean,
}).annotate({
  identifier: "AdNetworkCapabilities",
  description: "Capabilities supported by an ad network through Peal's Ads API.",
});
export type AdNetworkCapabilities = typeof AdNetworkCapabilitiesSchema.Type;

/** One ad network and what this server offers of it. */
export const AdNetworkOfferSchema = Schema.Struct({
  network: AdNetworkSchema,
  mode: AdNetworkModeSchema,
  spends: Schema.Boolean.annotate({ description: "Whether the network can ever spend." }),
  /** Capability matrix for this network. */
  capabilities: Schema.optionalKey(AdNetworkCapabilitiesSchema),
}).annotate({
  identifier: "AdNetworkOffer",
  description: "One ad network and what this server offers of it.",
});
export type AdNetworkOffer = typeof AdNetworkOfferSchema.Type;

export const AdNetworkListSchema = Schema.Struct({
  items: Schema.Array(AdNetworkOfferSchema),
}).annotate({
  identifier: "AdNetworkList",
  description: "Every ad network Peal supports and its mode on this server.",
});
export type AdNetworkList = typeof AdNetworkListSchema.Type;

/** An ISO 4217 currency code in capitals (`EUR`, `USD`). */
export const AdCurrencySchema = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)).annotate({
  description: "An ISO 4217 currency code in capitals (`EUR`, `USD`).",
});

/** An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). */
export const AdAmountSchema = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: maxAdMoneyAmount }),
).annotate({
  description:
    "An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.",
});

/** Money in minor units of one ISO 4217 currency. */
export const AdMoneySchema = Schema.Struct({
  amount: AdAmountSchema,
  currency: AdCurrencySchema,
}).annotate({
  identifier: "AdMoney",
  description:
    "An integer amount in the minor units of its ISO 4217 currency. Amounts of different currencies are never added, compared or converted.",
});
export type AdMoney = typeof AdMoneySchema.Type;

/** Whether the ad network lets an ad account run ads. */
export const AdAccountStatusSchema = Schema.Literals([
  "active",
  "inGracePeriod",
  "unsettled",
  "pendingReview",
  "disabled",
  "closed",
  "unknown",
]).annotate({
  identifier: "AdAccountStatus",
  description:
    "The account's standing at its ad network: only an `active` account can run new boosts.",
});
export type AdAccountStatus = typeof AdAccountStatusSchema.Type;

/** Where a boost's ceiling commitment stands. */
export const AdCommitmentStandingSchema = Schema.Literals(["open", "paused", "closed"]).annotate({
  identifier: "AdCommitmentStanding",
  description:
    "`open` while the boost is requested, active or unconfirmed; `paused` while paused; `closed` once completed, stopped or failed.",
});
export type AdCommitmentStanding = typeof AdCommitmentStandingSchema.Type;

/** What one boost commits against the ad account's monthly ceiling. */
export const AdCommitmentSchema = Schema.Struct({
  boostId: Schema.String.annotate({ description: "The boost holding this commitment." }),
  months: Schema.Array(
    Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}$/u)).annotate({
      description: "A calendar month (`YYYY-MM`) in the ad account's time zone.",
    }),
  ).annotate({ description: "Every calendar month of the account's time zone the run touches." }),
  committed: AdAmountSchema,
  standing: AdCommitmentStandingSchema,
}).annotate({
  identifier: "AdCommitment",
  description: "What one boost commits against an ad account's monthly spending ceiling.",
});
export type AdCommitment = typeof AdCommitmentSchema.Type;

/** Spending authorization and commitments on one ad account for this workspace. */
export const AdAccountSpendingSchema = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description:
      "Whether an owner of this workspace has allowed the account to spend through Peal.",
  }),
  ceiling: Schema.NullOr(AdMoneySchema).annotate({
    description:
      "The monthly spending ceiling in minor units of the account's currency; null while spending is off or held by another workspace.",
  }),
  authorizedBy: Schema.NullOr(Schema.String).annotate({
    description:
      "The user id of the owner who last set the ceiling; null while spending is off or held by another workspace.",
  }),
  commitments: Schema.Array(AdCommitmentSchema).annotate({
    description:
      "Boost commitments counted against the monthly ceiling; empty while spending is off or held by another workspace.",
  }),
}).annotate({
  identifier: "AdAccountSpending",
  description:
    "An ad account's monthly spending ceiling and its boost commitments, when this workspace holds its spending.",
});
export type AdAccountSpending = typeof AdAccountSpendingSchema.Type;

const adAccountBaseFields = {
  id: Schema.String.annotate({
    description: "The workspace's ad account id (`<network>:<networkAccountId>@<workspaceId>`).",
  }),
  network: AdNetworkSchema,
  networkAccountId: Schema.String.annotate({
    description: "The account's id at its ad network (`<network>:<id>`).",
  }),
  name: Schema.String.annotate({ description: "The account's name as its ad network gave it." }),
  currency: AdCurrencySchema,
  timeZone: Schema.String.annotate({
    description: "The account's IANA time zone, used for monthly ceilings and daily insights.",
  }),
  status: AdAccountStatusSchema,
};

/** One connected ad account on the list. */
export const AdAccountSchema = Schema.Struct({
  ...adAccountBaseFields,
  spendCap: Schema.NullOr(AdAmountSchema).annotate({
    description:
      "The account-level spend cap set at the network, in minor units; null when none or not read yet.",
  }),
  amountSpent: Schema.NullOr(AdAmountSchema).annotate({
    description:
      "What the account spent against its network spend cap on the last read, in minor units; null when not reported or not read yet.",
  }),
  readAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When Peal last read the account from its network; null until the first read.",
  }),
}).annotate({
  identifier: "AdAccount",
  description: "A connected ad account with the network's last reported spend cap and read time.",
});
export type AdAccount = typeof AdAccountSchema.Type;

export const AdAccountPageSchema = pageOf(AdAccountSchema, "AdAccountPage");

/** One connected ad account with its spending ceiling and commitments. */
export const AdAccountDetailsSchema = Schema.Struct({
  ...adAccountBaseFields,
  spending: AdAccountSpendingSchema,
}).annotate({
  identifier: "AdAccountDetails",
  description: "A connected ad account with its Peal spending authorization and commitments.",
});
export type AdAccountDetails = typeof AdAccountDetailsSchema.Type;

/** Request body to allow spending on an ad account or change its monthly ceiling. */
export const AllowSpendingSchema = Schema.Struct({
  ceiling: AdMoneySchema,
}).annotate({
  identifier: "AllowSpending",
  description:
    "The monthly spending ceiling to authorize on the ad account, in integer minor units of the account's own currency. Must be greater than zero.",
});
export type AllowSpendingRequest = typeof AllowSpendingSchema.Type;

// --- Boosts ----------------------------------------------------------------

/** Where a boost stands in its lifecycle. */
export const BoostStatusSchema = Schema.Literals([
  "requested",
  "active",
  "paused",
  "unconfirmed",
  "completed",
  "stopped",
  "failed",
]).annotate({
  identifier: "BoostStatus",
  description:
    "`requested`: counted against the ceiling while objects are created paused; `active`: live and spending; `paused`: held at the network and still counted; `unconfirmed`: activation answer was lost and a person must settle it; `completed`: end date passed; `stopped`: stopped for good; `failed`: could not be placed and nothing ran.",
});
export type BoostStatus = typeof BoostStatusSchema.Type;

/** Why a boost failed with nothing spent. */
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
  "runOver",
]).annotate({
  identifier: "BoostFailureReason",
  description: "The coded reason a boost failed before spending.",
});
export type BoostFailureReason = typeof BoostFailureReasonSchema.Type;

/** A rule a boost request broke. */
export const BoostViolationSchema = Schema.Literals([
  "budgetEmpty",
  "endsBeforeStart",
  "runTooShort",
  "runTooLong",
  "startsTooFarAhead",
  "ageRange",
  "specialCategory",
  "beneficiaryRequired",
]).annotate({
  identifier: "BoostViolation",
  description: "A validation rule a boost request violated.",
});
export type BoostViolation = typeof BoostViolationSchema.Type;

/** Special ad category declaration; Peal boosts `none` only. */
export const SpecialAdCategorySchema = Schema.Literals([
  "none",
  "housing",
  "employment",
  "financialProductsServices",
  "issuesElectionsPolitics",
]).annotate({
  identifier: "SpecialAdCategory",
  description:
    "The legal ad category declaration. Peal only boosts `none` and refuses regulated categories.",
});
export type SpecialAdCategory = typeof SpecialAdCategorySchema.Type;

/** A boost's budget in integer minor units of its ad account's currency. */
export const BoostBudgetSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("daily").annotate({
      description:
        "Daily budget: commits 175% per calendar day (capped at 7 days per Sunday–Saturday week) in every calendar month the run touches.",
    }),
    amount: AdAmountSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("lifetime").annotate({
      description:
        "Lifetime budget: commits its full amount in every calendar month the run touches.",
    }),
    amount: AdAmountSchema,
  }),
]).annotate({
  identifier: "BoostBudget",
  description:
    "A boost's budget in integer minor units of the account's currency: either `daily` or `lifetime`.",
});
export type BoostBudget = typeof BoostBudgetSchema.Type;

/** Audience targeting for a boost. */
export const BoostTargetingSchema = Schema.Struct({
  countries: Schema.Array(
    Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u)).annotate({
      description: "An ISO 3166-1 alpha-2 country code in capitals (`FR`, `US`).",
    }),
  )
    .check(Schema.isMinLength(1), Schema.isMaxLength(maxBoostCountries))
    .annotate({ description: `Between 1 and ${maxBoostCountries} ISO country codes.` }),
  ageMin: Schema.Int.check(
    Schema.isBetween({ minimum: minBoostAge, maximum: maxBoostAge }),
  ).annotate({ description: `Minimum audience age (${minBoostAge} to ${maxBoostAge}).` }),
  ageMax: Schema.Int.check(
    Schema.isBetween({ minimum: minBoostAge, maximum: maxBoostAge }),
  ).annotate({ description: `Maximum audience age (${minBoostAge} to ${maxBoostAge}).` }),
}).annotate({
  identifier: "BoostTargeting",
  description: "Countries and age bounds the boosted post is shown to.",
});
export type BoostTargeting = typeof BoostTargetingSchema.Type;

/** Objects created at the ad network for a boost. */
export const BoostObjectsSchema = Schema.Struct({
  campaignId: Schema.NullOr(Schema.String).annotate({
    description: "The campaign id at the ad network; null until created.",
  }),
  adSetId: Schema.NullOr(Schema.String).annotate({
    description: "The ad set id at the ad network; null until created.",
  }),
  adId: Schema.NullOr(Schema.String).annotate({
    description: "The ad id at the ad network; null until created.",
  }),
}).annotate({
  identifier: "BoostObjects",
  description: "The network object ids created for this boost.",
});
export type BoostObjects = typeof BoostObjectsSchema.Type;

/** Request body to boost a published post (or dry-run with `validateOnly: true`). */
export const NewBoostSchema = Schema.Struct({
  boostId: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u)).annotate({
      description:
        "Optional caller-chosen boost id (1–64 letters, digits, `_` or `-`). When omitted, derived from `Idempotency-Key` or generated fresh.",
    }),
  ),
  adAccountId: Schema.String.annotate({
    description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
  postId: Schema.String.annotate({ description: "The workspace's published post id." }),
  targetId: Schema.String.annotate({
    description:
      "The published target id on the post to promote (Facebook or Instagram feed post).",
  }),
  budget: BoostBudgetSchema,
  currency: AdCurrencySchema,
  startsAt: Schema.optionalKey(
    Schema.NullOr(Schema.DateTimeUtc).annotate({
      description:
        "When the boost starts (UTC ISO-8601). Null, omitted, or a time in the past starts immediately.",
    }),
  ),
  endsAt: Schema.DateTimeUtc.annotate({
    description: `When the boost ends (UTC ISO-8601). Run must be at least 24 hours (strictly > 24 hours for daily budgets) and at most ${maxBoostRunDays} days.`,
  }),
  targeting: BoostTargetingSchema,
  specialAdCategory: Schema.optionalKey(SpecialAdCategorySchema),
  beneficiary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))
    .annotate({
      description:
        "Who benefits from the ad (required by the EU Digital Services Act when targeting any EU country).",
    })
    .pipe(Schema.NullOr, Schema.optionalKey),
  payer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))
    .annotate({
      description:
        "Who pays for the ad (required by the EU Digital Services Act when targeting any EU country).",
    })
    .pipe(Schema.NullOr, Schema.optionalKey),
  validateOnly: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "When true, validates plan rules, billing allowance, account/network standing, monthly ceiling, and post eligibility without creating a boost or committing spend.",
    }),
  ),
}).annotate({
  identifier: "NewBoost",
  description: "Parameters to boost one published target of a post on a connected ad account.",
});
export type NewBoost = typeof NewBoostSchema.Type;

/** Full details of one boost. */
export const BoostSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "The boost id." }),
  adAccountId: Schema.String.annotate({ description: "The ad account running this boost." }),
  postId: Schema.String.annotate({ description: "The promoted post id." }),
  targetId: Schema.String.annotate({ description: "The promoted post target id." }),
  status: BoostStatusSchema,
  budget: BoostBudgetSchema,
  currency: AdCurrencySchema,
  committed: AdAmountSchema,
  startsAt: Schema.DateTimeUtc.annotate({ description: "When the boost starts or started." }),
  endsAt: Schema.DateTimeUtc.annotate({ description: "When the boost ends." }),
  months: Schema.Array(
    Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}$/u)).annotate({
      description: "A calendar month (`YYYY-MM`) in the ad account's time zone.",
    }),
  ).annotate({ description: "Calendar months in the account's time zone the run touches." }),
  timeZone: Schema.String.annotate({
    description: "The ad account's IANA time zone used to compute days and months.",
  }),
  targeting: BoostTargetingSchema,
  beneficiary: Schema.NullOr(Schema.String).annotate({
    description: "DSA beneficiary declared for this boost; null if none.",
  }),
  payer: Schema.NullOr(Schema.String).annotate({
    description: "DSA payer declared for this boost; null if none.",
  }),
  objects: BoostObjectsSchema,
  failureReason: Schema.NullOr(BoostFailureReasonSchema),
  failureCode: Schema.NullOr(Schema.String).annotate({
    description:
      "The ad network's coded refusal when failed; null otherwise (never raw error text).",
  }),
  pausing: Schema.Boolean.annotate({
    description: "True while a pause request is waiting for confirmation from the ad network.",
  }),
  resuming: Schema.Boolean.annotate({
    description:
      "True while a resume request is waiting for ceiling check or network confirmation.",
  }),
  stopping: Schema.Boolean.annotate({
    description: "True while a stop request is waiting for confirmation from the ad network.",
  }),
  activatedAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When the boost was first activated on the ad network; null if never activated.",
  }),
}).annotate({
  identifier: "Boost",
  description: "Full state of a post boost, including its ceiling commitment and network objects.",
});
export type Boost = typeof BoostSchema.Type;

/** One boost row on the list. */
export const BoostItemSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "The boost id." }),
  adAccountId: Schema.String.annotate({ description: "The ad account running this boost." }),
  postId: Schema.String.annotate({ description: "The promoted post id." }),
  status: BoostStatusSchema,
  committed: AdAmountSchema,
  currency: AdCurrencySchema,
  startsAt: Schema.DateTimeUtc.annotate({ description: "When the boost starts or started." }),
  endsAt: Schema.DateTimeUtc.annotate({ description: "When the boost ends." }),
  requestedAt: Schema.DateTimeUtc.annotate({ description: "When the boost was requested." }),
}).annotate({
  identifier: "BoostItem",
  description: "Summary of a boost on the workspace list.",
});
export type BoostItem = typeof BoostItemSchema.Type;

export const BoostPageSchema = pageOf(BoostItemSchema, "BoostPage");

/** Result of requesting a boost or running a `validateOnly: true` dry-run. */
export const BoostResultSchema = Schema.Struct({
  dryRun: Schema.Boolean.annotate({
    description:
      "True when `validateOnly: true` was sent: no boost was created and no spend was committed.",
  }),
  boost: Schema.NullOr(BoostSchema).annotate({
    description: "The created boost; null when `dryRun` is true.",
  }),
  committed: AdAmountSchema,
  currency: AdCurrencySchema,
  months: Schema.Array(
    Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}$/u)).annotate({
      description: "A calendar month (`YYYY-MM`) in the ad account's time zone.",
    }),
  ).annotate({ description: "Every calendar month of the account's time zone the run touches." }),
  startsAt: Schema.DateTimeUtc.annotate({
    description: "Effective start time (now when `startsAt` was omitted, null, or in the past).",
  }),
  endsAt: Schema.DateTimeUtc.annotate({ description: "Boost end time." }),
}).annotate({
  identifier: "BoostResult",
  description: "The created boost and its ceiling commitment, or the dry-run validation result.",
});
export type BoostResult = typeof BoostResultSchema.Type;

// --- Campaigns & Insights --------------------------------------------------

/** A calendar day (`YYYY-MM-DD`) in the ad account's own time zone. */
export const AdCalendarDaySchema = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
).annotate({
  description: "A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.",
});

/** A campaign's status as last read from its ad network. */
export const AdCampaignStatusSchema = Schema.Literals([
  "active",
  "paused",
  "inReview",
  "rejected",
  "completed",
  "archived",
  "other",
]).annotate({
  identifier: "AdCampaignStatus",
  description:
    "A campaign's standing as last read from its ad network (`archived` when a complete sync no longer lists it).",
});
export type AdCampaignStatus = typeof AdCampaignStatusSchema.Type;

/** One campaign on a connected ad account. */
export const AdCampaignSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "The campaign id at the ad network." }),
  name: Schema.String.annotate({ description: "The campaign name as the ad network gave it." }),
  status: AdCampaignStatusSchema,
}).annotate({
  identifier: "AdCampaign",
  description: "A campaign on a connected ad account, as last read from its ad network.",
});
export type AdCampaign = typeof AdCampaignSchema.Type;

export const AdCampaignPageSchema = pageOf(AdCampaignSchema, "AdCampaignPage");

const insightMetricFields = {
  spend: AdAmountSchema,
  impressions: Schema.Int.annotate({ description: "Total ad impressions." }),
  clicks: Schema.Int.annotate({ description: "Total ad clicks." }),
  results: Schema.NullOr(Schema.Int).annotate({
    description:
      "Total objective results reported by the ad network; null when none were reported.",
  }),
};

/** Aggregated ad performance metrics over a range or lifetime. */
export const AdInsightTotalsSchema = Schema.Struct(insightMetricFields).annotate({
  identifier: "AdInsightTotals",
  description:
    "Aggregated spend (in minor units of the account's currency), impressions, clicks and results. Reach is omitted because unique people do not add across days or ads.",
});
export type AdInsightTotals = typeof AdInsightTotalsSchema.Type;

/** One calendar day of account-level ad insights. */
export const AdInsightDaySchema = Schema.Struct({
  day: AdCalendarDaySchema,
  ...insightMetricFields,
}).annotate({
  identifier: "AdInsightDay",
  description: "One day's aggregated campaign numbers in the ad account's calendar.",
});
export type AdInsightDay = typeof AdInsightDaySchema.Type;

/** Account-level daily insights and totals over a date range. */
export const AccountInsightsSchema = Schema.Struct({
  adAccountId: Schema.String.annotate({ description: "The connected ad account id." }),
  currency: AdCurrencySchema,
  since: AdCalendarDaySchema,
  until: AdCalendarDaySchema,
  days: Schema.Array(AdInsightDaySchema).annotate({
    description: "Daily totals in chronological order. Days with no read data are omitted.",
  }),
  totals: AdInsightTotalsSchema,
}).annotate({
  identifier: "AccountInsights",
  description:
    "Daily campaign spend, impressions, clicks and results for one connected ad account, with range totals.",
});
export type AccountInsights = typeof AccountInsightsSchema.Type;

/** One campaign's aggregated insights over a date range. */
export const CampaignInsightSchema = Schema.Struct({
  campaignId: Schema.String.annotate({ description: "The campaign id at the ad network." }),
  name: Schema.String.annotate({ description: "The campaign name as last read." }),
  status: AdCampaignStatusSchema,
  ...insightMetricFields,
}).annotate({
  identifier: "CampaignInsight",
  description: "One campaign's totals over the requested date range.",
});
export type CampaignInsight = typeof CampaignInsightSchema.Type;

/** Campaign-level insights over a date range, ordered by spend descending. */
export const CampaignInsightsSchema = Schema.Struct({
  adAccountId: Schema.String.annotate({ description: "The connected ad account id." }),
  currency: AdCurrencySchema,
  since: AdCalendarDaySchema,
  until: AdCalendarDaySchema,
  campaigns: Schema.Array(CampaignInsightSchema).annotate({
    description: `Campaigns with data in the range, highest spend first (at most ${maxCampaignInsights}).`,
  }),
}).annotate({
  identifier: "CampaignInsights",
  description: "Per-campaign spend, impressions, clicks and results over a date range.",
});
export type CampaignInsights = typeof CampaignInsightsSchema.Type;

/** Paid performance totals for one boost of a post. */
export const PostInsightBoostSchema = Schema.Struct({
  boostId: Schema.String.annotate({ description: "The boost id." }),
  adAccountId: Schema.String.annotate({ description: "The ad account that ran this boost." }),
  status: BoostStatusSchema,
  currency: AdCurrencySchema,
  campaignId: Schema.NullOr(Schema.String).annotate({
    description: "The ad network campaign id; null until created (with zeroed totals).",
  }),
  ...insightMetricFields,
}).annotate({
  identifier: "PostInsightBoost",
  description:
    "One boost of a post with its lifetime campaign spend, impressions, clicks and results.",
});
export type PostInsightBoost = typeof PostInsightBoostSchema.Type;

/** Paid performance across all boosts of one post in the workspace. */
export const PostInsightsSchema = Schema.Struct({
  postId: Schema.String.annotate({ description: "The workspace's post id." }),
  boosts: Schema.Array(PostInsightBoostSchema).annotate({
    description: `Boosts of this post in the workspace, newest first (at most ${maxPostInsightsBoosts}).`,
  }),
}).annotate({
  identifier: "PostInsights",
  description: "Paid numbers across every boost of one post in the workspace.",
});
export type PostInsights = typeof PostInsightsSchema.Type;

const boostIdParam = {
  boostId: Schema.String.annotate({ description: "The boost id." }),
};

const adAccountIdParam = {
  adAccountId: Schema.String.annotate({
    description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
};

const campaignIdParam = {
  campaignId: Schema.String.annotate({ description: "The campaign id at the ad network." }),
};

const adSetIdParam = {
  adSetId: Schema.String.annotate({ description: "The ad set / ad group id at the ad network." }),
};

const adIdParam = {
  adId: Schema.String.annotate({ description: "The ad id at the ad network." }),
};

const alertIdParam = {
  alertId: Schema.String.annotate({ description: "The ads alert id." }),
};

const adAccountQuery = {
  adAccountId: Schema.String.annotate({
    description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
};

const networkErrors = [
  AdAccountNotFound,
  AdObjectNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdReconnectNeeded,
  AdOperationUnsupported,
] as const;

const spendErrors = [
  ...workspaceErrors,
  ...networkErrors,
  IdempotencyKeyReused,
  SpendingUnavailable,
  AccountUnusable,
  CurrencyMismatch,
  InvalidBoost,
  SpendingOff,
  HeldElsewhere,
  CeilingExceeded,
  BoostExists,
  ManagedAdsLimitReached,
] as const;

const adsDocs = OpenApi.annotations({
  description:
    "Ad accounts, spending limits, post boosts, campaigns, ad sets and ads across connected ad networks.",
  externalDocs: docsLink("/peal-api/ads#api", "Ads"),
  override: tagLabel("Ads"),
});

export class AdsGroup extends HttpApiGroup.make("ads")
  .add(
    HttpApiEndpoint.get("listNetworks", "/networks", {
      headers: workspaceHeaders,
      success: AdNetworkListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the ad networks",
        description:
          "Lists every ad network Peal supports and what this server offers of each: `off`, `read` (accounts connect and numbers are read) or `spend` (boosts too), and whether the network can ever spend. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAccounts", "/accounts", {
      headers: workspaceHeaders,
      query: pageQuery(maxAdAccountPageSize),
      success: AdAccountPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the ad accounts",
        description: `Lists the workspace's connected ad accounts, by id, ${defaultAdAccountPageSize} a page unless \`limit\` says otherwise, with each account's network, currency, time zone, status and last read spend cap. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAccount", "/accounts/:adAccountId", {
      headers: workspaceHeaders,
      params: adAccountIdParam,
      success: AdAccountDetailsSchema,
      error: [...workspaceErrors, AdAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an ad account",
        description:
          "Answers one connected ad account: its network, name, currency, time zone, status and its monthly spending ceiling and commitments when this workspace holds its spending. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("disconnectAccount", "/accounts/:adAccountId", {
      headers: commandHeaders,
      params: adAccountIdParam,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AdAccountNotFound, BoostsRunning],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Disconnect an ad account",
        description:
          "Disconnects an ad account from the workspace. Refused while any boost of the workspace on it is requested, active, unconfirmed or paused. Stops spending if this workspace held it; records of money committed stay. Needs ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("allowSpending", "/accounts/:adAccountId/spending", {
      headers: commandHeaders,
      params: adAccountIdParam,
      payload: AllowSpendingSchema,
      success: AdAccountSpendingSchema,
      error: [
        ...workspaceErrors,
        AdAccountNotFound,
        SpendingUnavailable,
        CurrencyMismatch,
        CeilingEmpty,
        HeldElsewhere,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Allow spending or change the monthly ceiling",
        description:
          "Allows an ad account to spend through Peal up to a monthly ceiling in integer minor units of its own currency, or changes that ceiling (lowering is always allowed). Owners only (ads:authorize), in their own session.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("stopSpending", "/accounts/:adAccountId/spending", {
      headers: commandHeaders,
      params: adAccountIdParam,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AdAccountNotFound, BoostsRunning],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Stop spending on an ad account",
        description:
          "Stops an ad account spending through Peal. Refused while a boost on it is requested, active or unconfirmed. Stopping what is already stopped changes nothing. Owners only (ads:authorize), in their own session.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("boost", "/boost", {
      headers: commandHeaders,
      payload: NewBoostSchema,
      success: BoostResultSchema,
      error: [
        ...workspaceErrors,
        IdempotencyKeyReused,
        AdAccountNotFound,
        SpendingUnavailable,
        AccountUnusable,
        CurrencyMismatch,
        InvalidBoost,
        SpendingOff,
        HeldElsewhere,
        CeilingExceeded,
        BoostExists,
        ManagedAdsLimitReached,
        PostNotPromotable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Boost a published post",
        description:
          "Boosts a published Facebook or Instagram feed post on a connected ad account, committing its budget atomically against the account's monthly spending ceiling before creating objects paused and activating innermost-out. Send `Idempotency-Key` so retries never place a boost twice. Send `validateOnly: true` to run a dry-run checking plan rules, billing `managedAds` allowance, account/network standing, monthly ceiling, and post eligibility without committing spend. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listBoosts", "/boosts", {
      headers: workspaceHeaders,
      query: {
        ...pageQuery(maxBoostPageSize),
        adAccountId: Schema.optionalKey(
          Schema.String.annotate({ description: "Filter boosts to one connected ad account id." }),
        ),
        postId: Schema.optionalKey(
          Schema.String.annotate({ description: "Filter boosts to one post id." }),
        ),
      },
      success: BoostPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the boosts",
        description: `Lists the workspace's boosts, newest first, ${defaultBoostPageSize} a page unless \`limit\` says otherwise, optionally filtered by \`adAccountId\` or \`postId\`. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getBoost", "/boosts/:boostId", {
      headers: workspaceHeaders,
      params: boostIdParam,
      success: BoostSchema,
      error: [...workspaceErrors, BoostNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a boost",
        description:
          "Answers one boost's full details: its order, ceiling commitment, status, created network objects, pending pause/resume/stop flags, and coded failure reason if failed. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("pauseBoost", "/boosts/:boostId/pause", {
      headers: commandHeaders,
      params: boostIdParam,
      success: BoostSchema,
      error: [...workspaceErrors, BoostNotFound, CallInFlight],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Pause a running boost",
        description:
          "Asks the ad network to pause a running boost. Its ceiling commitment stays counted whole so a later resume always fits. Idempotent when already pausing or not active. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("resumeBoost", "/boosts/:boostId/resume", {
      headers: commandHeaders,
      params: boostIdParam,
      success: BoostSchema,
      error: [...workspaceErrors, BoostNotFound, CallInFlight],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Resume a paused boost",
        description:
          "Resumes a paused boost after re-checking the monthly spending ceiling, owner authorization, operator mode, and run end time, then activating the campaign at the network. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("stopBoost", "/boosts/:boostId/stop", {
      headers: commandHeaders,
      params: boostIdParam,
      success: BoostSchema,
      error: [...workspaceErrors, BoostNotFound, CallInFlight],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Stop a boost for good",
        description:
          "Stops a boost permanently: immediately if nothing has run yet, otherwise once the ad network confirms its campaign is paused. Idempotent when already stopping or ended. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listCampaigns", "/campaigns", {
      headers: workspaceHeaders,
      query: {
        adAccountId: Schema.String.annotate({
          description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
        }),
        ...pageQuery(maxCampaignPageSize),
      },
      success: AdCampaignPageSchema,
      error: [...workspaceErrors, AdAccountNotFound, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List an ad account's campaigns",
        description: `Lists the campaigns of one connected ad account, as last read from its ad network, ${defaultCampaignPageSize} a page unless \`limit\` says otherwise. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAccountInsights", "/insights/accounts", {
      headers: workspaceHeaders,
      query: {
        adAccountId: Schema.String.annotate({
          description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
        }),
        since: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).annotate({
          description:
            "First calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.",
        }),
        until: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).annotate({
          description: "Last calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.",
        }),
      },
      success: AccountInsightsSchema,
      error: [...workspaceErrors, AdAccountNotFound, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get account ad insights",
        description: `Returns daily spend (in minor units of the account's currency), impressions, clicks and results for a connected ad account from \`since\` to \`until\` (both included, at most ${maxInsightsRangeDays} days), with totals over the range. Days with no read data are omitted. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getCampaignInsights", "/insights/campaigns", {
      headers: workspaceHeaders,
      query: {
        adAccountId: Schema.String.annotate({
          description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
        }),
        since: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).annotate({
          description:
            "First calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.",
        }),
        until: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).annotate({
          description: "Last calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.",
        }),
      },
      success: CampaignInsightsSchema,
      error: [...workspaceErrors, AdAccountNotFound, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get campaign ad insights",
        description: `Returns per-campaign spend (in minor units of the account's currency), impressions, clicks and results for a connected ad account from \`since\` to \`until\` (both included, at most ${maxInsightsRangeDays} days), highest spend first (${maxCampaignInsights} at most). Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getPostInsights", "/insights/posts", {
      headers: workspaceHeaders,
      query: {
        postId: Schema.String.annotate({ description: "The workspace's post id." }),
      },
      success: PostInsightsSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get paid insights for a post",
        description: `Returns every boost of a post in the workspace, newest first (${maxPostInsightsBoosts} at most), with its status and lifetime campaign spend (in minor units of its ad account's currency), impressions, clicks and results as last read from the ad network. Needs ads:read.`,
      }),
    ),
  )
  // --- Phase B1: Standalone Ads & Full Hierarchy CRUD ---------------------
  .add(
    HttpApiEndpoint.post("createStandaloneAd", "/create", {
      headers: commandHeaders,
      payload: CreateStandaloneAdSchema,
      success: StandaloneAdResultSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a standalone ad",
        description:
          "Atomically reserves budget against the ad account's monthly ceiling, creates a campaign, ad set, and ad paused (default `PAUSED`), and when `activate: true` activates innermost-out (ad -> ad set -> campaign). Supports `validateOnly: true` dry-run and `Idempotency-Key`. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createCampaign", "/campaigns", {
      headers: commandHeaders,
      payload: CreateCampaignSchema,
      success: AdCampaignDetailsSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a campaign",
        description:
          "Creates a campaign on a connected ad account (defaults to `paused`). Budgeted or active campaigns atomically reserve spend against the monthly ceiling and check `managedAds` allowance. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("bulkSetCampaignStatus", "/campaigns/bulk-status", {
      headers: commandHeaders,
      payload: BulkCampaignStatusSchema,
      success: BulkCampaignStatusResultSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Bulk update campaign statuses",
        description:
          "Transitions up to 50 campaigns on one ad account through its serial gate. Turning campaigns `active` checks spending authorization, monthly ceiling standing, and `managedAds` allowance. Needs ads:spend (or ads:manage when pausing/archiving).",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getCampaign", "/campaigns/:campaignId", {
      headers: workspaceHeaders,
      params: campaignIdParam,
      query: adAccountQuery,
      success: AdCampaignDetailsSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a campaign",
        description: "Reads one campaign's full details from its ad network. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("updateCampaign", "/campaigns/:campaignId", {
      headers: commandHeaders,
      params: campaignIdParam,
      payload: UpdateCampaignSchema,
      success: AdCampaignDetailsSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a campaign",
        description:
          "Updates mutable fields of a campaign. Budget changes validate currency, rules, `managedAds` allowance, and reserve additional commitment against the monthly ceiling. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteCampaign", "/campaigns/:campaignId", {
      headers: commandHeaders,
      params: campaignIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a campaign",
        description: "Deletes a campaign at its ad network. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("setCampaignStatus", "/campaigns/:campaignId/status", {
      headers: commandHeaders,
      params: campaignIdParam,
      payload: SetAdStatusSchema,
      success: AdCampaignDetailsSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Change a campaign's status",
        description:
          "Transitions a campaign to `active`, `paused`, or `archived`. Activating requires `ads:spend`, owner spending authorization, and `managedAds` allowance; a lost activation answer returns `unconfirmed`. Needs ads:spend (or ads:manage when pausing/archiving).",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("duplicateCampaign", "/campaigns/:campaignId/duplicate", {
      headers: commandHeaders,
      params: campaignIdParam,
      payload: DuplicateAdObjectSchema,
      success: DuplicateAdObjectResultSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Duplicate a campaign",
        description:
          "Duplicates a campaign at its ad network (defaults to `paused`). Activating the copy requires spending authorization and `managedAds` allowance. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdsTree", "/tree", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        since: Schema.optionalKey(AdCalendarDaySchema),
        until: Schema.optionalKey(AdCalendarDaySchema),
        compareSince: Schema.optionalKey(AdCalendarDaySchema),
        compareUntil: Schema.optionalKey(AdCalendarDaySchema),
      },
      success: AdTreeSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get unified campaign -> ad set -> ad tree",
        description:
          "Returns the ad account's full campaign -> ad set -> ad hierarchy with aggregated spend/impression/click/result metrics and optional period-over-period comparison. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAdSets", "/ad-sets", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        campaignId: Schema.optionalKey(Schema.String),
        ...pageQuery(maxAdSetPageSize),
      },
      success: AdSetPageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List ad sets",
        description: `Lists ad sets / ad groups on a connected ad account, optionally filtered by \`campaignId\`, ${defaultAdSetPageSize} a page unless \`limit\` says otherwise. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createAdSet", "/ad-sets", {
      headers: commandHeaders,
      payload: CreateAdSetSchema,
      success: AdSetSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create an ad set",
        description:
          "Creates an ad set under a campaign (defaults to `paused`) after reserving its budget atomically against the monthly ceiling and checking `managedAds` allowance. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdSet", "/ad-sets/:adSetId", {
      headers: workspaceHeaders,
      params: adSetIdParam,
      query: adAccountQuery,
      success: AdSetSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an ad set",
        description: "Reads one ad set's full details from its ad network. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("updateAdSet", "/ad-sets/:adSetId", {
      headers: commandHeaders,
      params: adSetIdParam,
      payload: UpdateAdSetSchema,
      success: AdSetSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update an ad set",
        description:
          "Updates mutable fields of an ad set. Budget increases reserve commitment against the monthly ceiling and check `managedAds` allowance. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteAdSet", "/ad-sets/:adSetId", {
      headers: commandHeaders,
      params: adSetIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete an ad set",
        description: "Deletes an ad set at its ad network. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("setAdSetStatus", "/ad-sets/:adSetId/status", {
      headers: commandHeaders,
      params: adSetIdParam,
      payload: SetAdStatusSchema,
      success: AdSetSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Change an ad set's status",
        description:
          "Transitions an ad set to `active`, `paused`, or `archived`. Activating requires `ads:spend`, owner spending authorization, and `managedAds` allowance. Needs ads:spend (or ads:manage when pausing/archiving).",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("duplicateAdSet", "/ad-sets/:adSetId/duplicate", {
      headers: commandHeaders,
      params: adSetIdParam,
      payload: DuplicateAdObjectSchema,
      success: DuplicateAdObjectResultSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Duplicate an ad set",
        description:
          "Duplicates an ad set at its ad network (defaults to `paused`). Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAlerts", "/alerts", {
      headers: workspaceHeaders,
      query: {
        adAccountId: Schema.optionalKey(Schema.String),
        includeDismissed: Schema.optionalKey(
          Schema.Literals(["true", "false"]).annotate({
            description: "Set to `true` to include dismissed alerts.",
          }),
        ),
      },
      success: AdAlertListSchema,
      error: [...workspaceErrors, AdAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List ads alerts",
        description:
          "Lists actionable ads alerts across the workspace's connected ad accounts (disapproved ads, unusable accounts, unconfirmed boosts, spending cap alerts). Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("dismissAlert", "/alerts/:alertId/dismiss", {
      headers: commandHeaders,
      params: alertIdParam,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AdObjectNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Dismiss an ads alert",
        description:
          "Marks an ads alert as dismissed for this workspace. Needs ads:manage or ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAds", "/", {
      headers: workspaceHeaders,
      query: {
        ...adAccountQuery,
        campaignId: Schema.optionalKey(Schema.String),
        adSetId: Schema.optionalKey(Schema.String),
        ...pageQuery(maxAdPageSize),
      },
      success: AdPageSchema,
      error: [...workspaceErrors, ...networkErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List ads",
        description: `Lists ads on a connected ad account, optionally filtered by \`campaignId\` or \`adSetId\`, ${defaultAdPageSize} a page unless \`limit\` says otherwise. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAd", "/:adId", {
      headers: workspaceHeaders,
      params: adIdParam,
      query: adAccountQuery,
      success: AdSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an ad",
        description: "Reads one ad's full details from its ad network. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("updateAd", "/:adId", {
      headers: commandHeaders,
      params: adIdParam,
      payload: UpdateAdSchema,
      success: AdSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update an ad",
        description:
          "Updates mutable fields (name or creative) of an existing ad. Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteAd", "/:adId", {
      headers: commandHeaders,
      params: adIdParam,
      query: adAccountQuery,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete an ad",
        description: "Deletes an ad at its ad network. Needs ads:spend or ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("setAdStatus", "/:adId/status", {
      headers: commandHeaders,
      params: adIdParam,
      payload: SetAdStatusSchema,
      success: AdSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Change an ad's status",
        description:
          "Transitions an ad to `active`, `paused`, or `archived`. Activating requires `ads:spend`, owner spending authorization, and `managedAds` allowance. Needs ads:spend (or ads:manage when pausing/archiving).",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("duplicateAd", "/:adId/duplicate", {
      headers: commandHeaders,
      params: adIdParam,
      payload: DuplicateAdObjectSchema,
      success: DuplicateAdObjectResultSchema,
      error: spendErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Duplicate an ad",
        description: "Duplicates an ad at its ad network (defaults to `paused`). Needs ads:spend.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAdReview", "/:adId/review", {
      headers: workspaceHeaders,
      params: adIdParam,
      query: adAccountQuery,
      success: AdReviewSchema,
      error: [...workspaceErrors, ...networkErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an ad's review verdict",
        description:
          "Returns the ad network's review status and coded policy/delivery issues for one ad (never raw network error messages). Needs ads:read.",
      }),
    ),
  )
  .annotateMerge(adsDocs)
  .annotateMerge(adNetworkWrites)
  .prefix("/api/v1/ads") {}
