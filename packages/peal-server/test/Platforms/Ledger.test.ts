import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { QuotaLedger, MemoryQuotaLedger } from "../../src/Platforms/Google/Quota.ts";
import { ledgerPace } from "../../src/Platforms/Meta/MetaInbox.ts";

// The server's quota ledger as the budgets of a cluster use it: what one
// runner spends, every other finds spent. Synthetic accounts only.

describe("the quota ledger", () => {
  it.live(
    "keeps Meta's two calls a second an account across runners: the third waits for the next second",
    () =>
      Effect.gen(function* () {
        const ledger = yield* QuotaLedger;
        // Two runners, each with its own pacer, on one ledger.
        const first = ledgerPace(ledger);
        const second = ledgerPace(ledger);
        // Start at the top of a second, so the three calls fall in one unless one waits.
        yield* Effect.promise(
          () => new Promise<void>((resolve) => setTimeout(resolve, 1000 - (Date.now() % 1000) + 5)),
        );
        const started = Date.now();
        yield* first("page-synthetic");
        yield* second("page-synthetic");
        assert.strictEqual(Math.floor(Date.now() / 1000), Math.floor(started / 1000));
        yield* first("page-synthetic");
        assert.isAbove(Math.floor(Date.now() / 1000), Math.floor(started / 1000));
        // Another account has its own two.
        const other = Date.now();
        yield* second("other-synthetic");
        assert.isBelow(Date.now() - other, 500);
      }).pipe(Effect.provide(MemoryQuotaLedger)),
  );

  it.effect("prunes a bucket's days that sort before the cut, and only that bucket's", () =>
    Effect.gen(function* () {
      const ledger = yield* QuotaLedger;
      yield* ledger.spend({
        bucket: "connect.secret:ws",
        day: "2026-12-01T08",
        units: 1,
        allowance: 1,
      });
      yield* ledger.spend({
        bucket: "connect.secret:ws",
        day: "2026-12-01T10",
        units: 1,
        allowance: 1,
      });
      yield* ledger.spend({
        bucket: "linkedin.comments.app",
        day: "2026-11-01",
        units: 1,
        allowance: 1,
      });
      yield* ledger.prune({ bucketPrefix: "connect.secret:", before: "2026-12-01T09" });
      // The pruned hour has room again; the kept one and the other bucket do not.
      const prunedHour = yield* ledger.spend({
        bucket: "connect.secret:ws",
        day: "2026-12-01T08",
        units: 1,
        allowance: 1,
      });
      assert.isTrue(prunedHour);
      const keptHour = yield* ledger.spend({
        bucket: "connect.secret:ws",
        day: "2026-12-01T10",
        units: 1,
        allowance: 1,
      });
      assert.isFalse(keptHour);
      const otherBucket = yield* ledger.spend({
        bucket: "linkedin.comments.app",
        day: "2026-11-01",
        units: 1,
        allowance: 1,
      });
      assert.isFalse(otherBucket);
    }).pipe(Effect.provide(MemoryQuotaLedger)),
  );
});
