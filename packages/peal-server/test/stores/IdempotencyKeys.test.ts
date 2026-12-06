import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { dateAt } from "../../src/Dates.ts";
import { DrizzleIdempotencyKeys } from "../../src/Public/DrizzleIdempotencyKeys.ts";
import { IdempotencyKeys, MemoryIdempotencyKeys } from "../../src/Public/Idempotency.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

const implementations: ReadonlyArray<readonly [string, Layer.Layer<IdempotencyKeys>, boolean]> = [
  ["memory", MemoryIdempotencyKeys, true],
  ["drizzle", DrizzleIdempotencyKeys(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

for (const [name, storeLayer, available] of implementations) {
  describe.skipIf(!available)(
    `IdempotencyKeys: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(storeLayer)((it) => {
        it.effect(
          "matches identical fingerprints, rejects conflicting ones, and expires cleanly",
          () =>
            Effect.gen(function* () {
              const store = yield* IdempotencyKeys;
              const scope = `scope:${unique()}`;
              const t0 = Date.UTC(2026, 11, 6, 12, 0, 0);

              const first = yield* store.claim(scope, "hash-a", dateAt(t0), dateAt(t0 + 60_000));
              assert.strictEqual(first._tag, "Claimed");
              if (first._tag !== "Claimed") return;

              // While pending: identical hash matches; different hash conflicts.
              const pendingMatch = yield* store.claim(
                scope,
                "hash-a",
                dateAt(t0 + 1_000),
                dateAt(t0 + 61_000),
              );
              assert.strictEqual(pendingMatch._tag, "Matched");

              const pendingConflict = yield* store.claim(
                scope,
                "hash-b",
                dateAt(t0 + 1_000),
                dateAt(t0 + 61_000),
              );
              assert.strictEqual(pendingConflict._tag, "Conflict");

              // Complete extends TTL to 30 days.
              yield* store.complete(scope, first.token, dateAt(t0 + 30 * 86_400_000));

              // Release must NOT remove a completed entry.
              yield* store.release(scope, first.token);

              const completedMatch = yield* store.claim(
                scope,
                "hash-a",
                dateAt(t0 + 86_400_000),
                dateAt(t0 + 86_460_000),
              );
              assert.strictEqual(completedMatch._tag, "Matched");

              const completedConflict = yield* store.claim(
                scope,
                "hash-b",
                dateAt(t0 + 86_400_000),
                dateAt(t0 + 86_460_000),
              );
              assert.strictEqual(completedConflict._tag, "Conflict");

              // After expiry, a new payload may claim the key.
              const expiredClaim = yield* store.claim(
                scope,
                "hash-b",
                dateAt(t0 + 31 * 86_400_000),
                dateAt(t0 + 31 * 86_400_000 + 60_000),
              );
              assert.strictEqual(expiredClaim._tag, "Claimed");
            }),
        );

        it.effect("releases pending claims on failure so the key can be reused", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const scope = `scope:${unique()}`;
            const t0 = Date.UTC(2026, 11, 6, 12, 0, 0);

            const first = yield* store.claim(scope, "hash-bad", dateAt(t0), dateAt(t0 + 60_000));
            assert.strictEqual(first._tag, "Claimed");
            if (first._tag !== "Claimed") return;

            yield* store.release(scope, first.token);

            const second = yield* store.claim(
              scope,
              "hash-good",
              dateAt(t0 + 1_000),
              dateAt(t0 + 61_000),
            );
            assert.strictEqual(second._tag, "Claimed");
          }),
        );

        it.effect("allows only one winner among concurrent conflicting claims", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const scope = `scope:${unique()}`;
            const t0 = Date.UTC(2026, 11, 6, 12, 0, 0);

            const results = yield* Effect.forEach(
              ["hash-1", "hash-2", "hash-3", "hash-4"],
              (hash) => store.claim(scope, hash, dateAt(t0), dateAt(t0 + 60_000)),
              { concurrency: 4 },
            );
            const claimed = results.filter((r) => r._tag === "Claimed");
            const conflicts = results.filter((r) => r._tag === "Conflict");
            assert.strictEqual(claimed.length, 1);
            assert.strictEqual(conflicts.length, 3);
          }),
        );
      });
    },
  );
}
