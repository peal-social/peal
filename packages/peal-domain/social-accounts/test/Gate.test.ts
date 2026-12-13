import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Gate, MemoryGate } from "../src/Gate.ts";

const a1 = SocialAccountId.make("acc-1");
const a2 = SocialAccountId.make("acc-2");

describe("the gate in one process", () => {
  it.effect("runs one call at a time per account, in the order they arrive", () =>
    Effect.gen(function* () {
      const gate = yield* Gate;
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const call = (name: string) =>
        Ref.update(log, (lines) => [...lines, `${name} in`]).pipe(
          Effect.andThen(Effect.yieldNow),
          Effect.andThen(Ref.update(log, (lines) => [...lines, `${name} out`])),
        );
      const fibers = yield* Effect.forEach(
        ["first", "second", "third"],
        (name) => Effect.forkChild(gate.serial(a1, call(name))),
        { concurrency: 1 },
      );
      yield* Effect.forEach(fibers, Fiber.join, { concurrency: 1 });
      const entries = yield* Ref.get(log);
      assert.deepStrictEqual(entries, [
        "first in",
        "first out",
        "second in",
        "second out",
        "third in",
        "third out",
      ]);
    }).pipe(Effect.provide(MemoryGate)),
  );

  it.effect("never makes one account wait on another", () =>
    Effect.gen(function* () {
      const gate = yield* Gate;
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      // The first account's call waits until the second account's call ran.
      const second = yield* Effect.forkChild(
        gate.serial(
          a2,
          Ref.update(log, (lines) => [...lines, "a2"]),
        ),
      );
      const first = yield* Effect.forkChild(
        gate.serial(
          a1,
          Fiber.join(second).pipe(Effect.andThen(Ref.update(log, (lines) => [...lines, "a1"]))),
        ),
      );
      yield* Fiber.join(first);
      const entries = yield* Ref.get(log);
      assert.deepStrictEqual(entries, ["a2", "a1"]);
    }).pipe(Effect.provide(MemoryGate)),
  );

  it.effect("passes a call's failure through and lets the next one run", () =>
    Effect.gen(function* () {
      const gate = yield* Gate;
      const failed = yield* gate.serial(a1, Effect.fail("refused" as const)).pipe(Effect.flip);
      assert.strictEqual(failed, "refused");
      const next = yield* gate.serial(a1, Effect.succeed("next"));
      assert.strictEqual(next, "next");
    }).pipe(Effect.provide(MemoryGate)),
  );
});
