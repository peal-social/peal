import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { dateAt } from "../../src/Dates.ts";
import { DrizzleIdempotencyKeys } from "../../src/Public/DrizzleIdempotencyKeys.ts";
import {
  IdempotencyKeys,
  MemoryIdempotencyKeys,
  type StoredAnswer,
} from "../../src/Public/Idempotency.ts";
import { idempotencyKeys } from "../../src/Public/schema.ts";
import { sharedDrizzle } from "../../src/SharedDrizzle.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

const implementations: ReadonlyArray<readonly [string, Layer.Layer<IdempotencyKeys>, boolean]> = [
  ["memory", MemoryIdempotencyKeys, true],
  ["drizzle", DrizzleIdempotencyKeys(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const t0 = Date.UTC(2026, 11, 6, 12, 0, 0);
const day = 86_400_000;

const answer: StoredAnswer = {
  status: 200,
  contentType: "application/json",
  body: '{"id":"post-synthetic-1"}',
  principal: "principal-synthetic-1",
};

/** A claim at `at`, with a 60-second lease. */
const claimAt = (
  scopeKey: string,
  requestHash: string,
  at: number,
  workspaceId = "ws-synthetic-idem",
) =>
  Effect.flatMap(IdempotencyKeys, (store) =>
    store.claim({
      scopeKey,
      requestHash,
      workspaceId,
      now: dateAt(at),
      pendingUntil: dateAt(at + 60_000),
    }),
  );

for (const [name, storeLayer, available] of implementations) {
  describe.skipIf(!available)(
    `IdempotencyKeys: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(storeLayer)((it) => {
        it.effect("keeps the answer, refuses another payload, and expires cleanly", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const scope = `scope:${unique()}`;

            const first = yield* claimAt(scope, "hash-a", t0);
            assert.strictEqual(first._tag, "Claimed");
            if (first._tag !== "Claimed") return;

            // While pending: the same request is in flight; another payload conflicts.
            const inFlight = yield* claimAt(scope, "hash-a", t0 + 1_000);
            assert.deepStrictEqual(inFlight, {
              _tag: "InFlight",
            });
            assert.strictEqual((yield* claimAt(scope, "hash-b", t0 + 1_000))._tag, "Conflict");

            yield* store.complete(scope, first.token, dateAt(t0 + day), answer, dateAt(t0 + day));

            // Release must NOT remove a completed entry.
            yield* store.release(scope, first.token);

            const completed = yield* claimAt(scope, "hash-a", t0 + 3_600_000);
            assert.deepStrictEqual(completed, {
              _tag: "Completed",
              answer,
            });
            assert.strictEqual((yield* claimAt(scope, "hash-b", t0 + 3_600_000))._tag, "Conflict");

            // After expiry, a new payload may claim the key.
            assert.strictEqual((yield* claimAt(scope, "hash-b", t0 + day + 1))._tag, "Claimed");
          }),
        );

        it.effect("completes without an answer when none is kept", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const scope = `scope:${unique()}`;
            const first = yield* claimAt(scope, "hash-a", t0);
            if (first._tag !== "Claimed") return assert.fail(first._tag);
            yield* store.complete(
              scope,
              first.token,
              dateAt(t0 + day),
              undefined,
              dateAt(t0 + day),
            );
            const completed = yield* claimAt(scope, "hash-a", t0 + 1_000);
            assert.deepStrictEqual(completed, {
              _tag: "Completed",
              answer: undefined,
            });
          }),
        );

        it.effect("releases pending claims on failure so the key can be reused", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const scope = `scope:${unique()}`;

            const first = yield* claimAt(scope, "hash-bad", t0);
            assert.strictEqual(first._tag, "Claimed");
            if (first._tag !== "Claimed") return;

            yield* store.release(scope, first.token);

            assert.strictEqual((yield* claimAt(scope, "hash-good", t0 + 1_000))._tag, "Claimed");
          }),
        );

        it.effect("a renewed lease holds past its first minute; a lapsed one frees the key", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const scope = `scope:${unique()}`;
            const first = yield* claimAt(scope, "hash-a", t0);
            if (first._tag !== "Claimed") return assert.fail(first._tag);

            yield* store.renew(scope, first.token, dateAt(t0 + 120_000));
            assert.strictEqual((yield* claimAt(scope, "hash-a", t0 + 90_000))._tag, "InFlight");

            // Past the renewed lease (its process gone), the same request claims it anew.
            const second = yield* claimAt(scope, "hash-a", t0 + 121_000);
            if (second._tag !== "Claimed") return assert.fail(second._tag);

            // The first's late writes act on nothing: its token no longer holds the slot.
            yield* store.complete(scope, first.token, dateAt(t0 + day), answer, dateAt(t0 + day));
            yield* store.release(scope, first.token);
            yield* store.renew(scope, first.token, dateAt(t0 + day));
            assert.strictEqual((yield* claimAt(scope, "hash-a", t0 + 122_000))._tag, "InFlight");
            yield* store.complete(
              scope,
              second.token,
              dateAt(t0 + day),
              undefined,
              dateAt(t0 + day),
            );
            const completed = yield* claimAt(scope, "hash-a", t0 + 123_000);
            assert.deepStrictEqual(completed, {
              _tag: "Completed",
              answer: undefined,
            });
          }),
        );

        it.effect("allows only one winner among concurrent conflicting claims", () =>
          Effect.gen(function* () {
            const scope = `scope:${unique()}`;
            const results = yield* Effect.forEach(
              ["hash-1", "hash-2", "hash-3", "hash-4"],
              (hash) => claimAt(scope, hash, t0),
              { concurrency: 4 },
            );
            assert.strictEqual(results.filter((r) => r._tag === "Claimed").length, 1);
            assert.strictEqual(results.filter((r) => r._tag === "Conflict").length, 3);
          }),
        );

        it.effect("allows only one winner among concurrent identical claims", () =>
          Effect.gen(function* () {
            const scope = `scope:${unique()}`;
            const results = yield* Effect.forEach(
              ["hash-1", "hash-1", "hash-1", "hash-1"],
              (hash) => claimAt(scope, hash, t0),
              { concurrency: 4 },
            );
            assert.strictEqual(results.filter((r) => r._tag === "Claimed").length, 1);
            assert.strictEqual(results.filter((r) => r._tag === "InFlight").length, 3);
          }),
        );

        it.effect(
          "keeps the payload guard when the running request fails while the same one is refused in flight",
          () =>
            Effect.gen(function* () {
              const store = yield* IdempotencyKeys;
              const scope = `scope:race:${unique()}`;
              const claimed = yield* claimAt(scope, "hash-p1", t0);
              if (claimed._tag !== "Claimed") return assert.fail(claimed._tag);

              // An identical request arrives while the first runs: refused, it holds nothing.
              assert.strictEqual((yield* claimAt(scope, "hash-p1", t0 + 500))._tag, "InFlight");
              // Another payload meanwhile conflicts.
              assert.strictEqual((yield* claimAt(scope, "hash-p2", t0 + 1_000))._tag, "Conflict");

              // The first fails: the key is free, and the identical request now runs.
              yield* store.release(scope, claimed.token);
              const retried = yield* claimAt(scope, "hash-p1", t0 + 1_500);
              if (retried._tag !== "Claimed") return assert.fail(retried._tag);
              yield* store.complete(
                scope,
                retried.token,
                dateAt(t0 + day),
                answer,
                dateAt(t0 + day),
              );

              // Once it succeeded, another payload is refused for as long as the record lasts.
              assert.strictEqual(
                (yield* claimAt(scope, "hash-p2", t0 + 3_600_000))._tag,
                "Conflict",
              );
            }),
        );

        it.effect("purges what expired, and nothing else", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const done = `scope:purge-done:${unique()}`;
            const live = `scope:purge-live:${unique()}`;
            const lapsed = `scope:purge-lapsed:${unique()}`;
            const a = yield* claimAt(done, "hash-a", t0);
            if (a._tag !== "Claimed") return assert.fail(a._tag);
            yield* store.complete(done, a.token, dateAt(t0 + 1_000), answer, dateAt(t0 + 1_000));
            yield* claimAt(lapsed, "hash-a", t0);
            const b = yield* claimAt(live, "hash-a", t0);
            if (b._tag !== "Claimed") return assert.fail(b._tag);
            yield* store.complete(live, b.token, dateAt(t0 + day), answer, dateAt(t0 + day));

            const removed = yield* store.purge(dateAt(t0 + 61_000));
            assert.isAtLeast(removed, 2);
            const kept = yield* claimAt(live, "hash-a", t0 + 62_000);
            assert.deepStrictEqual(kept, {
              _tag: "Completed",
              answer,
            });
            assert.strictEqual((yield* claimAt(done, "hash-b", t0 + 62_000))._tag, "Claimed");
          }),
        );

        it.effect(
          "refuses another payload for the record's life, and gives the answer back only within its own",
          () =>
            Effect.gen(function* () {
              const store = yield* IdempotencyKeys;
              const scope = `scope:answer-life:${unique()}`;
              const first = yield* claimAt(scope, "hash-a", t0);
              if (first._tag !== "Claimed") return assert.fail(first._tag);
              yield* store.complete(
                scope,
                first.token,
                dateAt(t0 + 30 * day),
                answer,
                dateAt(t0 + day),
              );

              const beforeExpiry = yield* claimAt(scope, "hash-a", t0 + day - 1);
              assert.deepStrictEqual(beforeExpiry, {
                _tag: "Completed",
                answer,
              });
              // A day later the answer is no longer given back, and another payload is still refused.
              const afterExpiry = yield* claimAt(scope, "hash-a", t0 + day + 1);
              assert.deepStrictEqual(afterExpiry, {
                _tag: "Completed",
                answer: undefined,
              });
              assert.strictEqual((yield* claimAt(scope, "hash-b", t0 + 29 * day))._tag, "Conflict");
              assert.strictEqual(
                (yield* claimAt(scope, "hash-b", t0 + 30 * day + 1))._tag,
                "Claimed",
              );
            }),
        );

        it.effect("the purge removes an answer past its time and keeps its record", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const scope = `scope:answer-purge:${unique()}`;
            const first = yield* claimAt(scope, "hash-a", t0);
            if (first._tag !== "Claimed") return assert.fail(first._tag);
            yield* store.complete(
              scope,
              first.token,
              dateAt(t0 + 30 * day),
              answer,
              dateAt(t0 + day),
            );

            yield* store.purge(dateAt(t0 + day + 1));
            // Read as of before the answer's time: the purge took it away all the same.
            const afterPurge = yield* claimAt(scope, "hash-a", t0 + 1_000);
            assert.deepStrictEqual(afterPurge, {
              _tag: "Completed",
              answer: undefined,
            });
            assert.strictEqual((yield* claimAt(scope, "hash-b", t0 + 1_000))._tag, "Conflict");
          }),
        );

        it.effect("removes a workspace's records, and no other's", () =>
          Effect.gen(function* () {
            const store = yield* IdempotencyKeys;
            const gone = `ws-gone-${unique()}`;
            const kept = `ws-kept-${unique()}`;
            const mine = `scope:mine:${unique()}`;
            const theirs = `scope:theirs:${unique()}`;
            const a = yield* claimAt(mine, "hash-a", t0, gone);
            const b = yield* claimAt(theirs, "hash-a", t0, kept);
            if (a._tag !== "Claimed" || b._tag !== "Claimed") return assert.fail("not claimed");
            yield* store.complete(mine, a.token, dateAt(t0 + day), answer, dateAt(t0 + day));
            yield* store.complete(theirs, b.token, dateAt(t0 + day), answer, dateAt(t0 + day));

            yield* store.removeWorkspace(gone);

            assert.strictEqual((yield* claimAt(mine, "hash-a", t0 + 1_000, gone))._tag, "Claimed");
            const surviving = yield* claimAt(theirs, "hash-a", t0 + 1_000, kept);
            assert.deepStrictEqual(surviving, {
              _tag: "Completed",
              answer,
            });
          }),
        );
      });
    },
  );
}

describe.skipIf(databaseUrl === "")("IdempotencyKeys: drizzle, records from before", () => {
  layer(Layer.merge(DrizzleIdempotencyKeys(url).pipe(Layer.provide(Migrated)), Migrated))((it) => {
    it.effect("the purge deletes a record that names no workspace, which erasure cannot find", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* IdempotencyKeys;
          const { db, scope } = yield* sharedDrizzle(url);
          const old = `scope:old:${unique()}`;
          yield* db
            .insert(idempotencyKeys)
            .values({
              scopeKey: old,
              requestHash: "hash-a",
              status: "completed",
              claimToken: "token-old",
              expiresAt: dateAt(t0 + 30 * day),
            })
            .pipe(Scope.provide(scope), Effect.orDie);
          assert.strictEqual((yield* claimAt(old, "hash-b", t0))._tag, "Conflict");

          const purged = yield* store.purge(dateAt(t0));
          assert.isAtLeast(purged, 1);
          assert.strictEqual((yield* claimAt(old, "hash-b", t0))._tag, "Claimed");
        }),
      ),
    );
  });
});
