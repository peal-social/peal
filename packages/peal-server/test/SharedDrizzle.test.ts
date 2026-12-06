import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  type SharedDrizzleHandle,
  SharedDrizzleLive,
  sharedDrizzle,
  sharedDrizzlePoolSize,
} from "../src/SharedDrizzle.ts";

class StoreA extends Context.Service<StoreA, SharedDrizzleHandle>()("Test/StoreA") {}
class StoreB extends Context.Service<StoreB, SharedDrizzleHandle>()("Test/StoreB") {}
class StoreC extends Context.Service<StoreC, SharedDrizzleHandle>()("Test/StoreC") {}

const syntheticUrl = Effect.succeed(Redacted.make("postgres://peal:synthetic@127.0.0.1:5432/peal"));

describe("SharedDrizzle", () => {
  it.effect(
    "shares a single Drizzle database and Scope across sibling stores and merged subgraphs",
    () =>
      Effect.gen(function* () {
        const shared = SharedDrizzleLive(syntheticUrl);
        const layerA = Layer.effect(StoreA, sharedDrizzle(syntheticUrl));
        const layerB = Layer.effect(StoreB, sharedDrizzle(syntheticUrl));
        const layerC = Layer.effect(StoreC, sharedDrizzle(syntheticUrl));

        // Mirrors DrizzleStores + Outside + PostgresAuthDatabase each providing the same Layer constant.
        const subgraphOne = Layer.mergeAll(layerA, layerB).pipe(Layer.provide(shared));
        const subgraphTwo = layerC.pipe(Layer.provide(shared));

        const [a, b, c] = yield* Effect.gen(function* () {
          return [yield* StoreA, yield* StoreB, yield* StoreC] as const;
        }).pipe(Effect.provide(Layer.mergeAll(subgraphOne, subgraphTwo)));

        assert.strictEqual(a.db, b.db);
        assert.strictEqual(a.scope, b.scope);
        assert.strictEqual(a.db, c.db);
        assert.strictEqual(a.scope, c.scope);
      }),
  );

  it.effect("falls back to an isolated per-Layer handle when SharedDrizzleLive is absent", () =>
    Effect.gen(function* () {
      const layerA = Layer.effect(StoreA, sharedDrizzle(syntheticUrl));
      const layerB = Layer.effect(StoreB, sharedDrizzle(syntheticUrl));

      const [a, b] = yield* Effect.gen(function* () {
        return [yield* StoreA, yield* StoreB] as const;
      }).pipe(Effect.provide(Layer.mergeAll(layerA, layerB)));

      assert.notStrictEqual(a.db, b.db);
      assert.notStrictEqual(a.scope, b.scope);
    }),
  );

  it("bounds the per-process pool so 1 API + 2 runners + rollout stay under Postgres max_connections=100", () => {
    assert.isAtLeast(sharedDrizzlePoolSize, 4);
    assert.isAtMost(sharedDrizzlePoolSize, 10);
    // 3 steady processes + 1 start-first replacement process = 4 concurrent pools max.
    assert.isAtMost(sharedDrizzlePoolSize * 4, 40);
  });
});
