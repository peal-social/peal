import { AdNetworkSchema } from "peal-contract/ad-network";
import {
  ChannelPlatformSchema,
  ChatPlatformSchema,
  PlatformSchema,
  SitePlatformSchema,
} from "peal-contract/platform";
import {
  accountsMonthly,
  defaultApiRequestsPerMinute,
  freeAccountsOf,
  pricingExamples,
  rateCard,
} from "peal-contract/rate-card";

// Live product facts derived directly from peal-contract so public pages
// across peal-site and peal-blog never hand-type prices, allowances, or
// platform counts.

export { accountsMonthly, defaultApiRequestsPerMinute, freeAccountsOf, pricingExamples, rateCard };

export interface PlatformCounts {
  readonly adNetworks: number;
  readonly blogs: number;
  readonly channels: number;
  readonly chat: number;
  readonly publishing: number;
  readonly social: number;
}

export const platformCounts: PlatformCounts = {
  adNetworks: AdNetworkSchema.literals.length,
  blogs: SitePlatformSchema.literals.length,
  channels:
    ChannelPlatformSchema.literals.length +
    ChatPlatformSchema.literals.length +
    SitePlatformSchema.literals.length,
  chat: ChatPlatformSchema.literals.length,
  publishing: PlatformSchema.literals.length,
  social: ChannelPlatformSchema.literals.length,
};

/** Whole USD dollars formatted cleanly from cents (e.g. 3200 -> "$32"). */
export const formatUsd = (cents: number): string => {
  const whole = cents / 100;

  return Number.isInteger(whole) ? `$${whole.toLocaleString("en-US")}` : `$${whole.toFixed(2)}`;
};
