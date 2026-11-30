import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { blueskyAdapter } from "./Bluesky/BlueskyAdapter.ts";
import { mastodonAdapter } from "./Mastodon/MastodonAdapter.ts";
import { PlatformAdapters } from "./Registry.ts";

/**
 * Where Bluesky's app passwords sign in (`BLUESKY_SERVICE`, Bluesky's
 * entryway by default), and the origin the platforms send the browser
 * back to (`PUBLIC_URL`).
 */
const settings = Config.all({
  bluesky: Config.String("BLUESKY_SERVICE").pipe(Config.withDefault("https://bsky.social")),
  publicUrl: Config.String("PUBLIC_URL").pipe(Config.withDefault("http://localhost:3001")),
});

/**
 * The real platforms the server has, in Peal's order: Bluesky and
 * Mastodon so far; the thirteen others are ported onto the same contract
 * (see `AGENTS.md` here). Over `PlatformHttp`, `MediaFiles` and the
 * Mastodon apps' store.
 */
export const RealPlatforms = Layer.effect(
  PlatformAdapters,
  Effect.gen(function* () {
    const { bluesky, publicUrl } = yield* settings;
    const adapters = [yield* blueskyAdapter({ entryway: new URL(bluesky) }), yield* mastodonAdapter({ website: publicUrl })];
    return PlatformAdapters.of({
      of: (platform) => adapters.find((adapter) => adapter.platform === platform),
      platforms: adapters.map((adapter) => adapter.platform),
    });
  }),
);
