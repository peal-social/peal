import {
  accountsCharge,
  maxMeterAllowanceOf,
  meterAllowanceOf,
  rateCard,
} from "peal-contract/rate-card";
import type { Meter, RateCard } from "peal-contract/rate-card";

/** Quick spend-cap presets in US dollar cents ($0, $10, $25, $50). */
export const spendCapPresetsCents = [0, 1000, 2500, 5000] as const;

/** Quick paid spend-cap presets for the quota-exhausted popup ($10, $25, $50). */
export const exhaustCapPresetsCents = [1000, 2500, 5000] as const;

/** Formats US dollar cents for `locale`. */
export const formatUsdCents = (locale: "en" | "fr", cents: number): string =>
  new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", {
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    style: "currency",
  }).format(cents / 100);

/** Formats US dollar cents always showing two decimals (e.g. `$0.01`, `$0.08`, `$12.00`). */
export const formatUsdExactCents = (locale: "en" | "fr", cents: number): string =>
  new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", {
    currency: "USD",
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    style: "currency",
  }).format(cents / 100);

/** Formats a whole count for `locale`. */
export const formatWholeCount = (locale: "en" | "fr", count: number): string =>
  new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US").format(count);

/** Formats decimal bytes in human-readable units (B, KB, MB, GB). */
export const formatStorageBytes = (locale: "en" | "fr", bytes: number): string => {
  const safe = Math.max(0, bytes);
  const tag = locale === "fr" ? "fr-FR" : "en-US";

  if (safe >= 1_000_000_000) {
    return new Intl.NumberFormat(tag, {
      maximumFractionDigits: safe % 1_000_000_000 === 0 ? 0 : 1,
      style: "unit",
      unit: "gigabyte",
    }).format(safe / 1_000_000_000);
  }

  if (safe >= 1_000_000) {
    return new Intl.NumberFormat(tag, {
      maximumFractionDigits: 1,
      style: "unit",
      unit: "megabyte",
    }).format(safe / 1_000_000);
  }

  if (safe >= 1_000) {
    return new Intl.NumberFormat(tag, {
      maximumFractionDigits: 0,
      style: "unit",
      unit: "kilobyte",
    }).format(safe / 1_000);
  }

  return new Intl.NumberFormat(tag, {
    maximumFractionDigits: 0,
    style: "unit",
    unit: "byte",
  }).format(safe);
};

/**
 * Monotonic peak connected accounts for the current UTC calendar month:
 * never falls below the highest daily peak already observed in `dailyPeaks`.
 */
export const peakAccountsOf = (
  connected: number,
  dailyPeaks: Readonly<Record<string, number>> | undefined,
): number => {
  let peak = Math.max(0, connected);

  if (dailyPeaks !== undefined) {
    for (const value of Object.values(dailyPeaks)) {
      if (value > peak) {
        peak = value;
      }
    }
  }

  return peak;
};

/**
 * Media storage allowance in decimal bytes for a billing account,
 * derived from `rateCard.storage`.
 */
export const storageAllowanceOf = (
  connectedAccounts: number,
  hasPaymentMethod: boolean,
  card: RateCard = rateCard,
): number =>
  hasPaymentMethod
    ? Math.max(card.storage.minimum, Math.max(0, connectedAccounts) * card.storage.perAccount)
    : card.storage.withoutPaymentMethod;

/** Estimated account-days charge in cents for the current month. */
export const estimatedAccountChargeCents = (
  accountDays: number,
  card: RateCard = rateCard,
): number => accountsCharge(Math.max(0, accountDays), "usd", card);

/** First UTC date (`YYYY-MM-DD`) of the month following `month` (`YYYY-MM`). */
export const nextResetIsoDateOf = (month: string): string => {
  const parts = month.split("-");
  const year = Number.parseInt(parts[0] ?? "2026", 10);
  const mon = Number.parseInt(parts[1] ?? "1", 10);

  if (!Number.isFinite(year) || !Number.isFinite(mon)) {
    return "2027-01-01";
  }

  const nextYear = mon >= 12 ? year + 1 : year;
  const nextMonth = mon >= 12 ? 1 : mon + 1;

  return `${String(nextYear)}-${String(nextMonth).padStart(2, "0")}-01`;
};

/** Whole UTC calendar days remaining from `today` (`YYYY-MM-DD`) until the 1st of next month. */
export const daysUntilResetOf = (today: string): number => {
  const parts = today.split("-");
  const year = Number.parseInt(parts[0] ?? "2026", 10);
  const mon = Number.parseInt(parts[1] ?? "1", 10);
  const day = Number.parseInt(parts[2] ?? "1", 10);

  if (!Number.isFinite(year) || !Number.isFinite(mon) || !Number.isFinite(day)) {
    return 1;
  }

  const startMs = Date.UTC(year, mon - 1, day);
  const nextMonthMs = Date.UTC(mon >= 12 ? year + 1 : year, mon >= 12 ? 0 : mon, 1);

  return Math.max(1, Math.round((nextMonthMs - startMs) / 86_400_000));
};

/** Summary of one meter's allowance, usage, remaining count, and progress percentage. */
export interface MeterUsageSummary {
  readonly meter: Meter;
  readonly used: number;
  readonly included: number;
  readonly remaining: number;
  readonly percent: number;
  readonly billed: number;
  readonly chargeCents: number;
  readonly perAccountAllowance: number | null;
  readonly maxAllowance: number;
  readonly effectiveAccounts: number;
}

/** Computes a single meter's usage breakdown against `rateCard`. */
export const meterSummaryOf = (options: {
  readonly card?: RateCard;
  readonly chargeCents: number;
  readonly billed: number;
  readonly hasPaymentMethod: boolean;
  readonly meter: Meter;
  readonly peakAccounts: number;
  readonly used: number;
}): MeterUsageSummary => {
  const card = options.card ?? rateCard;
  const terms = card.meters[options.meter];
  const included = meterAllowanceOf(
    options.meter,
    options.peakAccounts,
    options.hasPaymentMethod,
    card,
  );
  const remaining = Math.max(0, included - options.used);
  const percent =
    included <= 0
      ? options.used > 0
        ? 100
        : 0
      : Math.min(100, Math.round((options.used / included) * 100));
  const effectiveAccounts =
    terms.perAccountCap === undefined
      ? 1
      : Math.min(terms.perAccountCap, Math.max(1, options.peakAccounts));

  return {
    billed: options.billed,
    chargeCents: options.chargeCents,
    effectiveAccounts,
    included,
    maxAllowance: maxMeterAllowanceOf(options.meter, card),
    meter: options.meter,
    perAccountAllowance: terms.perAccountCap === undefined ? null : terms.allowance,
    percent,
    remaining,
    used: options.used,
  };
};

/** Formats a dollar amount input string from cents (e.g. `2500` -> `"25"`, `1050` -> `"10.50"`). */
export const dollarsInputOfCents = (cents: number): string =>
  cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
