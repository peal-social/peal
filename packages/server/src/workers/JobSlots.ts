import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type {
  OperationalStoreShape,
  ScheduledJobKind,
  ScheduledJobRecord,
} from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { DEFAULT_JOB_LEASE_MS } from "../db/OperationalStoreTypes.ts";
import type { PealWorkerName } from "./WorkerMetrics.ts";
import { catchAndWarnWorkerFailure } from "./WorkerMetrics.ts";

/** How often free slots look for jobs that became due while others are still running. */
const REFILL_INTERVAL = "15 seconds";

const renewActiveLeases = (
  store: OperationalStoreShape,
  worker: PealWorkerName,
  renewedAtMs: Map<ScheduledJobRecord, number>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const dueJobs: ScheduledJobRecord[] = [];
    for (const [job, renewedMs] of renewedAtMs) {
      if (nowMs - renewedMs >= DEFAULT_JOB_LEASE_MS / 5) {
        renewedAtMs.set(job, nowMs);
        dueJobs.push(job);
      }
    }
    yield* Effect.forEach(
      dueJobs,
      (job) =>
        store
          .renewJobLease({
            workspaceId: job.workspaceId,
            jobId: job.id,
            expectedAttempts: job.attempts,
          })
          .pipe(
            catchAndWarnWorkerFailure({
              entityId: job.id,
              message: `Failed to renew the lease of a running ${job.kind} job`,
              operation: "renew_job_lease",
              worker,
              workspaceId: job.workspaceId,
            }),
          ),
      { concurrency: 4, discard: true },
    );
  });

/**
 * Runs jobs until none is due and none is running, and gives a slot to the next job once free.
 * A job stays leased while it runs, because it can outlast one lease. Leases are renewed before each
 * claim, so a process that was paused doesn't take over its own jobs.
 */
export const runInSlots = <E, R>(input: {
  readonly claim: (limit: number) => Effect.Effect<readonly ScheduledJobRecord[], E, R>;
  readonly kind?: ScheduledJobKind;
  /** When this fails, no other job starts, and those that still run are interrupted. */
  readonly run: (job: ScheduledJobRecord) => Effect.Effect<void, E, R>;
  readonly slots: number;
  readonly worker: PealWorkerName;
}): Effect.Effect<void, E, OperationalStore | R> =>
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const completed = new Set<ScheduledJobRecord>();
      const halted = yield* Deferred.make<never, E>();
      let finishSignal = Deferred.makeUnsafe<void>();
      const renewedAtMs = new Map<ScheduledJobRecord, number>();

      const markFinished = (job: ScheduledJobRecord) =>
        Effect.sync(() => {
          completed.add(job);
          const signal = finishSignal;
          finishSignal = Deferred.makeUnsafe<void>();
          Deferred.doneUnsafe(signal, Exit.void);
        });

      const drainCompleted = (): number => {
        const count = completed.size;
        for (const job of completed) {
          renewedAtMs.delete(job);
        }
        completed.clear();

        return count;
      };

      const waitForSlotRefill = (wakeMark: number) =>
        renewedAtMs.size < input.slots && input.kind !== undefined && store.jobWake !== undefined
          ? store.jobWake.wait(input.kind, REFILL_INTERVAL, wakeMark)
          : Effect.sleep(REFILL_INTERVAL);

      const snapshotWakeMark = (): number =>
        input.kind === undefined ? 0 : (store.jobWake?.snapshot(input.kind) ?? 0);

      const startClaimedJob = (job: ScheduledJobRecord, claimedAtMs: number) => {
        renewedAtMs.set(job, claimedAtMs);

        return input.run(job).pipe(
          Effect.catch((error) => Deferred.fail(halted, error)),
          Effect.ensuring(markFinished(job)),
          Effect.forkScoped,
        );
      };

      const runJobs = Effect.gen(function* () {
        while (true) {
          drainCompleted();
          yield* renewActiveLeases(store, input.worker, renewedAtMs);
          drainCompleted();
          const free = input.slots - renewedAtMs.size;
          const wakeMark = snapshotWakeMark();
          const jobs = free > 0 ? yield* input.claim(free) : [];
          const claimedAtMs = yield* Clock.currentTimeMillis;
          for (const job of jobs) {
            yield* startClaimedJob(job, claimedAtMs);
          }
          if (drainCompleted() > 0) {
            continue;
          }
          if (renewedAtMs.size === 0) {
            return;
          }

          yield* Effect.raceFirst(Deferred.await(finishSignal), waitForSlotRefill(wakeMark));
          drainCompleted();
        }
      });

      const failIfHalted = Effect.suspend(() =>
        Deferred.isDoneUnsafe(halted) ? Deferred.await(halted) : Effect.void,
      );

      yield* Effect.raceFirst(Effect.andThen(runJobs, failIfHalted), Deferred.await(halted));
    }),
  );
