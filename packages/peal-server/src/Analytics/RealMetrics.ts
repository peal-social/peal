import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Platform } from "peal-domain-analytics/Platform";
import { blueskyMetricsEntry, mastodonMetricsEntry } from "../Platforms/CountMetrics.ts";
import { googleMetrics } from "../Platforms/Google/GoogleRegistries.ts";
import { linkedinMetricsEntry } from "../Platforms/LinkedIn/LinkedInMetrics.ts";
import { metaMetricsEntry } from "../Platforms/Meta/MetaMetrics.ts";
import { pinterestMetricsEntry } from "../Platforms/Pinterest/PinterestMetrics.ts";
import type { PlatformHttp } from "../Platforms/PlatformHttp.ts";
import { snapchatMetricsEntry } from "../Platforms/Snapchat/SnapchatMetrics.ts";
import { tiktokMetricsEntry } from "../Platforms/TikTok/TikTokMetrics.ts";
import { xMetricsEntry } from "../Platforms/X/XMetrics.ts";
import { type MetricsAdapter, MetricsAdapters } from "./MetricsAdapters.ts";

/**
 * The real metrics readers, by platform, over the guarded client
 * (`PlatformHttp`): what a server that reaches people's accounts runs. Each
 * platform's family adds one entry, built from its own folder
 * (`src/Platforms/<Platform>/<Platform>Metrics.ts`); a platform whose
 * settings are unset is left out. A platform without one is read as
 * `unsupported`.
 */
export const RealMetrics: Layer.Layer<MetricsAdapters, never, PlatformHttp> = Layer.effect(
  MetricsAdapters,
  Effect.gen(function* () {
    const adapters: Partial<Record<Platform, MetricsAdapter>> = yield* Effect.all(
      {
        // One entry per platform, from its own folder: `<platform>: <platform>Adapter(settings)`.
      },
      { concurrency: 1 },
    );
    // TikTok, where its app is set.
    Object.assign(adapters, yield* tiktokMetricsEntry);
    // Bluesky and Mastodon, over their adapters' reads.
    Object.assign(adapters, yield* blueskyMetricsEntry, yield* mastodonMetricsEntry);
    // X (where its reads are on), LinkedIn and Pinterest, where their apps are set.
    Object.assign(
      adapters,
      yield* xMetricsEntry,
      yield* linkedinMetricsEntry,
      yield* pinterestMetricsEntry,
    );
    // YouTube and Google Business Profile, where their Google clients are set.
    Object.assign(adapters, yield* googleMetrics);
    // Facebook Pages, Instagram and Threads, where Meta's apps are set.
    Object.assign(adapters, yield* metaMetricsEntry);
    // Snapchat Public Profiles, where Snap's app is set.
    Object.assign(adapters, yield* snapchatMetricsEntry);

    return MetricsAdapters.of({ of: (platform) => adapters[platform] });
  }),
);
