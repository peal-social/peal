import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Network } from "peal-domain-ads/Network";
import { googleNetworks } from "../Platforms/Google/GoogleRegistries.ts";
import { linkedinNetworks } from "../Platforms/LinkedIn/LinkedInAdsNetwork.ts";
import { metaNetworks } from "../Platforms/MetaAds/MetaNetworks.ts";
import { microsoftNetworks } from "../Platforms/MicrosoftAds/MicrosoftAdsNetwork.ts";
import { pinterestNetworks } from "../Platforms/Pinterest/PinterestAdsNetwork.ts";
import type { PlatformHttp } from "../Platforms/PlatformHttp.ts";
import { redditNetworks } from "../Platforms/Reddit/RedditAdsNetwork.ts";
import { snapchatNetworks } from "../Platforms/Snapchat/SnapchatAdsNetwork.ts";
import { tiktokNetworks } from "../Platforms/TikTok/TikTokAdsNetwork.ts";
import { xNetworks } from "../Platforms/X/XAdsNetwork.ts";
import { type NetworkAdapter, NetworkAdapters } from "./NetworkAdapter.ts";

/**
 * The real ad networks, by network, over the guarded client
 * (`PlatformHttp`): what a server that reaches people's ad accounts runs.
 * Each network's family adds one entry; a network whose settings are unset
 * is left out. A network without one refuses every placement, nothing
 * sent.
 */
export const RealNetworks: Layer.Layer<NetworkAdapters, never, PlatformHttp> = Layer.effect(
  NetworkAdapters,
  Effect.gen(function* () {
    const adapters: Partial<Record<Network, NetworkAdapter>> = {};
    // Google Ads, read only, where its client is set.
    const google = yield* googleNetworks;
    // Meta's, where the operator offers it and the main app is set.
    const meta = yield* metaNetworks;
    // LinkedIn Ads, where its OAuth client is set.
    const linkedin = yield* linkedinNetworks;
    // TikTok Ads, where its Marketing API app credentials are set.
    const tiktok = yield* tiktokNetworks;
    // Pinterest Ads, where its OAuth app credentials are set.
    const pinterest = yield* pinterestNetworks;
    // X Ads, where its OAuth 2.0 client credentials are set.
    const x = yield* xNetworks;
    // Reddit Ads, where its OAuth 2.0 client credentials are set.
    const reddit = yield* redditNetworks;
    // Snapchat Ads, where its OAuth 2.0 client credentials are set.
    const snapchat = yield* snapchatNetworks;
    // Microsoft Ads, where its OAuth client and developer token are set.
    const microsoft = yield* microsoftNetworks;
    Object.assign(
      adapters,
      google,
      meta,
      linkedin,
      tiktok,
      pinterest,
      x,
      reddit,
      snapchat,
      microsoft,
    );

    return NetworkAdapters.of({ of: (network) => adapters[network] });
  }),
);
