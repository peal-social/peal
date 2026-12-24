import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { withIngestSlot } from "../src/media/MediaIngest.ts";

describe("download slots for media added by URL", () => {
  it.effect("a workspace with a slow download doesn't hold up another one", () =>
    Effect.gen(function* () {
      const finish = yield* Deferred.make<void>();
      const slow = yield* Effect.forEach(
        [1, 2, 3, 4, 5],
        () =>
          withIngestSlot("ws_slow", Deferred.await(finish)).pipe(Effect.result, Effect.forkChild),
        { concurrency: 1 },
      );
      yield* Effect.yieldNow;

      const quick = yield* withIngestSlot("ws_quick", Effect.succeed("done"));
      expect(quick).toBe("done");

      // The slow workspace's other requests stop waiting after a few seconds.
      yield* TestClock.adjust("11 seconds");
      const waiting = yield* Effect.forEach(slow.slice(1), Fiber.join, { concurrency: 1 });
      expect(
        waiting.map((outcome) => (Result.isFailure(outcome) ? outcome.failure._tag : "done")),
      ).toEqual(Array.from({ length: 4 }, () => "MediaIngestBusyError"));

      yield* Deferred.succeed(finish, undefined);
      yield* Effect.forEach(slow, Fiber.join, { concurrency: 1 });
      const next = yield* withIngestSlot("ws_slow", Effect.succeed("free again"));
      expect(next).toBe("free again");
    }),
  );

  it.effect("runs a second download as soon as the first one ends, also when it fails", () =>
    Effect.gen(function* () {
      const finish = yield* Deferred.make<void>();
      const first = yield* withIngestSlot(
        "ws_turns",
        Deferred.await(finish).pipe(Effect.andThen(Effect.fail("broken" as const))),
      ).pipe(Effect.result, Effect.forkChild);
      yield* Effect.yieldNow;
      const second = yield* withIngestSlot("ws_turns", Effect.succeed("second")).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("2 seconds");
      yield* Deferred.succeed(finish, undefined);
      yield* Fiber.join(first);
      yield* TestClock.adjust("1 second");
      const answered = yield* Fiber.join(second);
      expect(answered).toBe("second");
    }),
  );

  it.effect("holds four downloads at most for the whole server", () =>
    Effect.gen(function* () {
      const finish = yield* Deferred.make<void>();
      const held = yield* Effect.forEach(
        [1, 2, 3, 4],
        (index) =>
          withIngestSlot(`ws_held_${String(index)}`, Deferred.await(finish)).pipe(Effect.forkChild),
        { concurrency: 1 },
      );
      yield* Effect.yieldNow;
      const fifth = yield* withIngestSlot("ws_fifth", Effect.void).pipe(
        Effect.result,
        Effect.forkChild,
      );
      yield* TestClock.adjust("11 seconds");
      const refused = yield* Fiber.join(fifth);
      expect(Result.isFailure(refused)).toBe(true);
      yield* Deferred.succeed(finish, undefined);
      yield* Effect.forEach(held, Fiber.join, { concurrency: 1 });
    }),
  );

  it.effect("lets more small files than large ones arrive at the same time", () =>
    Effect.gen(function* () {
      const finish = yield* Deferred.make<void>();
      const held = yield* Effect.forEach(
        Array.from({ length: 6 }, (_, index) => `ws_small_${String(index)}`),
        (workspaceId) =>
          withIngestSlot(workspaceId, Deferred.await(finish), 1024).pipe(Effect.forkChild),
        { concurrency: 1 },
      );
      yield* Effect.yieldNow;
      const quick = yield* withIngestSlot("ws_quick_small", Effect.succeed("done"));
      expect(quick).toBe("done");
      yield* Deferred.succeed(finish, undefined);
      yield* Effect.forEach(held, Fiber.join, { concurrency: 1 });
    }),
  );
});
