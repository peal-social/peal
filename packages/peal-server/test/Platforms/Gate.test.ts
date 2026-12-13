import { assert, describe, it } from "@effect/vitest";
import { Sharding, TestRunner } from "effect/cluster";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Gate, MemoryGate } from "peal-domain-social-accounts/Gate";
import {
  type GateClient,
  gateOver,
  SocialAccountGate,
  SocialAccountGateEntity,
} from "../../src/Platforms/Gate/SocialAccountGate.ts";

// The social accounts' gate, on Effect Cluster (the entity on an in-memory
// cluster) and in one process (`MemoryGate`): one call at a time per
// account, in arrival order; accounts never wait on each other; a turn
// never given is not taken, a turn lost while the call runs stops it.

const a = SocialAccountId.make("acc_gate_a");
const b = SocialAccountId.make("acc_gate_b");

/** The gate over the entity on an in-memory cluster. */
const OnCluster = Layer.effect(
  Gate,
  Effect.gen(function* () {
    const sharding = yield* Sharding.Sharding;

    return gateOver(Effect.provideService(SocialAccountGate.client, Sharding.Sharding, sharding));
  }),
).pipe(Layer.provide(SocialAccountGateEntity), Layer.provideMerge(TestRunner.layer));

/** A call that notes when it starts and ends, taking `millis`. */
const noted = (log: Ref.Ref<ReadonlyArray<string>>, name: string, millis: number) =>
  Ref.update(log, (all) => [...all, `${name}:start`]).pipe(
    Effect.andThen(Effect.sleep(`${millis} millis`)),
    Effect.andThen(Ref.update(log, (all) => [...all, `${name}:end`])),
    Effect.as(name),
  );

for (const [where, layer] of [
  ["on the cluster", OnCluster],
  ["in one process", MemoryGate],
] as const) {
  describe(`the gate ${where}`, () => {
    it.live("takes one account's calls one at a time, in the order they arrive", () =>
      Effect.gen(function* () {
        const gate = yield* Gate;
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const first = yield* Effect.forkChild(gate.serial(a, noted(log, "1", 120)));
        yield* Effect.sleep("20 millis");
        const second = yield* Effect.forkChild(gate.serial(a, noted(log, "2", 10)));
        yield* Effect.sleep("20 millis");
        const third = yield* Effect.forkChild(gate.serial(a, noted(log, "3", 10)));
        const answers = yield* Fiber.joinAll([first, second, third]);
        assert.deepStrictEqual(answers, ["1", "2", "3"]);
        const entries = yield* Ref.get(log);
        assert.deepStrictEqual(entries, [
          "1:start",
          "1:end",
          "2:start",
          "2:end",
          "3:start",
          "3:end",
        ]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("never makes one account wait on another's call", () =>
      Effect.gen(function* () {
        const gate = yield* Gate;
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const slow = yield* Effect.forkChild(gate.serial(a, noted(log, "a", 300)));
        yield* Effect.sleep("30 millis");
        yield* gate.serial(b, noted(log, "b", 10));
        const entries = yield* Ref.get(log);
        assert.deepStrictEqual(entries, ["a:start", "b:start", "b:end"]);
        yield* Fiber.join(slow);
      }).pipe(Effect.provide(layer)),
    );

    it.live("gives the turn to the next call once a call fails", () =>
      Effect.gen(function* () {
        const gate = yield* Gate;
        const failed = yield* gate.serial(a, Effect.fail("refused" as const)).pipe(Effect.flip);
        assert.strictEqual(failed, "refused");
        const next = yield* gate.serial(a, Effect.succeed("next"));
        assert.strictEqual(next, "next");
      }).pipe(Effect.provide(layer)),
    );
  });
}

describe("the gate's two failures", () => {
  it.live("a turn never given is not taken, after four more tries, and the call never runs", () =>
    Effect.gen(function* () {
      const asked = yield* Ref.make(0);
      const ran = yield* Ref.make(false);
      const refusing: GateClient = () => ({
        Hold: () =>
          Stream.concat(
            Stream.fromEffect(Ref.update(asked, (n) => n + 1)).pipe(Stream.drain),
            Stream.fail("MailboxFull"),
          ),
      });
      const gate = gateOver(Effect.succeed(refusing));
      const error = yield* gate.serial(a, Ref.set(ran, true)).pipe(Effect.flip);
      assert.strictEqual(error._tag, "NotTaken");
      const attempts = yield* Ref.get(asked);
      assert.strictEqual(attempts, 5);
      const didRun = yield* Ref.get(ran);
      assert.isFalse(didRun);
    }),
  );

  it.live("a turn that ends while the call runs stops the call, which is lost", () =>
    Effect.gen(function* () {
      const finished = yield* Ref.make(false);
      const dropping: GateClient = () => ({
        Hold: () =>
          Stream.concat(
            Stream.make("held" as const),
            Stream.fromEffect(Effect.sleep("40 millis")).pipe(Stream.drain),
          ),
      });
      const gate = gateOver(Effect.succeed(dropping));
      const error = yield* gate
        .serial(a, Effect.sleep("500 millis").pipe(Effect.andThen(Ref.set(finished, true))))
        .pipe(Effect.flip);
      assert.strictEqual(error._tag, "Lost");
      const didFinish = yield* Ref.get(finished);
      assert.isFalse(didFinish);
    }),
  );

  it.live("a call that ends before its turn does is answered, and the turn let go", () =>
    Effect.gen(function* () {
      const released = yield* Ref.make(false);
      const holding: GateClient = () => ({
        Hold: () =>
          Stream.concat(Stream.make("held" as const), Stream.never).pipe(
            Stream.ensuring(Ref.set(released, true)),
          ),
      });
      const gate = gateOver(Effect.succeed(holding));
      const answer = yield* gate.serial(a, Effect.succeed("done"));
      assert.strictEqual(answer, "done");
      const didRelease = yield* Ref.get(released);
      assert.isTrue(didRelease);
    }),
  );
});
