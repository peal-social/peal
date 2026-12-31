import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { ServerConfigSchema } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  haltIfFenced,
  requireWriterFence,
  runUntilFenced,
  WriterFence,
  WriterFencedError,
} from "../src/db/WriterFence.ts";
import { runInSlots } from "../src/workers/JobSlots.ts";
import { runSupervisedCycle } from "../src/workers/WorkerSupervisor.ts";

const fencedError = new WriterFencedError({ currentGeneration: 2, expectedGeneration: 1 });

const fencedServer = {
  check: Effect.fail(fencedError),
  generation: 1,
  write: () => Effect.fail(fencedError),
  writeStatement: () => Effect.fail(fencedError),
};

const countNothing = () => ({ annotations: {}, expired: 0, failed: 0, processed: 0, retried: 0 });

describe("a server that was fenced", () => {
  it.effect("starts no other worker cycle, and one without PostgreSQL does", () =>
    Effect.gen(function* () {
      let cycles = 0;
      const cycle = runSupervisedCycle(
        "webhook-delivery",
        Effect.sync(() => {
          cycles += 1;
        }),
        countNothing,
      );

      yield* haltIfFenced;
      yield* cycle;
      expect(cycles).toBe(1);

      const error = yield* cycle.pipe(
        Effect.provideService(WriterFence, fencedServer),
        Effect.flip,
      );
      expect(error).toBe(fencedError);
      expect(cycles).toBe(1);
    }),
  );

  it.effect("ends the worker whose cycle was fenced, instead of counting a failed cycle", () =>
    Effect.gen(function* () {
      const error = yield* runSupervisedCycle(
        "post-dispatch",
        Effect.fail(fencedError),
        countNothing,
      ).pipe(Effect.flip);

      expect(error).toBe(fencedError);
    }),
  );

  it.effect("interrupts the jobs that still run once one of them was fenced", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      for (const id of ["job_fenced", "job_running"]) {
        yield* store.enqueueJob({
          fingerprint: null,
          id,
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: 0,
          targetRef: id,
          workspaceId: "ws_slots",
        });
      }
      const running = yield* Deferred.make<void>();
      let wasInterrupted = false;

      const error = yield* runInSlots({
        claim: (limit) => Effect.orDie(store.claimDueJobs("publishPost", { limit })),
        run: (job) =>
          job.id === "job_fenced"
            ? Effect.andThen(Deferred.await(running), Effect.fail(fencedError))
            : Deferred.succeed(running, undefined).pipe(
                Effect.andThen(Effect.never),
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    wasInterrupted = true;
                  }),
                ),
              ),
        slots: 2,
        worker: "post-dispatch",
      }).pipe(Effect.flip);

      expect(error).toBe(fencedError);
      expect(wasInterrupted).toBe(true);
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("may not write directly without a claim", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(requireWriterFence);

      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});

describe("the process of a server", () => {
  it.effect("closes the server that was fenced, then fails", () =>
    Effect.gen(function* () {
      let isClosed = false;
      const error = yield* runUntilFenced((onFenced) =>
        onFenced(fencedError).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              isClosed = true;
            }),
          ),
        ),
      ).pipe(Effect.flip);

      expect(error).toBe(fencedError);
      expect(isClosed).toBe(true);
    }),
  );

  it.effect("fails ten seconds later when the fenced server doesn't close", () =>
    Effect.gen(function* () {
      const process = yield* runUntilFenced((onFenced) =>
        onFenced(fencedError).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Effect.never),
        ),
      ).pipe(Effect.exit, Effect.forkChild);

      yield* TestClock.adjust("9 seconds");
      expect(process.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      const exit = yield* Fiber.join(process);
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect("waits for the server to close when it is told to stop", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const closing = yield* Deferred.make<void>();
      const process = yield* runUntilFenced(() =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.await(closing)),
        ),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(started);

      const stop = yield* Effect.forkChild(Fiber.interrupt(process));
      yield* TestClock.adjust("1 minute");
      expect(process.pollUnsafe()).toBeUndefined();

      yield* Deferred.succeed(closing, undefined);
      yield* Fiber.join(stop);
      expect(process.pollUnsafe()).toBeDefined();
    }),
  );

  it.effect("fails with the server's own error when it can't start", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(runUntilFenced(() => Effect.fail("no database")));
      expect(error).toBe("no database");
    }),
  );
});

describe("the size of the PostgreSQL pool", () => {
  const parse = (environment: Record<string, string>) =>
    ServerConfigSchema.parse(ConfigProvider.fromUnknown(environment)).pipe(
      Effect.map(({ postgresMaxConnections, postgresMinConnections }) => [
        postgresMinConnections,
        postgresMaxConnections,
      ]),
    );

  it.effect("is 24 with 8 kept open unless the environment says otherwise", () =>
    Effect.gen(function* () {
      const byDefault = yield* parse({});
      expect(byDefault).toEqual([8, 24]);
      const lowered = yield* parse({ PEAL_POSTGRES_MAX_CONNECTIONS: "16" });
      expect(lowered).toEqual([8, 16]);
      const smallest = yield* parse({
        PEAL_POSTGRES_MAX_CONNECTIONS: "2",
        PEAL_POSTGRES_MIN_CONNECTIONS: "0",
      });
      expect(smallest).toEqual([0, 2]);
    }),
  );

  it.effect("keeps no more connections open than it may have", () =>
    Effect.gen(function* () {
      const small = yield* parse({ PEAL_POSTGRES_MAX_CONNECTIONS: "4" });
      expect(small).toEqual([4, 4]);
    }),
  );

  it.effect("is refused when it leaves work waiting for itself, or isn't a whole number", () =>
    Effect.gen(function* () {
      for (const environment of [
        { PEAL_POSTGRES_MAX_CONNECTIONS: "1" },
        { PEAL_POSTGRES_MAX_CONNECTIONS: "12.5" },
        { PEAL_POSTGRES_MAX_CONNECTIONS: "many" },
        { PEAL_POSTGRES_MIN_CONNECTIONS: "-1" },
      ]) {
        const exit = yield* Effect.exit(parse(environment));
        expect(Exit.isFailure(exit)).toBe(true);
      }
    }),
  );
});
