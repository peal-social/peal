import { assert, describe, layer } from "@effect/vitest";
import { sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { type SharedDrizzleHandle, sharedDrizzle } from "../../src/SharedDrizzle.ts";
import { databaseMissing, databaseUrl, unique, url } from "./support.ts";

class Handle extends Context.Service<Handle, SharedDrizzleHandle>()("Test/SharedDrizzle") {}
class Other extends Context.Service<Other, SharedDrizzleHandle>()("Test/SharedDrizzleOther") {}

// Two handles on separate pools stand in for two processes on one database.
const twoProcesses = Layer.mergeAll(
  Layer.effect(Handle, sharedDrizzle(url)),
  Layer.effect(Other, sharedDrizzle(url)),
);

const lockOf = (name: string) => sql`hashtext(${`peal-test/exclusive/${name}/${unique()}`})`;

describe.skipIf(databaseUrl === "")(
  `SharedDrizzle lockGroup${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    // Real time: the waits below are on Postgres, which a test clock cannot move.
    layer(twoProcesses, { excludeTestServices: true })((it) => {
      it.effect("makes a second process wait for the lock until the first ends", () =>
        Effect.gen(function* () {
          const first = (yield* Handle).lockGroup(4);
          const second = (yield* Other).lockGroup(4);
          const lockId = lockOf("wait");
          const inside = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const order: Array<string> = [];

          const holder = yield* first(
            lockId,
            Deferred.succeed(inside, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(Effect.sync(() => order.push("first"))),
            ),
          ).pipe(Effect.forkChild);
          yield* Deferred.await(inside);
          const waiter = yield* second(
            lockId,
            Effect.sync(() => order.push("second")),
          ).pipe(Effect.forkChild);
          // The waiter cannot pass while the first holds the lock.
          yield* Effect.sleep("200 millis");
          assert.deepStrictEqual(order, []);
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(holder);
          yield* Fiber.join(waiter);
          assert.deepStrictEqual(order, ["first", "second"]);
        }),
      );

      it.effect("releases the lock when the effect fails", () =>
        Effect.gen(function* () {
          const handle = yield* Handle;
          const exclusive = handle.lockGroup(1);
          const lockId = lockOf("fail");
          const failed = yield* exclusive(
            lockId,
            handle
              .run(handle.db.execute(sql`SELECT 1`))
              .pipe(Effect.andThen(Effect.fail("stopped" as const))),
          ).pipe(Effect.flip);
          assert.strictEqual(failed, "stopped");
          // Taken again at once: the failure let it go.
          const reacquired = yield* exclusive(lockId, Effect.succeed("again")).pipe(
            Effect.timeout("2 seconds"),
          );
          assert.strictEqual(reacquired, "again");
        }),
      );

      it.effect("runs more nested calls at once than the group has holders", () =>
        Effect.gen(function* () {
          const exclusive = (yield* Handle).lockGroup(2);
          // Each nested call takes its lock on its outer call's transaction,
          // so four of them never wait on a permit their callers hold.
          const done = yield* Effect.all(
            Array.from({ length: 4 }, (_, index) =>
              exclusive(
                lockOf(`outer-${index}`),
                exclusive(lockOf(`inner-${index}`), Effect.succeed(index)),
              ),
            ),
            { concurrency: "unbounded" },
          ).pipe(Effect.timeout("10 seconds"));
          assert.deepStrictEqual(done, [0, 1, 2, 3]);
        }),
      );

      it.effect("keeps a nested lock until its outer call ends", () =>
        Effect.gen(function* () {
          const first = (yield* Handle).lockGroup(1);
          const second = (yield* Other).lockGroup(1);
          const outer = lockOf("outer");
          const inner = lockOf("inner");
          const nestedDone = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const order: Array<string> = [];

          const holder = yield* first(
            outer,
            first(inner, Effect.void).pipe(
              Effect.andThen(Deferred.succeed(nestedDone, undefined)),
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(Effect.sync(() => order.push("first"))),
            ),
          ).pipe(Effect.forkChild);
          yield* Deferred.await(nestedDone);
          const waiter = yield* second(
            inner,
            Effect.sync(() => order.push("second")),
          ).pipe(Effect.forkChild);
          yield* Effect.sleep("200 millis");
          assert.deepStrictEqual(order, []);
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(holder);
          yield* Fiber.join(waiter);
          assert.deepStrictEqual(order, ["first", "second"]);
        }),
      );
    });
  },
);
