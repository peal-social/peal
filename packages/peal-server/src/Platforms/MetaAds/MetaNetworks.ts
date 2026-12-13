import * as Effect from "effect/Effect";
import { modesConfig } from "../../Ads/AdsSettings.ts";
import type { NetworkAdapter } from "../../Ads/NetworkAdapter.ts";
import { metaSettings } from "../Meta/MetaSettings.ts";
import { metaAdsNetwork } from "./MetaAdsNetwork.ts";

/**
 * Meta's ad network for `RealNetworks`, where the operator offers it
 * (`PEAL_ADS` `read` or `spend`, `PEAL_ADS_NETWORKS` naming `meta`) and
 * Meta's main app is set (`META_APP_ID`, `META_APP_SECRET`): ads run on
 * the app Facebook Pages connect with, so its data deletion and
 * deauthorize callbacks reach the ad connections too. Left out otherwise.
 */
export const metaNetworks = Effect.gen(function* () {
  const settings = yield* metaSettings;
  const modes = yield* modesConfig;
  const entries: Partial<Record<"meta", NetworkAdapter>> = {};
  if (settings.meta !== null && modes.meta !== "off") {
    entries.meta = yield* metaAdsNetwork({
      app: settings.meta,
      hosts: settings.hosts,
      mode: modes.meta,
    });
  }

  return entries;
}).pipe(Effect.orDie);
