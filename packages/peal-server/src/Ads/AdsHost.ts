import * as Layer from "effect/Layer";
import { type AccountIndex, MemoryAccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { Ads, AdsHandlers } from "peal-domain-ads/Ads.model";
import { type BoostIndex, MemoryBoostIndex } from "peal-domain-ads/Boost/BoostIndex";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { type Gate, MemoryGate } from "peal-domain-ads/Placement/Gate";
import { type Insights, MemoryInsights } from "peal-domain-ads/Reads/Insights";
import { type ListingPace, MemoryListingPace } from "peal-domain-ads/Reads/ListingPace";
import type { Audited } from "peal-domain-shared/Audit.middleware";
import type { Session } from "peal-domain-shared/Session.middleware";
import type { TokenVault } from "../SocialAccounts/TokenVault.ts";
import { type AdsModes, OperatorLive, SettingsLive } from "./AdsSettings.ts";
import { type AlertDismissals, MemoryAlertDismissals } from "./AlertDismissals.ts";
import { ConnectionTokensLive } from "./ConnectionTokens.ts";
import { type ConversionDedup, MemoryConversionDedup } from "./ConversionDedup.ts";
import { type LeadMetadata, MemoryLeadMetadata } from "./LeadMetadata.ts";
import { type ManagedAds, MeteringLive, NoManagedAds } from "./ManagedAds.ts";
import type { NetworkAdapters } from "./NetworkAdapter.ts";
import { NetworkLive, ReachingLive } from "./NetworkLive.ts";
import { fillPlacings, NoPromotedPosts, PlacingsSlot, type PromotedPosts } from "./Placings.ts";
import { MemoryStagedChanges, type StagedChanges } from "./StagedChanges.ts";

export { grants, personOnly } from "peal-domain-ads/Permissions";

/** The stores the ads model and its server keep outside the model. */
export type AdsStores =
  | AccountIndex
  | BoostIndex
  | Insights
  | ListingPace
  | AlertDismissals
  | StagedChanges
  | LeadMetadata
  | ConversionDedup;

/** Every ads store in memory, fresh each time it is built. */
export const MemoryAdsStores = Layer.mergeAll(
  MemoryAccountIndex,
  MemoryBoostIndex,
  MemoryInsights,
  MemoryListingPace,
  MemoryAlertDismissals,
  MemoryStagedChanges,
  MemoryLeadMetadata,
  MemoryConversionDedup,
);

/** The Apis the routes serve: members' only. `ads-internal` is served in process, never over the network. */
export const adsApis = [AdsApi] as const;

const adsModel = Ads.layer(AdsHandlers);

/**
 * The ads model, hosted, with every port it declares:
 *
 * - `Network` over the server's adapters (`adapters`), each call with the
 *   token of the connection its own workspace reached the account through,
 *   from the social accounts' vault (`vault`);
 * - `Gate`, one call at a time per account at its network, shared by the
 *   placement, the pauses and the sweep: `gate`, the cluster's `AdGate`
 *   entity on the server (`Outside.ts`), else one in this process
 *   (`MemoryGate`);
 * - `Posts`, given: `PostsLive` over publishing's and the social accounts'
 *   in-process clients on the server, a fake in tests;
 * - `Settings` and the `Operator` middleware from the operator's modes
 *   (`AdsModesFromConfig` on the server);
 * - the `Metering` middleware and the sweep's count over billing's
 *   managed ads meter (`managed`: `ManagedAdsLive` over billing's client
 *   on the server, `NoManagedAds` when not given);
 * - `Insights`, `ListingPace` and the projections' indexes from `shared`
 *   (`DrizzleAdsStores` or `MemoryAdsStores`, with the platform).
 *
 * `member` gives the `Session` and `Audited` middlewares every model's
 * member Api runs. It answers the model's Layer (`ads`), the long-lived
 * clients (`clients`), and what the sweep runs with (`sweeping`: the
 * stores, the same gate, the reach, the internal client and the managed
 * ads meter).
 */
export const hostAds = <
  S,
  EM,
  RM,
  ES,
  RS,
  P,
  EP,
  RP,
  EV,
  RV,
  EA,
  RA,
  EO,
  RO,
  EPr = never,
  RPr = never,
  EMa = never,
  RMa = never,
>(options: {
  /** The platform (`Domain.InMemory` or the cluster's) merged with the {@link AdsStores}. */
  readonly shared: Layer.Layer<S, ES, RS>;
  readonly member: Layer.Layer<Session | Audited, EM, RM>;
  /** The `Posts` external system: `PostsLive` over publishing's and the social accounts' clients. */
  readonly posts: Layer.Layer<P, EP, RP>;
  readonly vault: Layer.Layer<TokenVault, EV, RV>;
  readonly adapters: Layer.Layer<NetworkAdapters, EA, RA>;
  readonly modes: Layer.Layer<AdsModes, EO, RO>;
  /** The gate; `MemoryGate` when none is given. */
  readonly gate?: Layer.Layer<Gate, unknown>;
  /** The post a boost's ad shows (`PromotedPostsLive` on the server); none, and every ad is refused, when not given. */
  readonly promoted?: Layer.Layer<PromotedPosts, EPr, RPr>;
  /** Billing's managed ads meter (`ManagedAdsLive` on the server); room always, nothing counted, when not given. */
  readonly managed?: Layer.Layer<ManagedAds, EMa, RMa>;
}) => {
  const { shared, member, posts, vault, adapters, modes } = options;
  // One gate value for the whole build: the placement and the sweep queue on the same one.
  const gate = options.gate ?? MemoryGate;
  const managed = options.managed ?? NoManagedAds;
  const tokens = ConnectionTokensLive.pipe(Layer.provide(vault));
  const reaching = ReachingLive.pipe(Layer.provide(Layer.mergeAll(adapters, tokens, shared)));
  // The adapters read the `Placing` view through this port, handed the model's client once it is up (one per build).
  const placings = PlacingsSlot.pipe(Layer.provide(options.promoted ?? NoPromotedPosts));
  const network = NetworkLive.pipe(Layer.provide(Layer.mergeAll(reaching, placings)));
  const ports = Layer.mergeAll(network, posts, gate, SettingsLive.pipe(Layer.provide(modes)));
  const core = Layer.mergeAll(
    member,
    OperatorLive.pipe(Layer.provide(modes)),
    MeteringLive.pipe(Layer.provide(managed)),
  ).pipe(Layer.provideMerge(adsModel), Layer.provide(ports), Layer.provide(shared));
  const ads = Layer.mergeAll(
    core,
    fillPlacings.pipe(
      Layer.provide(AdsInternalApi.layerClientInProcess.pipe(Layer.provide(core))),
      Layer.provide(placings),
    ),
  );
  const internal = AdsInternalApi.layerClientInProcess.pipe(Layer.provide(ads));
  const clients = Layer.mergeAll(internal, AdsApi.layerClientInProcess.pipe(Layer.provide(ads)));
  const sweeping = Layer.mergeAll(internal, reaching, gate, tokens, shared, managed);
  return { ads, clients, sweeping, tokens };
};
