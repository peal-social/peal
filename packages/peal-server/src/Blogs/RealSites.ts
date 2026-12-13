import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import {
  devtoSettings,
  hashnodeSettings,
  wordpressComApi,
  wordpressComSettings,
} from "../Platforms/ChatAndSiteSettings.ts";
import { devtoSite } from "../Platforms/DevTo/DevTo.ts";
import { hashnodeSite } from "../Platforms/Hashnode/Hashnode.ts";
import type { MediaFiles } from "../Platforms/MediaFiles.ts";
import type { PlatformHttp } from "../Platforms/PlatformHttp.ts";
import { wordpressSite } from "../Platforms/WordPress/WordPressSite.ts";
import { type SiteAdapter, SiteAdapters } from "./SiteAdapters.ts";

/**
 * The real site adapters (WordPress, WordPress.com, DEV, Hashnode), by
 * platform, over the guarded client (`PlatformHttp`, which also reaches a
 * self-hosted site) and the media files: what a server that reaches
 * people's sites runs. Each site's family adds one entry; a site whose
 * settings are unset is left out. A site without one is unavailable, and
 * nothing is sent.
 */
export const RealSites: Layer.Layer<SiteAdapters, never, PlatformHttp | MediaFiles> = Layer.effect(
  SiteAdapters,
  Effect.gen(function* () {
    // WordPress.com's calls are WordPress's, under its API; registered only where its sign-in is set.
    const wordpress = yield* wordpressSite({ comApi: yield* wordpressComApi });
    const adapters: Partial<Record<SitePlatform, SiteAdapter>> = yield* Effect.all(
      {
        // One entry per platform, from its own folder: `<platform>: <platform>Adapter(settings)`.
        wordpress: Effect.succeed(wordpress),
        ...((yield* wordpressComSettings) === null
          ? {}
          : { wordpressCom: Effect.succeed(wordpress) }),
        devto: Effect.flatMap(devtoSettings, devtoSite),
        hashnode: Effect.flatMap(hashnodeSettings, hashnodeSite),
      },
      { concurrency: 1 },
    );

    return SiteAdapters.of({ of: (platform) => adapters[platform] });
    // A setting half set (one of an app's two halves) stops the server, as the platforms' do.
  }).pipe(Effect.orDie),
);
