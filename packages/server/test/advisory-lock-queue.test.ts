import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { withAdvisoryLock } from "../src/auth/AdvisoryLock.ts";

describe("a lock with a queue", () => {
  it.effect("still holds for who comes after the first one left", () =>
    Effect.gen(function* () {
      const started: string[] = [];
      const enter = (name: string) =>
        Effect.gen(function* () {
          const leave = yield* Deferred.make<void>();
          const fiber = yield* withAdvisoryLock(
            "queue:test",
            Effect.andThen(
              Effect.sync(() => {
                started.push(name);
              }),
              Deferred.await(leave),
            ),
          ).pipe(Effect.forkChild({ startImmediately: true }));

          return { fiber, leave: Deferred.succeed(leave, undefined) };
        });

      const first = yield* enter("first");
      const second = yield* enter("second");
      yield* first.leave;
      yield* Fiber.join(first.fiber);
      const third = yield* enter("third");
      yield* Effect.yieldNow;
      expect(started).toEqual(["first", "second"]);

      yield* second.leave;
      yield* third.leave;
      yield* Fiber.join(third.fiber);
      expect(started).toEqual(["first", "second", "third"]);
    }),
  );
});
