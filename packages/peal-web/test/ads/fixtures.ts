import { DateTime } from "effect";

import type { AdAccount } from "#ads/shapes.ts";

export const at = (iso: string) => DateTime.makeUnsafe(iso);

/** A synthetic Meta ad account in euros, allowed to spend. */
export const euroAccount: AdAccount = {
  amountSpent: null,
  boosts: true,
  ceiling: null,
  committedThisMonth: 12_000,
  currency: "EUR",
  id: "meta:1001@ws_synthetic",
  minorUnitDigits: 2,
  monthlyCeiling: 50_000,
  name: "Synthetic Bakery Ads",
  network: "meta",
  networkAccountId: "meta:1001",
  serverReadsOnly: false,
  spendCap: null,
  spendingEnabled: true,
  status: "active",
  syncedAt: null,
  timeZone: "Europe/Paris",
};

/** A synthetic ad account in yen, with spending off. */
export const yenAccount: AdAccount = {
  ...euroAccount,
  committedThisMonth: null,
  currency: "JPY",
  id: "meta:1002@ws_synthetic",
  minorUnitDigits: 0,
  monthlyCeiling: null,
  name: "Synthetic Studio Ads",
  networkAccountId: "meta:1002",
  spendingEnabled: false,
  status: "unsettled",
  timeZone: "Asia/Tokyo",
};

/** A synthetic Google Ads account: read only, it never spends. */
export const googleAccount: AdAccount = {
  ...euroAccount,
  boosts: false,
  committedThisMonth: null,
  id: "google:3333333333@ws_synthetic",
  monthlyCeiling: null,
  name: "Synthetic Search Ads",
  network: "google",
  networkAccountId: "google:3333333333",
  spendingEnabled: false,
};
