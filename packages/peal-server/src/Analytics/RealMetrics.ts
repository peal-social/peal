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
    const tiktok = yield* tiktokMetricsEntry;
    Object.assign(adapters, tiktok);
    // Bluesky and Mastodon, over their adapters' reads.
    const bluesky = yield* blueskyMetricsEntry;
    const mastodon = yield* mastodonMetricsEntry;
    Object.assign(adapters, bluesky, mastodon);
    // X (where its reads are on), LinkedIn and Pinterest, where their apps are set.
    const x = yield* xMetricsEntry;
    const linkedin = yield* linkedinMetricsEntry;
    const pinterest = yield* pinterestMetricsEntry;
    Object.assign(adapters, x, linkedin, pinterest);
    // YouTube and Google Business Profile, where their Google clients are set.
    const google = yield* googleMetrics;
    Object.assign(adapters, google);
    // Facebook Pages, Instagram and Threads, where Meta's apps are set.
    const meta = yield* metaMetricsEntry;
    Object.assign(adapters, meta);
    // Snapchat Public Profiles, where Snap's app is set.
    const snapchat = yield* snapchatMetricsEntry;
    Object.assign(adapters, snapchat);

    return MetricsAdapters.of({ of: (platform) => adapters[platform] });
  }),
);
