import type { RunningDailyBudget } from "@peal/domain";
import type {
  AdBudgetLevel,
  AdCampaignStatus,
  AdChangeKind,
  AdNetwork,
  AttributionWindow,
  AttributionWindowSource,
  Iso4217Currency,
} from "@peal/shared/Ads";
import { formatMinorUnits, Iso4217Currency as Iso4217CurrencySchema } from "@peal/shared/Ads";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** Formats canonical minor units in the account's native currency for diagnostic error messages. */
export const formatAdMinorUnits = formatMinorUnits;

const DOLLAR_BUDGET_RE = /^\$\s*(\d+(?:\.\d{1,2})?)(?:\s*(?:\/\s*day|per\s+day|usd))?$/iu;
const INTEGER_CENTS_RE = /^\d+$/u;
const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const STATUS_401_RE = /\b401\b/u;
const STATUS_403_RE = /\b403\b/u;
const STATUS_429_RE = /\b429\b/u;
const STATUS_4XX_RE = /\b(?:400|404|409|422)\b/u;
const STATUS_5XX_RE = /\b(?:500|502|503|504)\b/u;

export const AdAdapterErrorKind = Schema.Literals([
  "auth_expired",
  "rate_limited",
  "invalid_request",
  "permission_denied",
  "network_error",
  "unknown",
]);
export type AdAdapterErrorKind = typeof AdAdapterErrorKind.Type;

export const adAdapterErrorCounter = Metric.counter("peal.ads.adapter_errors", {
  description: "Total Meta/Google Ads adapter errors by network and error kind",
  incremental: true,
});

/**
 * Parses a daily ad budget in USD cents from either an explicit `proposedDailyBudgetCents`
 * integer or an unambiguous string (`"$50"`, `"$50.25/day"`, or raw integer cents `"5000"`).
 * Fails closed on ambiguous or malformed strings (such as `"$50 -> $60"`) to prevent accidental overspend.
 */
export const parseProposedDailyBudgetCents = (
  network: AdNetwork,
  proposedDailyBudgetCents: number | undefined,
  proposedValue: string,
): Effect.Effect<number, AdAdapterError> => {
  if (proposedDailyBudgetCents !== undefined) {
    if (!Number.isFinite(proposedDailyBudgetCents) || proposedDailyBudgetCents < 0) {
      return Effect.fail(
        new AdAdapterError({
          kind: "invalid_request",
          network,
          reason: `Invalid proposedDailyBudgetCents: ${String(proposedDailyBudgetCents)}`,
        }),
      );
    }

    return Effect.succeed(Math.round(proposedDailyBudgetCents));
  }

  const trimmed = proposedValue.trim();
  const dollarMatch = DOLLAR_BUDGET_RE.exec(trimmed);
  if (dollarMatch !== null && dollarMatch[1] !== undefined) {
    const parsed = Number(dollarMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Effect.succeed(Math.round(parsed * 100));
    }
  }

  if (INTEGER_CENTS_RE.test(trimmed)) {
    const parsedCents = Number.parseInt(trimmed, 10);
    if (Number.isSafeInteger(parsedCents) && parsedCents >= 0) {
      return Effect.succeed(parsedCents);
    }
  }

  return Effect.fail(
    new AdAdapterError({
      kind: "invalid_request",
      network,
      reason: `Ambiguous or invalid daily budget value "${proposedValue}"; provide proposedDailyBudgetCents or "$<amount>[/day]"`,
    }),
  );
};

export class AdAdapterError extends Schema.TaggedError<
  AdAdapterError,
  { readonly brand: unique symbol }
>()("AdAdapterError", {
  kind: AdAdapterErrorKind,
  network: Schema.String,
  /** Set only when it is certain that the ad network was left as it was. */
  nothingWritten: Schema.optionalKey(Schema.Literal(true)),
  reason: Schema.String,
}) {}

export interface DistilledAdErrorLike {
  readonly _tag?: string;
  readonly code?: number | string;
  readonly message?: string;
  readonly reason?: string;
  readonly status?: number | string;
  readonly statusCode?: number;
}

export type DistilledAdErrorInput =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | Error
  | AdAdapterError
  | DistilledAdErrorLike
  | null
  | undefined;

const StructuredAdErrorSchema = Schema.Struct({
  _tag: Schema.optional(Schema.String),
  code: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  message: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  statusCode: Schema.optional(Schema.Finite),
});

const AD_ERROR_TAG_KINDS: ReadonlyMap<string, AdAdapterErrorKind> = new Map([
  ["BadGateway", "network_error"],
  ["BadRequest", "invalid_request"],
  ["Conflict", "invalid_request"],
  ["DeadlineExceeded", "network_error"],
  ["Forbidden", "permission_denied"],
  ["GatewayTimeout", "network_error"],
  ["InternalServerError", "network_error"],
  ["InvalidArgument", "invalid_request"],
  ["Locked", "network_error"],
  ["NotFound", "invalid_request"],
  ["PermissionDenied", "permission_denied"],
  ["ResourceExhausted", "rate_limited"],
  ["ServiceUnavailable", "network_error"],
  ["TooManyRequests", "rate_limited"],
  ["Unauthenticated", "auth_expired"],
  ["Unauthorized", "auth_expired"],
  ["Unavailable", "network_error"],
  ["UnprocessableEntity", "invalid_request"],
]);

const classifyAdErrorByStatus = (status: number): AdAdapterErrorKind | null => {
  if (status === 401) {
    return "auth_expired";
  }
  if (status === 403) {
    return "permission_denied";
  }
  if (status === 429) {
    return "rate_limited";
  }
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return "invalid_request";
  }
  if (status >= 500 && status < 600) {
    return "network_error";
  }
  return null;
};

const classifyAdErrorByMessage = (message: string): AdAdapterErrorKind => {
  const lower = message.toLowerCase();

  if (
    STATUS_429_RE.test(lower) ||
    lower.includes("rate limit") ||
    lower.includes("too many requests") ||
    lower.includes("toomanyrequests") ||
    lower.includes("quota exceeded") ||
    lower.includes("resource_exhausted")
  ) {
    return "rate_limited";
  }

  if (
    STATUS_401_RE.test(lower) ||
    lower.includes("unauthenticated") ||
    lower.includes("unauthorized") ||
    lower.includes("access token") ||
    lower.includes("refresh token") ||
    lower.includes("token expired") ||
    lower.includes("token_expired") ||
    lower.includes("expired token") ||
    lower.includes("invalid token") ||
    lower.includes("invalid_token") ||
    lower.includes("token revoked") ||
    lower.includes("oauth") ||
    lower.includes("session has expired")
  ) {
    return "auth_expired";
  }

  if (
    STATUS_403_RE.test(lower) ||
    lower.includes("forbidden") ||
    lower.includes("permission_denied") ||
    lower.includes("permission denied") ||
    lower.includes("insufficient permission") ||
    lower.includes("not authorized") ||
    lower.includes("cross-account")
  ) {
    return "permission_denied";
  }

  if (
    STATUS_4XX_RE.test(lower) ||
    lower.includes("badrequest") ||
    lower.includes("bad request") ||
    lower.includes("invalid") ||
    lower.includes("ambiguous") ||
    lower.includes("unsupported") ||
    lower.includes("unprocessable") ||
    lower.includes("malformed")
  ) {
    return "invalid_request";
  }

  if (
    STATUS_5XX_RE.test(lower) ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("econnreset") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("fetch failed") ||
    lower.includes("network") ||
    lower.includes("socket") ||
    lower.includes("bad gateway") ||
    lower.includes("service unavailable") ||
    lower.includes("unavailable")
  ) {
    return "network_error";
  }

  return "unknown";
};

const formatAdFallbackValue = (error: DistilledAdErrorInput): string => {
  try {
    const serialized = JSON.stringify(error);
    if (serialized !== undefined && serialized.length > 0 && serialized !== "{}") {
      return serialized;
    }
  } catch {
    // Circular or non-JSON-serializable value; fall back below.
  }

  return "Unknown upstream ad adapter error";
};

const formatAdErrorReason = (
  error: DistilledAdErrorInput,
  structured: typeof StructuredAdErrorSchema.Type | undefined,
): string => {
  if (Schema.is(Schema.String)(error)) {
    return error;
  }

  if (structured !== undefined) {
    const tag = structured._tag;
    const detail = structured.message ?? structured.reason;
    if (tag !== undefined && detail !== undefined && detail.length > 0) {
      return `${tag}: ${detail}`;
    }
    if (detail !== undefined && detail.length > 0) {
      return detail;
    }
    if (tag !== undefined) {
      return tag;
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return formatAdFallbackValue(error);
};

/** What the ad network itself answered, or `null` when the failure carries no answer to go by. */
const answeredKindOf = (
  structured: typeof StructuredAdErrorSchema.Type | undefined,
): AdAdapterErrorKind | null => {
  const tagKind =
    structured?._tag !== undefined ? (AD_ERROR_TAG_KINDS.get(structured._tag) ?? null) : null;
  if (tagKind !== null) {
    return tagKind;
  }

  const statusCode = [structured?.status, structured?.statusCode, structured?.code].find(
    (value): value is number => Schema.is(Schema.Finite)(value),
  );

  return statusCode !== undefined ? classifyAdErrorByStatus(statusCode) : null;
};

const decodeStructuredAdError = (error: DistilledAdErrorInput) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(StructuredAdErrorSchema)(error));

/**
 * Classifies an upstream Meta/Google Ads SDK error into a structured `AdAdapterError`
 * matching `SocialAdapter.ts`'s tag -> HTTP status -> message classification pipeline.
 */
export const classifyAdAdapterError = (
  network: AdNetwork,
  error: DistilledAdErrorInput,
): AdAdapterError => {
  if (Schema.is(AdAdapterError)(error)) {
    return error;
  }

  const structured = decodeStructuredAdError(error);
  const reason = formatAdErrorReason(error, structured);

  return new AdAdapterError({
    kind: answeredKindOf(structured) ?? classifyAdErrorByMessage(reason),
    network,
    reason,
  });
};

/** The same failure, once it is certain that the ad network was left as it was. */
export const withNothingWritten = ({ kind, network, reason }: AdAdapterError): AdAdapterError =>
  new AdAdapterError({ kind, network, nothingWritten: true, reason });

/** Runs what comes before the first write to an ad network, so its failures say nothing changed. */
export const beforeWriting = <A, R>(
  effect: Effect.Effect<A, AdAdapterError, R>,
): Effect.Effect<A, AdAdapterError, R> => Effect.mapError(effect, withNothingWritten);

/**
 * Classifies the failure of a write. One the ad network refused changed nothing. Without an answer,
 * or with a server error, it may have gone through.
 */
export const classifyAdWriteError = (
  network: AdNetwork,
  error: DistilledAdErrorInput,
): AdAdapterError => {
  const answeredKind = answeredKindOf(decodeStructuredAdError(error));
  const classified = classifyAdAdapterError(network, error);

  return answeredKind === null || answeredKind === "network_error"
    ? classified
    : withNothingWritten(classified);
};

/**
 * Shared runner providing credentials + SSRF-guarded `HttpClient` to a `@distilled.cloud/*`
 * ad SDK operation and mapping errors through `classifyAdAdapterError`.
 */
export const runAdDistilled = <
  A,
  E extends DistilledAdErrorInput,
  C,
  CE extends DistilledAdErrorInput = never,
>(
  network: AdNetwork,
  credentials: Layer.Layer<C, CE>,
  httpClient: HttpClient.HttpClient,
  effect: Effect.Effect<A, E, C | HttpClient.HttpClient>,
): Effect.Effect<A, AdAdapterError> =>
  effect.pipe(
    Effect.provide(credentials),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.mapError((error) => classifyAdAdapterError(network, error)),
  );

/**
 * Increments `peal.ads.adapter_errors` tagged by `network` and `kind`.
 */
export const recordAdAdapterErrorMetric = (error: AdAdapterError): Effect.Effect<void> =>
  Metric.update(
    adAdapterErrorCounter.pipe(
      Metric.withAttributes({
        kind: error.kind,
        network: error.network,
      }),
    ),
    1,
  );

/**
 * Validates and normalizes an ISO-4217 currency code (uppercase 3 letters).
 * Returns `undefined` when absent or malformed.
 */
export const normalizeAdCurrency = (
  raw: string | null | undefined,
): Iso4217Currency | undefined => {
  if (raw === null || raw === undefined) {
    return undefined;
  }

  const maybeCurrency = Schema.decodeOption(Iso4217CurrencySchema)(raw.trim().toUpperCase());

  return Option.isSome(maybeCurrency) ? maybeCurrency.value : undefined;
};

/**
 * Fails closed when an ad account's native ISO-4217 currency is unknown or invalid so we never
 * silently assume `"USD"` and mis-scale non-USD (JPY, HUF, COP, IDR, KWD, EUR) budgets or spend.
 */
export const requireAdCurrency = (
  network: AdNetwork,
  rawCurrency: string | null | undefined,
): Effect.Effect<Iso4217Currency, AdAdapterError> => {
  const normalized = normalizeAdCurrency(rawCurrency);

  return normalized !== undefined
    ? Effect.succeed(normalized)
    : Effect.fail(
        new AdAdapterError({
          kind: "invalid_request",
          network,
          reason:
            "Ad account currency is unknown; sync or reconnect the ad account before executing ad operations.",
        }),
      );
};

/** Validates a `YYYY-MM-DD` calendar date string. */
export const isValidIsoDay = (value: string): boolean => {
  const match = ISO_DAY_RE.exec(value);
  if (match === null) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = DateTime.make({ day, month, year });
  if (Option.isNone(parsed)) {
    return false;
  }

  const parts = DateTime.toPartsUtc(parsed.value);

  return parts.year === year && parts.month === month && parts.day === day;
};

/** Validates inclusive `YYYY-MM-DD` daily metric query bounds (`since <= until`). */
export const validateDailyMetricRange = (
  network: AdNetwork,
  { since, until }: { readonly since: string; readonly until: string },
): Effect.Effect<{ readonly since: string; readonly until: string }, AdAdapterError> => {
  if (!isValidIsoDay(since) || !isValidIsoDay(until) || since > until) {
    return Effect.fail(
      new AdAdapterError({
        kind: "invalid_request",
        network,
        reason: `Invalid daily metrics date range: since="${since}", until="${until}" (expected YYYY-MM-DD with since <= until)`,
      }),
    );
  }

  return Effect.succeed({ since, until });
};

export interface AdCredentials {
  readonly accessToken: Redacted.Redacted<string>;
  /** Native ISO-4217 currency of the connected ad account (absent when unknown/legacy; writes fail closed). */
  readonly currency?: string;
  readonly externalAccountId: string;
  /** Optional Google Ads manager account ID (`loginCustomerId`). */
  readonly loginCustomerId?: string;
}

export interface AdCampaignMetricRow {
  readonly allConversions?: number | null;
  readonly attributionWindow: AttributionWindow;
  readonly attributionWindowSource?: AttributionWindowSource;
  readonly budgetLevel?: AdBudgetLevel;
  readonly campaignName: string;
  readonly campaignStatus?: AdCampaignStatus;
  readonly clicks: number;
  readonly conversionAction: string;
  readonly conversionValueUsdCents: number | null;
  readonly conversions: number;
  readonly currency?: string;
  /** In minor units. `null` when the campaign has no daily budget. */
  readonly dailyBudgetCents?: number | null;
  readonly externalCampaignId: string;
  readonly impressions: number;
  readonly network: AdNetwork;
  readonly spendUsdCents: number;
}

export interface DailyAdCampaignMetricRow extends Omit<
  AdCampaignMetricRow,
  "conversionValueUsdCents" | "currency" | "spendUsdCents"
> {
  readonly conversionValueMinorUnits: number | null;
  readonly currency: Iso4217Currency;
  readonly day: string;
  readonly reach: number | null;
  readonly spendMinorUnits: number;
}

export interface ApplyAdChangeInput {
  readonly credentials: AdCredentials;
  /** The live daily budget the owner approved the change from. */
  readonly currentDailyBudgetCents?: number;
  readonly field: string;
  readonly kind: AdChangeKind;
  /** Set when an earlier run may have written this change, or a part of it. */
  readonly mayHaveRunBefore?: true;
  /** Marks what a change creates, so a later run finds it instead of creating it twice. */
  readonly proposalId?: string;
  readonly proposedDailyBudgetCents?: number;
  readonly proposedValue: string;
  /** A `MetaBoostSpec` as JSON. */
  readonly specJson?: string;
  readonly targetRef: string;
}

export interface ApplyAdChangeResult {
  readonly liveVerifiedValue: string;
  readonly previousValueSnapshot: string;
}

/** Lists running budgets, adding up the ones of a campaign and leaving out the empty ones. */
export const runningBudgetsOf = (
  items: readonly { readonly dailyBudgetCents: number | null; readonly targetRef: string }[],
): readonly RunningDailyBudget[] => {
  const byCampaign = new Map<string, number>();
  for (const item of items) {
    if (item.targetRef !== "" && item.dailyBudgetCents !== null && item.dailyBudgetCents > 0) {
      byCampaign.set(item.targetRef, (byCampaign.get(item.targetRef) ?? 0) + item.dailyBudgetCents);
    }
  }

  return [...byCampaign].map(([targetRef, dailyBudgetCents]) => ({
    dailyBudgetCents,
    targetRef,
  }));
};

/** One campaign as the ad network reports it now, in the account's own minor units. */
export interface LiveCampaignBudget {
  readonly active: boolean;
  readonly budgetLevel?: AdBudgetLevel;
  /** The network's id for the budget itself. Campaigns that share a budget share this. */
  readonly budgetRef: string;
  /** Canonical campaign reference matching `fetchRunningBudgets` when the proposal used a shorthand ID. */
  readonly canonicalTargetRef?: string;
  /** `null` when the campaign has no daily budget of its own. */
  readonly dailyBudgetCents: number | null;
  /** What the ad network calls the campaign. */
  readonly targetName?: string;
}

/**
 * Returns the budget a change starts from, and refuses to change one that moved since the owner
 * approved it, so the budget they saw is the one that is replaced. A change can be delivered again
 * after it ran. The live budget is then the one it set, and it still started from the approved one.
 */
export const requireApprovedCurrentBudget = (
  network: AdNetwork,
  liveDailyBudgetCents: number,
  change: Pick<ApplyAdChangeInput, "currentDailyBudgetCents" | "proposedDailyBudgetCents">,
  currency: string,
): Effect.Effect<number, AdAdapterError> => {
  const approvedCents = change.currentDailyBudgetCents;

  if (approvedCents === undefined || liveDailyBudgetCents === approvedCents) {
    return Effect.succeed(liveDailyBudgetCents);
  }

  return liveDailyBudgetCents === change.proposedDailyBudgetCents
    ? Effect.succeed(approvedCents)
    : Effect.fail(
        new AdAdapterError({
          kind: "invalid_request",
          network,
          nothingWritten: true,
          reason: `The campaign's daily budget is now ${formatMinorUnits(liveDailyBudgetCents, currency)}, not the ${formatMinorUnits(approvedCents, currency)} this change was approved from. Propose it again.`,
        }),
      );
};

/** What each ad network calls a campaign that runs and one that is stopped. */
const CAMPAIGN_STATUSES: Record<AdNetwork, { readonly off: string; readonly on: string }> = {
  google: { off: "PAUSED", on: "ENABLED" },
  meta: { off: "PAUSED", on: "ACTIVE" },
  tiktok: { off: "DISABLE", on: "ENABLE" },
  x: { off: "PAUSED", on: "ACTIVE" },
};

/**
 * What a rollback puts back after a change that may have run before. An earlier run can have started
 * or stopped the campaign already, and then the status read before this run is the one it set.
 */
export const previousValueBeforeAnyRun = (
  network: AdNetwork,
  kind: AdChangeKind,
  { liveVerifiedValue, previousValueSnapshot }: ApplyAdChangeResult,
): string => {
  const { off, on } = CAMPAIGN_STATUSES[network];

  if (previousValueSnapshot !== liveVerifiedValue) {
    return previousValueSnapshot;
  }
  if (kind === "resumeCampaign") {
    return off;
  }

  return kind === "pauseCampaign" ? on : previousValueSnapshot;
};

/** Refuses a rollback that would leave a campaign running on more than the owner's limits allow. */
export const requireRollbackWithinLimit = (
  network: AdNetwork,
  {
    restoredDailyBudgetCents,
    maxDailyBudgetCents,
    currency,
  }: {
    readonly restoredDailyBudgetCents: number | null;
    readonly maxDailyBudgetCents: number | undefined;
    readonly currency: string;
  },
): Effect.Effect<void, AdAdapterError> => {
  if (maxDailyBudgetCents === undefined) {
    return Effect.void;
  }

  return restoredDailyBudgetCents !== null && restoredDailyBudgetCents <= maxDailyBudgetCents
    ? Effect.void
    : Effect.fail(
        new AdAdapterError({
          kind: "invalid_request",
          network,
          reason: `Refusing to roll back: the campaign would run on ${restoredDailyBudgetCents === null ? "an unknown daily budget" : formatMinorUnits(restoredDailyBudgetCents, currency)}, above the ${formatMinorUnits(maxDailyBudgetCents, currency)} allowed`,
        }),
      );
};

export interface RollbackAdChangeInput {
  readonly credentials: AdCredentials;
  readonly field: string;
  /** The highest daily budget the campaign may run on afterwards. */
  readonly maxDailyBudgetCents?: number;
  readonly previousValueSnapshot: string;
  readonly targetRef: string;
}

export interface RollbackAdChangeResult {
  /** What the ad network reported once the rollback was sent. */
  readonly liveVerifiedValue?: string;
  readonly reverted: boolean;
}

/** Refuses to call a rollback done until the ad network itself reports what it was to put back. */
export const requireRolledBack = (
  network: AdNetwork,
  {
    expectedValue,
    isRestored,
    liveValue,
  }: {
    readonly expectedValue: string;
    readonly isRestored: boolean;
    readonly liveValue: string;
  },
): Effect.Effect<RollbackAdChangeResult, AdAdapterError> =>
  isRestored
    ? Effect.succeed({ liveVerifiedValue: liveValue, reverted: true })
    : Effect.fail(
        new AdAdapterError({
          kind: "unknown",
          network,
          reason: `Post-rollback live verification mismatch: expected "${expectedValue}", got "${liveValue}"`,
        }),
      );

export interface AdNetworkAdapter {
  readonly applyAndVerify: (
    input: ApplyAdChangeInput,
  ) => Effect.Effect<ApplyAdChangeResult, AdAdapterError>;
  readonly fetchAccountCurrency?: (
    credentials: AdCredentials,
  ) => Effect.Effect<Iso4217Currency | null, AdAdapterError>;
  /**
   * What the account spent this month, in minor units, where the campaign snapshots leave out what
   * deleted or archived campaigns spent. Without it, the snapshots add up to the month's spend.
   */
  readonly fetchMonthSpend?: (credentials: AdCredentials) => Effect.Effect<number, AdAdapterError>;
  /** Every daily budget that runs now, in minor units, with the campaigns that spend from it. */
  readonly fetchRunningBudgets?: (
    credentials: AdCredentials,
  ) => Effect.Effect<readonly RunningDailyBudget[], AdAdapterError>;
  readonly fetchCampaignSnapshots: (input: {
    readonly attributionWindow: AttributionWindow;
    readonly conversionAction: string;
    readonly credentials: AdCredentials;
  }) => Effect.Effect<readonly AdCampaignMetricRow[], AdAdapterError>;
  readonly fetchDailyCampaignMetrics?: (input: {
    readonly attributionWindow: AttributionWindow;
    readonly conversionAction: string;
    readonly credentials: AdCredentials;
    readonly since: string;
    readonly until: string;
  }) => Effect.Effect<readonly DailyAdCampaignMetricRow[], AdAdapterError>;
  readonly network: AdNetwork;
  /** Reads one report row to prove the token still works, without needing the currency. */
  readonly probeReportAccess?: (credentials: AdCredentials) => Effect.Effect<void, AdAdapterError>;
  readonly readCampaignBudget: (input: {
    readonly credentials: AdCredentials;
    readonly targetRef: string;
  }) => Effect.Effect<LiveCampaignBudget, AdAdapterError>;
  readonly rollbackChange: (
    input: RollbackAdChangeInput,
  ) => Effect.Effect<RollbackAdChangeResult, AdAdapterError>;
}

export interface AdAdapterRegistryShape {
  readonly get: (network: AdNetwork) => AdNetworkAdapter;
}

/**
 * Registry providing Effect-native `@distilled.cloud/*` Meta Ads & Google Ads v26 adapters.
 */
export class AdAdapterRegistry extends Context.Service<AdAdapterRegistry, AdAdapterRegistryShape>()(
  "Peal/AdAdapterRegistry",
) {}

export interface AdCredentialStoreShape {
  readonly resolve: (
    adAccountId: string,
    expected?: { readonly network?: AdNetwork; readonly workspaceId?: string },
  ) => Effect.Effect<AdCredentials, AdAdapterError>;
}

/**
 * Vault lookup resolving encrypted OAuth credentials for a connected ad account at execution time.
 */
export class AdCredentialStore extends Context.Service<AdCredentialStore, AdCredentialStoreShape>()(
  "Peal/AdCredentialStore",
) {}
