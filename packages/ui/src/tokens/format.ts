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

export interface PlatformMeta {
  readonly badgeClass: string;
  readonly dotClass: string;
  readonly label: string;
  readonly shortLabel: string;
}

/** Display labels and subtle semantic styling for all 8 supported social networks. */
export const socialPlatformMeta: Readonly<Record<SocialPlatform, PlatformMeta>> = {
  bluesky: {
    badgeClass: "bg-[#eef1fe] text-[#2840bd] border-[#c3cffc]",
    dotClass: "bg-[#415eee]",
    label: "Bluesky",
    shortLabel: "BSKY",
  },
  facebook: {
    badgeClass: "bg-[#eef1fe] text-[#2840bd] border-[#c3cffc]",
    dotClass: "bg-[#2840bd]",
    label: "Facebook",
    shortLabel: "FB",
  },
  instagram: {
    badgeClass: "bg-[#f5f2ff] text-[#6d28d9] border-[#dcd2ff]",
    dotClass: "bg-[#9278f5]",
    label: "Instagram",
    shortLabel: "IG",
  },
  linkedin: {
    badgeClass: "bg-[#eef1fe] text-[#1d4ed8] border-[#c3cffc]",
    dotClass: "bg-[#415eee]",
    label: "LinkedIn",
    shortLabel: "IN",
  },
  threads: {
    badgeClass: "bg-neutral-100 text-neutral-900 border-neutral-300",
    dotClass: "bg-neutral-900",
    label: "Threads",
    shortLabel: "TH",
  },
  tiktok: {
    badgeClass: "bg-neutral-100 text-neutral-900 border-neutral-300",
    dotClass: "bg-neutral-900",
    label: "TikTok",
    shortLabel: "TT",
  },
  x: {
    badgeClass: "bg-neutral-100 text-neutral-900 border-neutral-300",
    dotClass: "bg-neutral-900",
    label: "X",
    shortLabel: "X",
  },
  youtube: {
    badgeClass: "bg-red-50 text-red-700 border-red-200",
    dotClass: "bg-red-600",
    label: "YouTube",
    shortLabel: "YT",
  },
};

/** Display metadata for the 2 supported paid ad networks. */
export const adNetworkMeta: Readonly<Record<AdNetwork, PlatformMeta>> = {
  google: {
    badgeClass: "bg-[#fffbeb] text-[#92400e] border-[#ffe899]",
    dotClass: "bg-[#e3a800]",
    label: "Google Ads",
    shortLabel: "GADS",
  },
  meta: {
    badgeClass: "bg-[#f5f2ff] text-[#5b21b6] border-[#dcd2ff]",
    dotClass: "bg-[#9278f5]",
    label: "Meta Ads",
    shortLabel: "META",
  },
};
