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

              // While pending: identical hash matches (pending: true); different hash conflicts.
              const pendingMatch = yield* store.claim(
                scope,
                "hash-a",
                dateAt(t0 + 1_000),
                dateAt(t0 + 61_000),
              );
              assert.deepStrictEqual(pendingMatch, { _tag: "Matched", pending: true });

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
              assert.deepStrictEqual(completedMatch, { _tag: "Matched", pending: false });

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

        it.effect(
          "preserves fingerprint when Claimed fails/releases while concurrent Matched succeeds",
          () =>
            Effect.gen(function* () {
              const store = yield* IdempotencyKeys;
              const t0 = Date.UTC(2026, 11, 6, 12, 0, 0);

              // Ordering A: Claimed (req A) releases first, then Matched (req B) calls markCompleted.
              const scopeA = `scope:race-a:${unique()}`;
              const claimedA = yield* store.claim(
                scopeA,
                "hash-p1",
                dateAt(t0),
                dateAt(t0 + 60_000),
              );
              assert.strictEqual(claimedA._tag, "Claimed");
              if (claimedA._tag !== "Claimed") return;

              const matchedB = yield* store.claim(
                scopeA,
                "hash-p1",
                dateAt(t0 + 500),
                dateAt(t0 + 60_500),
              );
              assert.deepStrictEqual(matchedB, { _tag: "Matched", pending: true });

              // Req A fails transiently and calls release: must NOT drop the shared pending guard
              // while Req B is still in flight.
              yield* store.release(scopeA, claimedA.token);
              const midFlightConflict = yield* store.claim(
                scopeA,
                "hash-p2",
                dateAt(t0 + 1_000),
                dateAt(t0 + 61_000),
              );
              assert.strictEqual(midFlightConflict._tag, "Conflict");

              // Req B succeeds and promotes the record to completed (30-day retention).
              yield* store.markCompleted(
                scopeA,
                "hash-p1",
                dateAt(t0 + 1_500),
                dateAt(t0 + 30 * 86_400_000),
              );

              const laterConflictA = yield* store.claim(
                scopeA,
                "hash-p2",
                dateAt(t0 + 86_400_000),
                dateAt(t0 + 86_460_000),
              );
              assert.strictEqual(laterConflictA._tag, "Conflict");

              // Ordering B: Matched (req B) completes first, then Claimed (req A) releases.
              const scopeB = `scope:race-b:${unique()}`;
              const claimedB1 = yield* store.claim(
                scopeB,
                "hash-p1",
                dateAt(t0),
                dateAt(t0 + 60_000),
              );
              assert.strictEqual(claimedB1._tag, "Claimed");
              if (claimedB1._tag !== "Claimed") return;

              const matchedB2 = yield* store.claim(
                scopeB,
                "hash-p1",
                dateAt(t0 + 500),
                dateAt(t0 + 60_500),
              );
              assert.deepStrictEqual(matchedB2, { _tag: "Matched", pending: true });

              yield* store.markCompleted(
                scopeB,
                "hash-p1",
                dateAt(t0 + 1_000),
                dateAt(t0 + 30 * 86_400_000),
              );
              yield* store.release(scopeB, claimedB1.token);

              const laterConflictB = yield* store.claim(
                scopeB,
                "hash-p2",
                dateAt(t0 + 86_400_000),
                dateAt(t0 + 86_460_000),
              );
              assert.strictEqual(laterConflictB._tag, "Conflict");
            }),
        );
      });
    },
  );
}
