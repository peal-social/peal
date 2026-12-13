import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DrizzleQuotaLedger } from "../../src/Platforms/Google/DrizzleQuotaLedger.ts";
import { QuotaLedger, MemoryQuotaLedger } from "../../src/Platforms/Google/Quota.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// The Google quota ledger, in memory and on Postgres: a day's units spent
// only within the allowance, spends at once never past it, and a day
// marked spent as Google said.

const implementations: ReadonlyArray<readonly [string, Layer.Layer<QuotaLedger>, boolean]> = [
  ["memory", MemoryQuotaLedger, true],
  ["drizzle", DrizzleQuotaLedger(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `QuotaLedger: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect("spends within the day's allowance, and never past it when spent at once", () =>
          Effect.gen(function* () {
            const quota = yield* QuotaLedger;
            const bucket = `youtube.test.${unique()}`;
            const day = "2026-12-01";
            const withinAllowance = yield* quota.spend({ bucket, day, units: 2, allowance: 3 });
            assert.isTrue(withinAllowance);
            const overAllowance = yield* quota.spend({ bucket, day, units: 2, allowance: 3 });
            assert.isFalse(overAllowance);
            const spends = yield* Effect.all(
              Array.from({ length: 5 }, () => quota.spend({ bucket, day, units: 1, allowance: 3 })),
              { concurrency: "unbounded" },
            );
            assert.strictEqual(spends.filter(Boolean).length, 1);
            // Another day starts from nothing.
            const nextDay = yield* quota.spend({
              bucket,
              day: "2026-12-02",
              units: 3,
              allowance: 3,
            });
            assert.isTrue(nextDay);
          }),
        );

        it.effect("a day Google said is spent spends nothing more", () =>
          Effect.gen(function* () {
            const quota = yield* QuotaLedger;
            const bucket = `youtube.test.${unique()}`;
            yield* quota.exhaust({ bucket, day: "2026-12-01", allowance: 100 });
            const afterExhaust = yield* quota.spend({
              bucket,
              day: "2026-12-01",
              units: 1,
              allowance: 100,
            });
            assert.isFalse(afterExhaust);
          }),
        );
      });
    },
  );
}
