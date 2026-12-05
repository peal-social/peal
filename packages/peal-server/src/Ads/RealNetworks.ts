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
    const adapters: Partial<Record<Network, NetworkAdapter>> = yield* Effect.all({
      // One entry per platform, from its own folder: `<platform>: <platform>Adapter(settings)`.
    });
    // Google Ads, read only, where its client is set.
    Object.assign(adapters, yield* googleNetworks);
    // Meta's, where the operator offers it and the main app is set.
    Object.assign(adapters, yield* metaNetworks);
    // LinkedIn Ads, where its OAuth client is set.
    Object.assign(adapters, yield* linkedinNetworks);
    // TikTok Ads, where its Marketing API app credentials are set.
    Object.assign(adapters, yield* tiktokNetworks);
    // Pinterest Ads, where its OAuth app credentials are set.
    Object.assign(adapters, yield* pinterestNetworks);
    // X Ads, where its OAuth 2.0 client credentials are set.
    Object.assign(adapters, yield* xNetworks);
    // Reddit Ads, where its OAuth 2.0 client credentials are set.
    Object.assign(adapters, yield* redditNetworks);
    // Snapchat Ads, where its OAuth 2.0 client credentials are set.
    Object.assign(adapters, yield* snapchatNetworks);
    // Microsoft Ads, where its OAuth client and developer token are set.
    Object.assign(adapters, yield* microsoftNetworks);
    return NetworkAdapters.of({ of: (network) => adapters[network] });
  }),
);
