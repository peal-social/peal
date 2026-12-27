import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  OperationalStore,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";

type Act =
  | { readonly maxAttempts: number; readonly op: "enqueue"; readonly jobId: string }
  | { readonly leaseMs: number; readonly op: "claim"; readonly worker: string }
  | { readonly attempts: number; readonly jobId: string; readonly op: "complete" }
  | { readonly attempts: number; readonly jobId: string; readonly op: "failRetry" }
  | { readonly jobId: string; readonly op: "staleComplete"; readonly staleAttempts: number }
  | { readonly fp: string; readonly op: "acquireFp"; readonly postId: string }
  | { readonly fp: string; readonly op: "releaseFp"; readonly postId: string };

const ClaimedJobSchema = Schema.Struct({
  attempts: Schema.Int,
  id: Schema.String,
  maxAttempts: Schema.Int,
});

const ReplySchema = Schema.Union([
  Schema.Struct({ jobId: Schema.String, kind: Schema.Literal("enqueued") }),
  Schema.Struct({
    jobs: Schema.Array(ClaimedJobSchema),
    kind: Schema.Literal("claimed"),
    worker: Schema.String,
  }),
  Schema.Struct({
    jobId: Schema.String,
    kind: Schema.Literal("checked"),
    lastError: Schema.NullOr(Schema.String),
    status: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("done") }),
  Schema.Struct({
    duplicate: Schema.Boolean,
    existingPostId: Schema.NullOr(Schema.String),
    fp: Schema.String,
    kind: Schema.Literal("fp"),
    postId: Schema.String,
  }),
]);

interface Snap {
  readonly completedJobs: readonly string[];
  readonly failedJobs: readonly string[];
  readonly runningAttempts: Readonly<Record<string, number>>;
  readonly runningJobs: readonly string[];
}

interface State {
  readonly activeFpOwner: Record<string, string>;
  readonly completed: string[];
  readonly deadLettered: string[];
  readonly enqueued: string[];
  readonly inFlightAttempts: Record<string, number>;
  readonly leaseExpiredIds: string[];
  readonly maxAttemptsByJob: Record<string, number>;
  nextJob: number;
}

interface StoreApp {
  readonly completedJobs: Set<string>;
  readonly failedJobs: Set<string>;
  readonly knownJobIds: Set<string>;
  readonly runningAttempts: Map<string, number>;
  readonly runningJobs: Set<string>;
  readonly runtime: ManagedRuntime.ManagedRuntime<OperationalStore, never>;
}

const FIXED_RUN_AT_MS = 1_000_000;
const FIXED_TTL_MS = 86_400_000;

const refreshStoreSnapshot = (app: StoreApp) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const nextRunning = new Set<string>();
    const nextRunningAttempts = new Map<string, number>();
    const nextCompleted = new Set<string>();
    const nextFailed = new Set<string>();

    for (const id of app.knownJobIds) {
      const current = yield* store.getJob(id);
      if (current === null) {
        continue;
      }
      if (current.status === "running") {
        nextRunning.add(id);
        nextRunningAttempts.set(id, current.attempts);
      } else if (current.status === "completed") {
        nextCompleted.add(id);
      } else if (current.status === "failed") {
        nextFailed.add(id);
        assert(
          current.lastError === FINAL_ATTEMPT_LEASE_EXPIRED_ERROR ||
            current.lastError === "429 rate limited",
          "dead-letter-error-recorded",
          `Expected dead-letter or prior retry error on ${id}, got ${String(current.lastError)}`,
        );
      }
    }

    app.runningJobs.clear();
    for (const id of nextRunning) {
      app.runningJobs.add(id);
    }
    app.runningAttempts.clear();
    for (const [id, attempts] of nextRunningAttempts) {
      app.runningAttempts.set(id, attempts);
    }
    app.completedJobs.clear();
    for (const id of nextCompleted) {
      app.completedJobs.add(id);
    }
    app.failedJobs.clear();
    for (const id of nextFailed) {
      app.failedJobs.add(id);
    }
  });

const storeHost = host<StoreApp, Act, typeof ReplySchema.Type, Snap>({
  act: async (app, action) => {
    if (action.op === "enqueue") {
      app.knownJobIds.add(action.jobId);
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.enqueueJob({
            fingerprint: null,
            id: action.jobId,
            kind: "publishPost",
            maxAttempts: action.maxAttempts,
            payloadJson: "{}",
            runAtMs: FIXED_RUN_AT_MS,
            targetRef: action.jobId,
            workspaceId: "ws_tear",
          });
          yield* refreshStoreSnapshot(app);
        }),
      );

      return { jobId: action.jobId, kind: "enqueued" };
    }

    if (action.op === "claim") {
      const claimed = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const jobs = yield* store.claimDueJobs("publishPost", {
            limit: 1,
            leaseMs: action.leaseMs,
          });
          yield* refreshStoreSnapshot(app);

          return jobs;
        }),
      );

      return {
        jobs: claimed.map((job) => ({
          attempts: job.attempts,
          id: job.id,
          maxAttempts: job.maxAttempts,
        })),
        kind: "claimed",
        worker: action.worker,
      };
    }

    if (action.op === "complete") {
      const after = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.completeJob({
            workspaceId: "ws_tear",
            jobId: action.jobId,
            expectedAttempts: action.attempts,
          });
          yield* refreshStoreSnapshot(app);

          return yield* store.getJob(action.jobId);
        }),
      );

      return {
        jobId: action.jobId,
        kind: "checked",
        lastError: after?.lastError ?? null,
        status: after?.status ?? null,
      };
    }

    if (action.op === "staleComplete") {
      const after = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.completeJob({
            workspaceId: "ws_tear",
            jobId: action.jobId,
            expectedAttempts: action.staleAttempts,
          });
          yield* refreshStoreSnapshot(app);

          return yield* store.getJob(action.jobId);
        }),
      );

      return {
        jobId: action.jobId,
        kind: "checked",
        lastError: after?.lastError ?? null,
        status: after?.status ?? null,
      };
    }

    if (action.op === "failRetry") {
      const after = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.failJob({
            workspaceId: "ws_tear",
            jobId: action.jobId,
            reason: "429 rate limited",
            retryAtMs: FIXED_RUN_AT_MS,
            expectedAttempts: action.attempts,
          });
          yield* refreshStoreSnapshot(app);

          return yield* store.getJob(action.jobId);
        }),
      );

      return {
        jobId: action.jobId,
        kind: "checked",
        lastError: after?.lastError ?? null,
        status: after?.status ?? null,
      };
    }

    if (action.op === "acquireFp") {
      const result = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;

          return yield* store.checkAndRecordFingerprint({
            fingerprint: action.fp,
            postId: action.postId,
            targetId: "tgt_1",
            ttlMs: FIXED_TTL_MS,
            workspaceId: "ws_tear",
          });
        }),
      );

      return {
        duplicate: result.duplicate,
        existingPostId: result.existingPostId,
        fp: action.fp,
        kind: "fp",
        postId: action.postId,
      };
    }

    await app.runtime.runPromise(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* store.releaseFingerprint(action.fp, action.postId);
      }),
    );

    return { kind: "done" };
  },
  close: async (app) => {
    await app.runtime.dispose();
  },
  observe: (app) => ({
    completedJobs: [...app.completedJobs].toSorted(),
    failedJobs: [...app.failedJobs].toSorted(),
    runningAttempts: Object.fromEntries(app.runningAttempts),
    runningJobs: [...app.runningJobs].toSorted(),
  }),
  open: () => ({
    completedJobs: new Set<string>(),
    failedJobs: new Set<string>(),
    knownJobIds: new Set<string>(),
    runningAttempts: new Map<string, number>(),
    runningJobs: new Set<string>(),
    runtime: ManagedRuntime.make(OperationalStoreMemory),
  }),
});

export default test<Act, State, { readonly store: typeof storeHost }>({
  act(world, action) {
    if (action.op === "enqueue") {
      world.state.nextJob += 1;
      world.state.enqueued.push(action.jobId);
      world.state.maxAttemptsByJob[action.jobId] = action.maxAttempts;
    }

    world.hosts.store.send(action);
  },
  check(world) {
    const snap = world.snapshots.store;

    for (const completedId of snap.completedJobs) {
      assert(
        !snap.runningJobs.includes(completedId),
        "completed-not-running",
        `Job ${completedId} is simultaneously running and completed`,
      );
    }

    for (const failedId of snap.failedJobs) {
      assert(
        !snap.runningJobs.includes(failedId),
        "failed-not-running",
        `Dead-lettered job ${failedId} is still running`,
      );
    }
  },
  choices(world): Choice<Act>[] {
    const list: Choice<Act>[] = [
      choice<Act>(
        {
          jobId: `job_${String(world.state.nextJob)}`,
          maxAttempts: world.state.nextJob % 2 === 0 ? 2 : 3,
          op: "enqueue",
        },
        2,
      ),
      choice<Act>({ leaseMs: 60_000, op: "claim", worker: "w1" }, 2),
      choice<Act>({ leaseMs: 0, op: "claim", worker: "w2_expiring" }, 2),
      choice<Act>({ fp: "fp_a", op: "acquireFp", postId: "post_1" }, 2),
      choice<Act>({ fp: "fp_a", op: "acquireFp", postId: "post_2" }, 2),
      choice<Act>({ fp: "fp_a", op: "releaseFp", postId: "post_1" }),
      choice<Act>({ fp: "fp_a", op: "releaseFp", postId: "post_2" }),
    ];

    const firstRunning = world.snapshots.store.runningJobs[0];
    if (firstRunning !== undefined) {
      const currentAttempts = world.snapshots.store.runningAttempts[firstRunning] ?? 1;
      list.push(choice<Act>({ attempts: currentAttempts, jobId: firstRunning, op: "complete" }, 2));
      list.push(choice<Act>({ attempts: currentAttempts, jobId: firstRunning, op: "failRetry" }));
      if (currentAttempts > 1) {
        list.push(
          choice<Act>(
            { jobId: firstRunning, op: "staleComplete", staleAttempts: currentAttempts - 1 },
            2,
          ),
        );
      }
    }

    return list;
  },
  concurrency: 2,
  hosts: { store: storeHost },
  id: "operational-store-queue-and-dedupe",
  maxSteps: 18,
  reply(world, sent, rawReply) {
    const maybeReply = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(maybeReply)) {
      return;
    }

    const reply = maybeReply.value;

    if (reply.kind === "claimed") {
      for (const job of reply.jobs) {
        assert(
          !world.state.completed.includes(job.id),
          "completed-never-reclaimed",
          `Completed job ${job.id} was claimed again by ${reply.worker}`,
        );
        assert(
          !world.state.deadLettered.includes(job.id),
          "dead-letter-never-reclaimed",
          `Dead-lettered job ${job.id} was claimed again by ${reply.worker}`,
        );
        assert(
          job.attempts <= job.maxAttempts,
          "attempts-within-max",
          `Job ${job.id} exceeded maxAttempts (${String(job.attempts)} > ${String(job.maxAttempts)})`,
        );

        const prevAttempts = world.state.inFlightAttempts[job.id];
        if (prevAttempts !== undefined) {
          assert(
            world.state.leaseExpiredIds.includes(job.id),
            "exclusive-job-claim",
            `Running job ${job.id} with active lease was claimed twice concurrently by ${reply.worker}`,
          );
          assert(
            job.attempts > prevAttempts,
            "reclaim-increments-fencing-token",
            `Reclaimed job ${job.id} did not advance attempts (${String(job.attempts)} <= ${String(prevAttempts)})`,
          );
        }

        world.state.inFlightAttempts[job.id] = job.attempts;
        const expIdx = world.state.leaseExpiredIds.indexOf(job.id);
        if (sent.action.op === "claim" && sent.action.leaseMs === 0) {
          if (expIdx < 0) {
            world.state.leaseExpiredIds.push(job.id);
          }
        } else if (expIdx >= 0) {
          world.state.leaseExpiredIds.splice(expIdx, 1);
        }
      }
      return;
    }

    if (sent.action.op === "staleComplete" && reply.kind === "checked") {
      if (!world.state.completed.includes(sent.action.jobId)) {
        assert(
          reply.status !== "completed",
          "stale-worker-fenced",
          `Stale worker (attempt ${String(sent.action.staleAttempts)}) wrongly completed ${sent.action.jobId}`,
        );
      }
      return;
    }

    if (sent.action.op === "complete" && reply.kind === "checked") {
      if (reply.status === "completed") {
        delete world.state.inFlightAttempts[sent.action.jobId];
        if (!world.state.completed.includes(sent.action.jobId)) {
          world.state.completed.push(sent.action.jobId);
        }
      }
      return;
    }

    if (sent.action.op === "failRetry" && reply.kind === "checked") {
      if (reply.status === "pending" || reply.status === "failed") {
        delete world.state.inFlightAttempts[sent.action.jobId];
        if (reply.status === "failed" && !world.state.deadLettered.includes(sent.action.jobId)) {
          world.state.deadLettered.push(sent.action.jobId);
        }
      }
      return;
    }

    if (reply.kind === "fp") {
      const currentOwner = world.state.activeFpOwner[reply.fp];
      if (!reply.duplicate) {
        assert(
          currentOwner === undefined,
          "fingerprint-mutually-exclusive",
          `Fingerprint ${reply.fp} acquired by ${reply.postId} while held by ${String(currentOwner)}`,
        );
        world.state.activeFpOwner[reply.fp] = reply.postId;
      } else {
        expect(reply.existingPostId, "duplicate-reports-owner").toEqual(currentOwner ?? null);
      }
      return;
    }

    if (sent.action.op === "releaseFp") {
      if (world.state.activeFpOwner[sent.action.fp] === sent.action.postId) {
        delete world.state.activeFpOwner[sent.action.fp];
      }
    }
  },
  state: () => ({
    activeFpOwner: {},
    completed: [],
    deadLettered: [],
    enqueued: [],
    inFlightAttempts: {},
    leaseExpiredIds: [],
    maxAttemptsByJob: {},
    nextJob: 0,
  }),
});
