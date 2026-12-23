import type { AdNetwork } from "@peal/shared/Ads";
import { currencyOffset } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";

const CURRENCY_SYMBOLS = new Map<string, string>([
  ["EUR", "€"],
  ["GBP", "£"],
  ["JPY", "¥"],
  ["KRW", "₩"],
  ["USD", "$"],
]);

const groupThousands = (digits: string): string => digits.replaceAll(/\B(?=(\d{3})+(?!\d))/gu, ",");

const splitMinorUnits = (minorUnits: number, currency: string) => {
  const code = currency.trim().toUpperCase() || "USD";
  const offset = currencyOffset(code);
  const absoluteMinor = Math.abs(Math.round(minorUnits));
  const sign = minorUnits < 0 ? "-" : "";

  return { absoluteMinor, code, offset, sign };
};

/**
 * Engine-independent ISO-4217 currency formatting from integer minor units.
 * Respects 0-decimal (e.g. JPY), 2-decimal (e.g. USD/EUR), and 3-decimal (e.g. KWD) currencies
 * with zero `Intl` locale drift.
 */
export const formatMinorCurrency = (
  minorUnits: number,
  currency: string,
  options?: { readonly showZeroDecimals?: boolean },
): string => {
  const { absoluteMinor, code, offset, sign } = splitMinorUnits(minorUnits, currency);
  const symbol = CURRENCY_SYMBOLS.get(code);
  const prefix = symbol !== undefined ? symbol : `${code} `;

  if (offset === 1) {
    return `${sign}${prefix}${groupThousands(String(absoluteMinor))}`;
  }

  const decimalDigits = offset === 1000 ? 3 : 2;
  const major = Math.floor(absoluteMinor / offset);
  const remainder = absoluteMinor % offset;
  const groupedMajor = groupThousands(String(major));

  if (remainder === 0 && options?.showZeroDecimals !== true) {
    return `${sign}${prefix}${groupedMajor}`;
  }

  return `${sign}${prefix}${groupedMajor}.${String(remainder).padStart(decimalDigits, "0")}`;
};

/**
 * Formats an exact major-unit decimal string from integer minor units for `<input type="number">`
 * without rounding fractional minor units to whole currency units.
 */
export const minorUnitsToInputString = (minorUnits: number, currency: string): string => {
  const { absoluteMinor, offset, sign } = splitMinorUnits(minorUnits, currency);

  if (offset === 1) {
    return `${sign}${String(absoluteMinor)}`;
  }

  const decimalDigits = offset === 1000 ? 3 : 2;
  const major = Math.floor(absoluteMinor / offset);
  const remainder = absoluteMinor % offset;

  if (remainder === 0) {
    return `${sign}${String(major)}`;
  }

  const trimmedFraction = String(remainder).padStart(decimalDigits, "0").replace(/0+$/u, "");

  return `${sign}${String(major)}.${trimmedFraction}`;
};

/**
 * Aggregates and formats minor-unit amounts grouped strictly by ISO-4217 currency code.
 * Never sums amounts across distinct currencies.
 */
export const formatCurrencyMinorTotals = (
  entries: readonly { readonly amount: number; readonly currency: string }[],
  options?: { readonly emptyCurrency?: string; readonly showZeroDecimals?: boolean },
): string => {
  if (entries.length === 0) {
    return formatMinorCurrency(0, options?.emptyCurrency ?? "USD", options);
  }

  const totalsByCurrency = new Map<string, number>();
  for (const entry of entries) {
    const code = entry.currency.trim().toUpperCase() || "USD";
    totalsByCurrency.set(code, (totalsByCurrency.get(code) ?? 0) + entry.amount);
  }

  return [...totalsByCurrency.entries()]
    .map(([code, amount]) => formatMinorCurrency(amount, code, options))
    .join(" · ");
};

/** Engine-independent USD currency formatting from integer cents (English/USD-only). */
export const formatUsdCents = (
  cents: number,
  options?: { readonly showZeroDecimals?: boolean },
): string => formatMinorCurrency(cents, "USD", options);

/** Engine-independent compact integer formatting (e.g. 12480 -> "12.5k", 999960 -> "1M"). */
export const formatCompactCount = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";

  if (abs >= 999_950) {
    return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/u, "")}M`;
  }

  if (abs >= 1000) {
    return `${sign}${(abs / 1000).toFixed(1).replace(/\.0$/u, "")}k`;
  }

  return `${sign}${String(Math.round(abs))}`;
};

/** Engine-independent integer formatting with US thousands commas (zero `Intl` locale drift). */
export const formatInteger = (value: number): string =>
  String(Math.round(value)).replaceAll(/\B(?=(\d{3})+(?!\d))/gu, ",");

/** Derives a 2-character uppercase monogram from a workspace or user display name. */
export const initialsOf = (name: string): string => {
  const parts = name
    .trim()
    .split(/\s+/u)
    .filter((part) => part.length > 0);
  const first = parts[0]?.[0] ?? "P";
  const second = parts[1]?.[0] ?? parts[0]?.[1] ?? "L";

  return `${first}${second}`.toUpperCase();
};

/** Formats table/list viewing count footers without ever showing "Viewing 1–0 of N". */
export const formatViewingCount = (
  shown: number,
  total: number,
  singular: string,
  plural = `${singular}s`,
): string => {
  const noun = total === 1 ? singular : plural;

  if (shown === 0) {
    return `Viewing 0 of ${String(total)} ${noun}`;
  }

  return `Viewing 1–${String(shown)} of ${String(total)} ${noun}`;
};

export interface PlatformMeta {
  readonly badgeClass: string;
  readonly dotClass: string;
  readonly label: string;
  readonly shortLabel: string;
}

const calmPlatformChip =
  "border-zinc-200/90 bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300";

/** Display labels and calm uniform styling for all 8 supported social networks. */
export const socialPlatformMeta: Readonly<Record<SocialPlatform, PlatformMeta>> = {
  bluesky: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-[#415eee]",
    label: "Bluesky",
    shortLabel: "BSKY",
  },
  facebook: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-[#2840bd]",
    label: "Facebook",
    shortLabel: "FB",
  },
  instagram: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-[#9278f5]",
    label: "Instagram",
    shortLabel: "IG",
  },
  linkedin: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-[#415eee]",
    label: "LinkedIn",
    shortLabel: "IN",
  },
  threads: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-zinc-900 dark:bg-zinc-100",
    label: "Threads",
    shortLabel: "TH",
  },
  tiktok: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-zinc-900 dark:bg-zinc-100",
    label: "TikTok",
    shortLabel: "TT",
  },
  x: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-zinc-900 dark:bg-zinc-100",
    label: "X",
    shortLabel: "X",
  },
  youtube: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-red-500",
    label: "YouTube",
    shortLabel: "YouTube",
  },
};

/** Display metadata for the 4 supported paid ad networks. */
export const adNetworkMeta: Readonly<Record<AdNetwork, PlatformMeta>> = {
  google: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-amber-500",
    label: "Google Ads",
    shortLabel: "GADS",
  },
  meta: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-[#9278f5]",
    label: "Meta Ads",
    shortLabel: "META",
  },
  tiktok: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-zinc-900 dark:bg-zinc-100",
    label: "TikTok Ads",
    shortLabel: "TTADS",
  },
  x: {
    badgeClass: calmPlatformChip,
    dotClass: "bg-zinc-900 dark:bg-zinc-100",
    label: "X Ads",
    shortLabel: "XADS",
  },
};
