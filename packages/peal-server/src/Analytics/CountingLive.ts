import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Counting } from "peal-domain-analytics/Counting";
import { countedPlatforms } from "peal-domain-analytics/Platform";
import { MetricsAdapters } from "./MetricsAdapters.ts";

/**
 * The model's `Counting` from the server's metrics readers: the platforms
 * Peal counts that this server has a reader for, which its settings
 * decide when it starts (X only where its reads are turned on).
 */
export const CountingLive = Layer.effect(
  Counting,
  Effect.map(MetricsAdapters, (adapters) =>
    Counting.of({
      platforms: Effect.succeed(
        countedPlatforms.filter((platform) => adapters.of(platform) !== undefined),
      ),
    }),
  ),
);
