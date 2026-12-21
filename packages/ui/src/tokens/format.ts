import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";

/** Engine-independent USD currency formatting from integer cents (English/USD-only). */
export const formatUsdCents = (
  cents: number,
  options?: { readonly showZeroDecimals?: boolean },
): string => {
  const negative = cents < 0;
  const absoluteCents = Math.abs(Math.round(cents));
  const dollars = Math.floor(absoluteCents / 100);
  const remainder = absoluteCents % 100;
  const groupedDollars = String(dollars).replaceAll(/\B(?=(\d{3})+(?!\d))/gu, ",");
  const sign = negative ? "-" : "";

  if (remainder === 0 && options?.showZeroDecimals !== true) {
    return `${sign}$${groupedDollars}`;
  }

  return `${sign}$${groupedDollars}.${String(remainder).padStart(2, "0")}`;
};

/** Engine-independent compact integer formatting (e.g. 12480 -> "12.5k"). */
export const formatCompactCount = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";

  if (abs >= 1_000_000) {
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
    shortLabel: "YT",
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
