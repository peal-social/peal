import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Gate, MemoryGate } from "peal-domain-ads/Placement/Gate";
import { holdingAccounts } from "../src/Ads/PlatformUsers.ts";

// A connection's token dropped at a person's request (Meta's data
// deletion) waits for every placement running on the ad accounts the
// connection reaches: none finishes with a token taken from under it, and
// none that starts after finds it. Synthetic ids only.

const first = "meta:1001" as never;
const second = "meta:1002" as never;

describe("a connection's token dropped", () => {
  it.effect(
    "waits for the placement holding one of its accounts, then goes, holding them all",
    () =>
      Effect.gen(function* () {
        const gate = yield* Gate;
        const placing = yield* Deferred.make<void>();
        const placed = yield* Deferred.make<void>();
        const order: Array<string> = [];
        // A placement holds the second account's turn.
        const placement = yield* Effect.forkChild(
          gate.serial(
            second,
            Effect.gen(function* () {
              yield* Deferred.succeed(placing, undefined);
              yield* Deferred.await(placed);
              order.push("placement ends");
            }),
          ),
        );
        yield* Deferred.await(placing);
        const drop = yield* Effect.forkChild(
          holdingAccounts(
            gate,
            [second, first, second],
            Effect.sync(() => order.push("token dropped")),
          ),
        );
        yield* Effect.yieldNow;
        assert.deepStrictEqual(order, []);
        yield* Deferred.succeed(placed, undefined);
        yield* Fiber.join(placement);
        yield* Fiber.join(drop);
        assert.deepStrictEqual(order, ["placement ends", "token dropped"]);
        // A placement after the drop takes its turn as usual.
        yield* gate.serial(
          first,
          Effect.sync(() => order.push("next placement")),
        );
        assert.strictEqual(order.at(-1), "next placement");
      }).pipe(Effect.provide(MemoryGate)),
  );
});
