import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Counting } from "peal-domain-analytics/Counting";
import { CountingLive } from "../src/Analytics/CountingLive.ts";
import { fakeMetrics } from "../src/Analytics/FakeMetrics.ts";
import {
  type MetricsAdapters,
  metricsAdaptersOf,
  NoMetrics,
} from "../src/Analytics/MetricsAdapters.ts";

// What `CountedPlatforms` answers comes from the server's metrics readers.

const platformsWith = <A extends MetricsAdapters, E>(readers: Layer.Layer<A, E>) =>
  Effect.flatMap(Counting, (counting) => counting.platforms).pipe(
    Effect.provide(CountingLive.pipe(Layer.provide(readers))),
  );

describe("the platforms this server counts", () => {
  it.effect("are those Peal counts that have a reader, in Peal's order", () =>
    Effect.gen(function* () {
      const reader = { post: () => Effect.never, socialAccount: () => Effect.never };
      assert.deepStrictEqual(
        yield* platformsWith(metricsAdaptersOf({ x: reader, mastodon: reader, discord: reader })),
        ["mastodon", "x"],
      );
    }),
  );

  it.effect("none without readers, every one with the fake platform's", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* platformsWith(NoMetrics), []);
      assert.isAtLeast((yield* platformsWith(fakeMetrics(true))).length, 10);
    }),
  );
});
