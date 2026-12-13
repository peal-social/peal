import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { NetworkAdapter } from "../../Ads/NetworkAdapter.ts";
import type { MetricsAdapter } from "../../Analytics/MetricsAdapters.ts";
import type { InboxAdapter } from "../../Inbox/InboxPlatforms.ts";
import type { PlatformAdapter } from "../Adapter.ts";
import { googleAdsNetwork } from "../GoogleAds/GoogleAdsNetwork.ts";
import { googleBusinessAdapter } from "../GoogleBusiness/GoogleBusinessAdapter.ts";
import { googleBusinessInbox } from "../GoogleBusiness/GoogleBusinessInbox.ts";
import { googleBusinessMetrics } from "../GoogleBusiness/GoogleBusinessMetrics.ts";
import { UploadJournalLive } from "../YouTube/UploadJournal.ts";
import { youtubeAdapter } from "../YouTube/YouTubeAdapter.ts";
import { youtubeInbox } from "../YouTube/YouTubeInbox.ts";
import { youtubeMetrics } from "../YouTube/YouTubeMetrics.ts";
import { QuotaLedgerFromConfig } from "./DrizzleQuotaLedger.ts";
import { googleAdsSettings, googleBusinessSettings, youtubeSettings } from "./GoogleSettings.ts";

// What the Google products add to each registry, from their settings: none
// for a product whose client is unset. YouTube's upload journal is kept in
// the adapters' call notes, and its quota ledger on the index's Postgres
// (memory without one), built in the registry's scope.

/** YouTube's and Business Profile's publishing adapters, for `RealPlatforms`. */
export const googleAdapters = Effect.gen(function* () {
  const adapters: Array<PlatformAdapter> = [];
  const youtube = yield* youtubeSettings;
  if (youtube !== null) {
    // Built in the registry's scope, so the ledger's connections live as long as it.
    const stores = yield* Layer.build(Layer.merge(UploadJournalLive, QuotaLedgerFromConfig));
    const adapter = yield* youtubeAdapter(youtube).pipe(Effect.provide(stores));
    adapters.push(adapter);
  }
  const business = yield* googleBusinessSettings;
  if (business !== null) {
    const adapter = yield* googleBusinessAdapter(business);
    adapters.push(adapter);
  }

  return adapters;
}).pipe(Effect.orDie);

/** YouTube's comments and Business Profile's reviews, for `RealInboxPlatforms`. */
export const googleInbox = Effect.gen(function* () {
  const youtube = yield* youtubeSettings;
  const business = yield* googleBusinessSettings;
  const entries: Partial<Record<"youtube" | "googleBusiness", InboxAdapter>> = {};
  if (youtube !== null) {
    const quota = yield* Layer.build(QuotaLedgerFromConfig);
    entries.youtube = yield* youtubeInbox({ dailyCommentUnits: youtube.dailyCommentUnits }).pipe(
      Effect.provide(quota),
    );
  }
  if (business !== null) entries.googleBusiness = yield* googleBusinessInbox;

  return entries;
}).pipe(Effect.orDie);

/** YouTube's and Business Profile's numbers, for `RealMetrics`. */
export const googleMetrics = Effect.gen(function* () {
  const entries: Partial<Record<"youtube" | "googleBusiness", MetricsAdapter>> = {};
  if ((yield* youtubeSettings) !== null) entries.youtube = yield* youtubeMetrics;
  if ((yield* googleBusinessSettings) !== null)
    entries.googleBusiness = yield* googleBusinessMetrics;

  return entries;
}).pipe(Effect.orDie);

/** Google Ads, read only, for `RealNetworks`. */
export const googleNetworks = Effect.gen(function* () {
  const settings = yield* googleAdsSettings;
  const entries: Partial<Record<"google", NetworkAdapter>> = {};
  if (settings !== null) entries.google = yield* googleAdsNetwork(settings);

  return entries;
}).pipe(Effect.orDie);
