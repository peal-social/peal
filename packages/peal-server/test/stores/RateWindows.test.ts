import { assert, describe, it as vitestIt, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { rateCard } from "peal-contract/rate-card";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { member } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleRateWindows } from "../../src/Public/DrizzleRateWindows.ts";
import {
  MemoryRateWindows,
  RateCounter,
  RateCounterLive,
  RateWindows,
  windowOf,
} from "../../src/Public/RateLimit.ts";
import { MemoryWorkspaceLimits } from "../../src/Public/WorkspaceLimits.ts";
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

describe("RateCounter limit override", () => {
  vitestIt.effect("lifts the free-tier API rate cap when a customer has a limit override", () =>
    Effect.gen(function* () {
      const wsFree = WorkspaceId.make(`ws-free-${unique()}`);
      const wsOverride = WorkspaceId.make(`ws-override-${unique()}`);
      const billing = Layer.succeed(BillingInternalApi.Client, {
        Limits: ({ workspaceId }: { readonly workspaceId: WorkspaceId }) =>
          Effect.succeed({
            customerId: workspaceId,
            plan: "free" as const,
            standing: "free" as const,
            limits: {
              socialAccounts: workspaceId === wsOverride ? null : 2,
              members: null,
              scheduledPosts: null,
              assistantRequests: 0,
              mediaStorage: workspaceId === wsOverride ? null : 1_000_000_000,
            },
            connectable: workspaceId === wsOverride ? null : 2,
            limitOverride: workspaceId === wsOverride,
          }),
      } as unknown as typeof BillingInternalApi.Client.Service);
      const counterLayer = RateCounterLive.pipe(
        Layer.provide(Layer.mergeAll(MemoryRateWindows, MemoryWorkspaceLimits, billing)),
      );
      const result = yield* Effect.gen(function* () {
        const counter = yield* RateCounter;
        const via = { _tag: "ApiKey" as const, keyId: "key_synthetic" };
        const free = yield* counter.count(member(wsFree, [], "user-1", via));
        const overridden = yield* counter.count(member(wsOverride, [], "user-1", via));
        return { free, overridden };
      }).pipe(Effect.provide(counterLayer));

      assert.isTrue(Option.isSome(result.free));
      assert.isTrue(Option.isSome(result.overridden));
      if (Option.isSome(result.free) && Option.isSome(result.overridden)) {
        assert.strictEqual(
          result.free.value.limit,
          rateCard.apiRequestsPerMinute.withoutPaymentMethod,
        );
        assert.strictEqual(result.overridden.value.limit, 600);
      }
    }),
  );
});
