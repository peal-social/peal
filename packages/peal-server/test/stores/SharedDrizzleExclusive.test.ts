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

describe.skipIf(databaseUrl === "")(
  `SharedDrizzle exclusive${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    // Real time: the waits below are on Postgres, which a test clock cannot move.
    layer(twoProcesses, { excludeTestServices: true })((it) => {
      it.effect("makes a second process wait for the lock until the first ends", () =>
        Effect.gen(function* () {
          const first = yield* Handle;
          const second = yield* Other;
          const lockId = sql`hashtext(${`peal-test/exclusive/${unique()}`})`;
          const inside = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const order: Array<string> = [];

          const holder = yield* first
            .exclusive(
              lockId,
              Deferred.succeed(inside, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(Effect.sync(() => order.push("first"))),
              ),
            )
            .pipe(Effect.forkChild);
          yield* Deferred.await(inside);
          const waiter = yield* second
            .exclusive(
              lockId,
              Effect.sync(() => order.push("second")),
            )
            .pipe(Effect.forkChild);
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
          const lockId = sql`hashtext(${`peal-test/exclusive/${unique()}`})`;
          const failed = yield* handle
            .exclusive(
              lockId,
              handle
                .run(handle.db.execute(sql`SELECT 1`))
                .pipe(Effect.andThen(Effect.fail("stopped" as const))),
            )
            .pipe(Effect.flip);
          assert.strictEqual(failed, "stopped");
          // Taken again at once: the failure let it go.
          assert.strictEqual(
            yield* handle
              .exclusive(lockId, Effect.succeed("again"))
              .pipe(Effect.timeout("2 seconds")),
            "again",
          );
        }),
      );
    });
  },
);
