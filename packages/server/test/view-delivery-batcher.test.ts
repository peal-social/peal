import { describe, expect, it } from "@effect/vitest";
import { DefectTag } from "alchemy/Workers/ObjectHost";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import {
  isViewClassName,
  makeViewDeliveryBatcher,
  MAX_COALESCED_DELIVERIES,
} from "../src/runtime/ViewDeliveryBatcher.ts";

class TestCallError extends Schema.TaggedError<TestCallError, { readonly brand: unique symbol }>()(
  "TestCallError",
  {
    message: Schema.String,
  },
) {}

interface TestDelivery {
  readonly id: string;
  readonly revision?: { readonly n: number } | undefined;
}

const isDeliveryList = Schema.is(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      revision: Schema.optional(Schema.Struct({ n: Schema.Int })),
    }),
  ),
);

const deliveriesOf = (args: readonly unknown[]): readonly TestDelivery[] => {
  const second = args[1];

  return isDeliveryList(second) ? second : [];
};

describe("ViewDeliveryBatcher", () => {
  it("matches only hosted view class names", () => {
    expect(isViewClassName("Peal.WorkspacePostsView")).toBe(true);
    expect(isViewClassName("Peal.WorkspaceAnalyticsViewV1")).toBe(true);
    expect(isViewClassName("Peal.WorkspaceOrganicAnalyticsViewV12")).toBe(true);

    expect(isViewClassName("Peal.WorkspacePostsViewRun")).toBe(false);
    expect(isViewClassName("Peal.WorkspaceAnalyticsViewV1Run")).toBe(false);
    expect(isViewClassName("Peal.PostAggregate")).toBe(false);
    expect(isViewClassName("Peal.PublishPostPolicy")).toBe(false);
    expect(isViewClassName("Peal.SomeProjection")).toBe(false);
    expect(isViewClassName("Peal.SomeStream")).toBe(false);
  });

  it.live("coalesces queued deliveries into one call while preserving arrival order", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>();
      const firstEntered = Deferred.makeUnsafe<void>();
      const releaseFirst = Deferred.makeUnsafe<void>();
      const batches: string[][] = [];

      const call = (args: readonly unknown[]) =>
        Effect.gen(function* () {
          const ids = deliveriesOf(args).map((delivery) => delivery.id);
          batches.push(ids);
          if (batches.length === 1) {
            yield* Deferred.succeed(firstEntered, undefined);
            yield* Deferred.await(releaseFirst);
          }

          return undefined;
        });

      const first = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_1", ["ws_1", [{ id: "d0" }]], call),
      );
      yield* Deferred.await(firstEntered);

      const queued = yield* Effect.forEach(
        ["d1", "d2", "d3", "d4", "d5"],
        (id) =>
          Effect.forkChild(
            batcher.receive("Peal.WorkspacePostsView/ws_1", ["ws_1", [{ id }]], call),
          ),
        { concurrency: 1 },
      );

      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseFirst, undefined);
      yield* Fiber.join(first);
      yield* Effect.forEach(queued, (fiber) => Fiber.join(fiber), {
        concurrency: "unbounded",
        discard: true,
      });

      expect(batches).toEqual([["d0"], ["d1", "d2", "d3", "d4", "d5"]]);
      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );

  it.live("caps coalesced batch size and drains overflow batches in FIFO order", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>({ maxDeliveries: 3 });
      const firstEntered = Deferred.makeUnsafe<void>();
      const releaseFirst = Deferred.makeUnsafe<void>();
      const batches: string[][] = [];

      const call = (args: readonly unknown[]) =>
        Effect.gen(function* () {
          const ids = deliveriesOf(args).map((delivery) => delivery.id);
          batches.push(ids);
          if (batches.length === 1) {
            yield* Deferred.succeed(firstEntered, undefined);
            yield* Deferred.await(releaseFirst);
          }

          return undefined;
        });

      const first = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_cap", ["ws_cap", [{ id: "d0" }]], call),
      );
      yield* Deferred.await(firstEntered);

      const ids = ["d1", "d2", "d3", "d4", "d5", "d6", "d7"];
      const fibers = yield* Effect.forEach(
        ids,
        (id) =>
          Effect.forkChild(
            batcher.receive("Peal.WorkspacePostsView/ws_cap", ["ws_cap", [{ id }]], call),
          ),
        { concurrency: 1 },
      );

      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseFirst, undefined);
      yield* Fiber.join(first);
      yield* Effect.forEach(fibers, (fiber) => Fiber.join(fiber), {
        concurrency: "unbounded",
        discard: true,
      });

      expect(batches).toEqual([["d0"], ["d1", "d2", "d3"], ["d4", "d5", "d6"], ["d7"]]);
      expect(MAX_COALESCED_DELIVERIES).toBe(256);
      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );

  it.live("seals open batches before revisions so revision ordering is never reordered", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>();
      const firstEntered = Deferred.makeUnsafe<void>();
      const releaseFirst = Deferred.makeUnsafe<void>();
      const batches: string[][] = [];

      const call = (args: readonly unknown[]) =>
        Effect.gen(function* () {
          const ids = deliveriesOf(args).map((delivery) => delivery.id);
          batches.push(ids);
          if (batches.length === 1) {
            yield* Deferred.succeed(firstEntered, undefined);
            yield* Deferred.await(releaseFirst);
          }

          return undefined;
        });

      const first = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_rev", ["ws_rev", [{ id: "d0" }]], call),
      );
      yield* Deferred.await(firstEntered);

      const before1 = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_rev", ["ws_rev", [{ id: "d1" }]], call),
      );
      const before2 = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_rev", ["ws_rev", [{ id: "d2" }]], call),
      );
      const revision = yield* Effect.forkChild(
        batcher.receive(
          "Peal.WorkspacePostsView/ws_rev",
          ["ws_rev", [{ id: "rev1", revision: { n: 1 } }]],
          call,
        ),
      );
      const after1 = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_rev", ["ws_rev", [{ id: "d3" }]], call),
      );
      const after2 = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_rev", ["ws_rev", [{ id: "d4" }]], call),
      );

      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseFirst, undefined);
      yield* Effect.forEach(
        [first, before1, before2, revision, after1, after2],
        (fiber) => Fiber.join(fiber),
        { concurrency: "unbounded", discard: true },
      );

      expect(batches).toEqual([["d0"], ["d1", "d2"], ["rev1"], ["d3", "d4"]]);
      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );

  it.live("isolates a reported defect in one delivery so sibling deliveries still succeed", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>();
      const firstEntered = Deferred.makeUnsafe<void>();
      const releaseFirst = Deferred.makeUnsafe<void>();
      const applied: string[] = [];
      const calls: string[][] = [];

      const call = (args: readonly unknown[]) =>
        Effect.gen(function* () {
          const ids = deliveriesOf(args).map((delivery) => delivery.id);
          calls.push(ids);
          if (calls.length === 1) {
            yield* Deferred.succeed(firstEntered, undefined);
            yield* Deferred.await(releaseFirst);
            applied.push(...ids);

            return undefined;
          }
          if (ids.includes("poison")) {
            return { [DefectTag]: "NewerGeneration: poison delivery" };
          }
          applied.push(...ids);

          return undefined;
        });

      const first = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_def", ["ws_def", [{ id: "d0" }]], call),
      );
      yield* Deferred.await(firstEntered);

      const okA = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_def", ["ws_def", [{ id: "d1" }]], call),
      );
      const bad = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_def", ["ws_def", [{ id: "poison" }]], call),
      );
      const okB = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_def", ["ws_def", [{ id: "d2" }]], call),
      );

      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseFirst, undefined);

      const firstResult = yield* Fiber.join(first);
      const okAResult = yield* Fiber.join(okA);
      const badResult = yield* Fiber.join(bad);
      const okBResult = yield* Fiber.join(okB);

      expect(firstResult).toBeUndefined();
      expect(okAResult).toBeUndefined();
      expect(badResult).toEqual({ [DefectTag]: "NewerGeneration: poison delivery" });
      expect(okBResult).toBeUndefined();
      expect(applied).toEqual(["d0", "d1", "d2"]);
      expect(calls).toEqual([["d0"], ["d1", "poison", "d2"], ["d1"], ["poison"], ["d2"]]);
      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );

  it.live("isolates typed failures and never replays a single-caller failure twice", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>();
      const firstEntered = Deferred.makeUnsafe<void>();
      const releaseFirst = Deferred.makeUnsafe<void>();
      const calls: string[][] = [];

      const call = (args: readonly unknown[]) =>
        Effect.gen(function* () {
          const ids = deliveriesOf(args).map((delivery) => delivery.id);
          calls.push(ids);
          if (calls.length === 1) {
            yield* Deferred.succeed(firstEntered, undefined);
            yield* Deferred.await(releaseFirst);

            return undefined;
          }
          if (ids.includes("boom")) {
            return yield* new TestCallError({ message: "boom" });
          }

          return undefined;
        });

      const first = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_err", ["ws_err", [{ id: "d0" }]], call),
      );
      yield* Deferred.await(firstEntered);

      const bad = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_err", ["ws_err", [{ id: "boom" }]], call),
      );
      const good = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_err", ["ws_err", [{ id: "d1" }]], call),
      );

      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseFirst, undefined);

      const firstExit = yield* Fiber.await(first);
      expect(Exit.isSuccess(firstExit)).toBe(true);
      const badExit = yield* Fiber.await(bad);
      const goodExit = yield* Fiber.await(good);
      expect(Exit.isFailure(badExit)).toBe(true);
      expect(Exit.isSuccess(goodExit)).toBe(true);

      // A single-caller failure must only invoke `call` once.
      const beforeSingle = calls.length;
      const singleExit = yield* Effect.exit(
        batcher.receive("Peal.WorkspacePostsView/ws_err", ["ws_err", [{ id: "boom" }]], call),
      );
      expect(Exit.isFailure(singleExit)).toBe(true);
      expect(calls.length - beforeSingle).toBe(1);
      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );

  it.live("handles leader interruption without stranding or losing waiting joiners", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>();
      const firstEntered = Deferred.makeUnsafe<void>();
      const releaseFirst = Deferred.makeUnsafe<void>();
      const applied: string[] = [];

      const call = (args: readonly unknown[]) =>
        Effect.gen(function* () {
          const ids = deliveriesOf(args).map((delivery) => delivery.id);
          if (ids.includes("d0")) {
            yield* Deferred.succeed(firstEntered, undefined);
            yield* Deferred.await(releaseFirst);
          }
          applied.push(...ids);

          return undefined;
        });

      const first = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_int", ["ws_int", [{ id: "d0" }]], call),
      );
      yield* Deferred.await(firstEntered);

      const queuedLeader = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_int", ["ws_int", [{ id: "leader" }]], call),
      );
      const cancelledJoiner = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_int", ["ws_int", [{ id: "cancelled" }]], call),
      );
      const survivingJoiner = yield* Effect.forkChild(
        batcher.receive("Peal.WorkspacePostsView/ws_int", ["ws_int", [{ id: "survivor" }]], call),
      );

      yield* Effect.yieldNow;
      yield* Fiber.interrupt(cancelledJoiner);
      yield* Fiber.interrupt(queuedLeader);
      yield* Deferred.succeed(releaseFirst, undefined);

      yield* Fiber.join(first);
      yield* Fiber.join(survivingJoiner);

      expect(applied).toEqual(["d0", "survivor"]);
      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );

  it.live("retries innocent joiners when the leader is interrupted during fallback replay", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>();
      const firstEntered = Deferred.makeUnsafe<void>();
      const releaseFirst = Deferred.makeUnsafe<void>();
      const joinerReplayEntered = Deferred.makeUnsafe<void>();
      const blockJoinerReplay = Deferred.makeUnsafe<void>();
      const applied: string[] = [];
      let joinerAttempts = 0;

      const call = (args: readonly unknown[]) =>
        Effect.gen(function* () {
          const ids = deliveriesOf(args).map((delivery) => delivery.id);
          if (ids.length === 1 && ids[0] === "d0") {
            yield* Deferred.succeed(firstEntered, undefined);
            yield* Deferred.await(releaseFirst);
            applied.push("d0");

            return undefined;
          }
          // Force the coalesced batch into per-entry fallback replay.
          if (ids.length > 1) {
            return { [DefectTag]: "batch-failure-forces-replay" };
          }
          if (ids[0] === "joiner1") {
            joinerAttempts += 1;
            if (joinerAttempts === 1) {
              // First attempt runs on the leader fiber; hold until leader is interrupted.
              yield* Deferred.succeed(joinerReplayEntered, undefined);
              yield* Deferred.await(blockJoinerReplay);
            }
          }
          applied.push(...ids);

          return undefined;
        });

      const first = yield* Effect.forkChild(
        batcher.receive(
          "Peal.WorkspacePostsView/ws_replay_int",
          ["ws_replay_int", [{ id: "d0" }]],
          call,
        ),
      );
      yield* Deferred.await(firstEntered);

      const leader = yield* Effect.forkChild(
        batcher.receive(
          "Peal.WorkspacePostsView/ws_replay_int",
          ["ws_replay_int", [{ id: "leader" }]],
          call,
        ),
      );
      const joiner1 = yield* Effect.forkChild(
        batcher.receive(
          "Peal.WorkspacePostsView/ws_replay_int",
          ["ws_replay_int", [{ id: "joiner1" }]],
          call,
        ),
      );
      const joiner2 = yield* Effect.forkChild(
        batcher.receive(
          "Peal.WorkspacePostsView/ws_replay_int",
          ["ws_replay_int", [{ id: "joiner2" }]],
          call,
        ),
      );

      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseFirst, undefined);
      yield* Fiber.join(first);

      // Interrupt the leader right while it is replaying `joiner1`.
      yield* Deferred.await(joinerReplayEntered);
      yield* Fiber.interrupt(leader);

      // Both innocent joiners must wake with Retry, re-submit cleanly, and succeed.
      const j1Exit = yield* Fiber.await(joiner1);
      const j2Exit = yield* Fiber.await(joiner2);
      expect(Exit.isSuccess(j1Exit)).toBe(true);
      expect(Exit.isSuccess(j2Exit)).toBe(true);
      expect(applied).toEqual(["d0", "leader", "joiner1", "joiner2"]);
      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );

  it.live("does not serialize deliveries targeting different views", () =>
    Effect.gen(function* () {
      const batcher = makeViewDeliveryBatcher<TestCallError>();
      const ws1Entered = Deferred.makeUnsafe<void>();
      const ws2Entered = Deferred.makeUnsafe<void>();
      const releaseBoth = Deferred.makeUnsafe<void>();

      const makeCall = (entered: Deferred.Deferred<void>) => () =>
        Effect.gen(function* () {
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(releaseBoth);

          return undefined;
        });

      const f1 = yield* Effect.forkChild(
        batcher.receive(
          "Peal.WorkspacePostsView/ws_1",
          ["ws_1", [{ id: "a" }]],
          makeCall(ws1Entered),
        ),
      );
      const f2 = yield* Effect.forkChild(
        batcher.receive(
          "Peal.WorkspacePostsView/ws_2",
          ["ws_2", [{ id: "b" }]],
          makeCall(ws2Entered),
        ),
      );

      yield* Deferred.await(ws1Entered);
      yield* Deferred.await(ws2Entered);
      yield* Deferred.succeed(releaseBoth, undefined);
      yield* Fiber.join(f1);
      yield* Fiber.join(f2);

      expect(batcher.activeLaneCount()).toBe(0);
    }),
  );
});
