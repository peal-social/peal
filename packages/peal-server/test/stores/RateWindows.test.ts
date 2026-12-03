import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DrizzleRateWindows } from "../../src/Public/DrizzleRateWindows.ts";
import { MemoryRateWindows, RateWindows, windowOf } from "../../src/Public/RateLimit.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// The public API's rate windows, in memory and on Postgres: one count per
// caller and minute, every request counted, two at once included.

const implementations: ReadonlyArray<readonly [string, Layer.Layer<RateWindows>, boolean]> = [
  ["memory", MemoryRateWindows, true],
  ["drizzle", DrizzleRateWindows(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

for (const [name, windows, available] of implementations) {
  describe.skipIf(!available)(
    `RateWindows: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(windows)((it) => {
        it.effect("counts each caller's requests in each minute apart", () =>
          Effect.gen(function* () {
            const store = yield* RateWindows;
            const key = `key:${unique()}`;
            const now = windowOf(Date.now());
            assert.strictEqual(yield* store.take(key, now), 1);
            assert.strictEqual(yield* store.take(key, now), 2);
            assert.strictEqual(yield* store.take(`app:${unique()}`, now), 1);
            assert.strictEqual(yield* store.take(key, new Date(now.getTime() + 60_000)), 1);
          }),
        );

        it.effect(
          "lists the callers that sent the most in a minute since a time, the most first",
          () =>
            Effect.gen(function* () {
              const store = yield* RateWindows;
              // A minute long past (counting in it deletes nothing newer), and
              // only this test's callers read, as other runs count beside it.
              const minute = windowOf(
                Date.UTC(1990, 0, 1) + Math.floor(Math.random() * 1e6) * 60_000,
              );
              const busy = `key:${unique()}`;
              const quiet = `app:${unique()}:user-1`;
              for (let i = 0; i < 3; i++) yield* store.take(busy, minute);
              yield* store.take(quiet, minute);
              const found = (yield* store.busiest(minute, 1000)).filter(
                ({ subject }) => subject === busy || subject === quiet,
              );
              assert.deepStrictEqual(
                found.map(({ subject, count, window }) => ({
                  subject,
                  count,
                  at: window.getTime(),
                })),
                [
                  { subject: busy, count: 3, at: minute.getTime() },
                  { subject: quiet, count: 1, at: minute.getTime() },
                ],
              );
              const later = yield* store.busiest(new Date(minute.getTime() + 60_000), 1000);
              assert.isFalse(later.some(({ subject }) => subject === busy || subject === quiet));
            }),
        );

        it.effect("counts every one of many requests sent at once", () =>
          Effect.gen(function* () {
            const store = yield* RateWindows;
            const key = `key:${unique()}`;
            const now = windowOf(Date.now());
            const counts = yield* Effect.forEach(
              Array.from({ length: 20 }),
              () => store.take(key, now),
              { concurrency: 20 },
            );
            assert.deepStrictEqual(
              counts.toSorted((a, b) => a - b),
              Array.from({ length: 20 }, (_, i) => i + 1),
            );
          }),
        );
      });
    },
  );
}
