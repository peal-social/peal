import { assert, describe, it } from "@effect/vitest";
import { Sharding, TestRunner } from "effect/cluster";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { Gate } from "peal-domain-ads/Placement/Gate";
import {
  AdGate,
  AdGateEntity,
  AdGateLive,
  adGateOver,
  type GateClient,
} from "../src/Ads/AdGate.ts";

// The ads' gate on Effect Cluster: one call at a time per ad account,
// whichever runner makes it; accounts never wait on each other; a turn
// never given is not taken (nothing sent), a turn lost while the call runs
// stops it. Synthetic account ids only.

const a = NetworkAccountId.make("meta:9001");
const b = NetworkAccountId.make("meta:9002");

const OnCluster = Layer.effect(
  Gate,
  Effect.gen(function* () {
    const sharding = yield* Sharding.Sharding;

    return adGateOver(Effect.provideService(AdGate.client, Sharding.Sharding, sharding));
  }),
).pipe(Layer.provide(AdGateEntity), Layer.provideMerge(TestRunner.layer));

const noted = (log: Ref.Ref<ReadonlyArray<string>>, name: string, millis: number) =>
  Ref.update(log, (all) => [...all, `${name}:start`]).pipe(
    Effect.andThen(Effect.sleep(`${millis} millis`)),
    Effect.andThen(Ref.update(log, (all) => [...all, `${name}:end`])),
    Effect.as(name),
  );

describe("the ads' gate on the cluster", () => {
  it.live(
    "takes one ad account's calls one at a time, in the order they arrive, and another account's beside them",
    () =>
      Effect.gen(function* () {
        const gate = yield* Gate;
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const first = yield* Effect.forkChild(gate.serial(a, noted(log, "1", 120)));
        yield* Effect.sleep("20 millis");
        const second = yield* Effect.forkChild(gate.serial(a, noted(log, "2", 10)));
        yield* Effect.sleep("20 millis");
        yield* gate.serial(b, noted(log, "other", 5));
        const results = yield* Fiber.joinAll([first, second]);
        assert.deepStrictEqual(results, ["1", "2"]);
        const events = yield* Ref.get(log);
        assert.deepStrictEqual(events, [
          "1:start",
          "other:start",
          "other:end",
          "1:end",
          "2:start",
          "2:end",
        ]);
      }).pipe(Effect.provide(OnCluster)),
  );

  it.live(
    "a turn never given is not taken, and the call never runs; a turn lost while it runs stops it",
    () =>
      Effect.gen(function* () {
        const ran = yield* Ref.make(false);
        const refusing: GateClient = () => ({ Hold: () => Stream.fail("MailboxFull") });
        const notTaken = yield* adGateOver(Effect.succeed(refusing))
          .serial(a, Ref.set(ran, true))
          .pipe(Effect.flip);
        assert.strictEqual(notTaken._tag, "NotTaken");
        const ranAfterRefusal = yield* Ref.get(ran);
        assert.isFalse(ranAfterRefusal);
        const dropping: GateClient = () => ({
          Hold: () =>
            Stream.concat(
              Stream.make("held" as const),
              Stream.fromEffect(Effect.sleep("40 millis")).pipe(Stream.drain),
            ),
        });
        const lost = yield* adGateOver(Effect.succeed(dropping))
          .serial(a, Effect.sleep("500 millis").pipe(Effect.andThen(Ref.set(ran, true))))
          .pipe(Effect.flip);
        assert.strictEqual(lost._tag, "Lost");
        const ranAfterLoss = yield* Ref.get(ran);
        assert.isFalse(ranAfterLoss);
      }),
  );

  it.live(
    "built where no runner hosts it (the Api's container), every call is not taken: nothing is sent",
    () =>
      Effect.gen(function* () {
        const gate = yield* Gate;
        const error = yield* gate.serial(a, Effect.succeed("sent")).pipe(Effect.flip);
        assert.strictEqual(error._tag, "NotTaken");
      }).pipe(Effect.provide(AdGateLive)),
  );
});
