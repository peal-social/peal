import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { OperationalStorePglite } from "../src/testing.ts";

type Act =
  | { readonly op: "enqueue"; readonly jobId: string }
  | { readonly op: "claim"; readonly worker: string }
  | { readonly op: "complete"; readonly jobId: string }
  | { readonly op: "failRetry"; readonly jobId: string }
  | { readonly op: "acquireFp"; readonly fp: string; readonly postId: string }
  | { readonly op: "releaseFp"; readonly fp: string; readonly postId: string };

const ReplySchema = Schema.Union([
  Schema.Struct({ jobId: Schema.String, kind: Schema.Literal("enqueued") }),
  Schema.Struct({
    jobIds: Schema.Array(Schema.String),
    kind: Schema.Literal("claimed"),
    worker: Schema.String,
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
type Reply = typeof ReplySchema.Type;

interface Snap {
  readonly completedJobs: readonly string[];
  readonly runningJobs: readonly string[];
}

interface State {
  readonly activeFpOwner: Record<string, string>;
  readonly completed: string[];
  readonly enqueued: string[];
  readonly inFlight: string[];
  nextJob: number;
}

interface StoreApp {
  readonly completedJobs: Set<string>;
  readonly runningJobs: Set<string>;
  readonly runtime: ManagedRuntime.ManagedRuntime<OperationalStore, unknown>;
}

const FIXED_RUN_AT_MS = 1_000_000;
const FIXED_TTL_MS = 86_400_000;

const storeHost = host<StoreApp, Act, Reply, Snap>({
  act: async (app, action) => {
    if (action.op === "enqueue") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.enqueueJob({
            fingerprint: null,
            id: action.jobId,
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: FIXED_RUN_AT_MS,
            targetRef: action.jobId,
            workspaceId: "ws_tear",
          });
        }),
      );

      return { jobId: action.jobId, kind: "enqueued" };
    }

    if (action.op === "claim") {
      const claimed = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;

          return yield* store.claimDueJobs("publishPost", 1);
        }),
      );
      const jobIds = claimed.map((job) => job.id);
      for (const id of jobIds) {
        app.runningJobs.add(id);
      }

      return { jobIds, kind: "claimed", worker: action.worker };
    }

    if (action.op === "complete") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.completeJob(action.jobId);
        }),
      );
      app.runningJobs.delete(action.jobId);
      app.completedJobs.add(action.jobId);

      return { kind: "done" };
    }

    if (action.op === "failRetry") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.failJob(action.jobId, "429 rate limited", FIXED_RUN_AT_MS);
        }),
      );
      app.runningJobs.delete(action.jobId);

      return { kind: "done" };
    }

    if (action.op === "acquireFp") {
      const res = await app.runtime.runPromise(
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
        duplicate: res.duplicate,
        existingPostId: res.existingPostId,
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
    runningJobs: [...app.runningJobs].toSorted(),
  }),
  open: () => ({
    completedJobs: new Set<string>(),
    runningJobs: new Set<string>(),
    runtime: ManagedRuntime.make(OperationalStorePglite),
  }),
});

export default test<Act, State, { readonly store: typeof storeHost }>({
  act(w, action) {
    if (action.op === "enqueue") {
      w.state.nextJob += 1;
      w.state.enqueued.push(action.jobId);
    }

    w.hosts.store.send(action);
  },
  check(w) {
    const snap = w.snapshots.store;

    for (const completedId of snap.completedJobs) {
      assert(
        !snap.runningJobs.includes(completedId),
        "completed-not-running",
        `Job ${completedId} is simultaneously running and completed`,
      );
    }
  },
  choices(w): Choice<Act>[] {
    const list: Choice<Act>[] = [
      choice<Act>({ jobId: `job_${String(w.state.nextJob)}`, op: "enqueue" }, 2),
      choice<Act>({ op: "claim", worker: "w1" }, 2),
      choice<Act>({ op: "claim", worker: "w2" }, 2),
      choice<Act>({ fp: "fp_a", op: "acquireFp", postId: "post_1" }, 2),
      choice<Act>({ fp: "fp_a", op: "acquireFp", postId: "post_2" }, 2),
      choice<Act>({ fp: "fp_a", op: "releaseFp", postId: "post_1" }),
      choice<Act>({ fp: "fp_a", op: "releaseFp", postId: "post_2" }),
    ];

    const firstRunning = w.snapshots.store.runningJobs[0];
    if (firstRunning !== undefined) {
      list.push(choice<Act>({ jobId: firstRunning, op: "complete" }, 2));
      list.push(choice<Act>({ jobId: firstRunning, op: "failRetry" }));
    }

    return list;
  },
  concurrency: 2,
  hosts: { store: storeHost },
  id: "operational-store-queue-and-dedupe",
  maxSteps: 16,
  reply(w, sent, rawReply) {
    const decoded = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(decoded)) {
      return;
    }

    const reply = decoded.value;

    if (reply.kind === "claimed") {
      for (const id of reply.jobIds) {
        assert(
          !w.state.completed.includes(id),
          "completed-never-reclaimed",
          `Completed job ${id} was claimed again by ${reply.worker}`,
        );
        assert(
          !w.state.inFlight.includes(id),
          "exclusive-job-claim",
          `Running job ${id} was claimed twice concurrently by ${reply.worker}`,
        );
        w.state.inFlight.push(id);
      }
      return;
    }

    if (sent.action.op === "complete") {
      const idx = w.state.inFlight.indexOf(sent.action.jobId);
      if (idx >= 0) {
        w.state.inFlight.splice(idx, 1);
      }
      if (!w.state.completed.includes(sent.action.jobId)) {
        w.state.completed.push(sent.action.jobId);
      }
      return;
    }

    if (sent.action.op === "failRetry") {
      const idx = w.state.inFlight.indexOf(sent.action.jobId);
      if (idx >= 0) {
        w.state.inFlight.splice(idx, 1);
      }
      return;
    }

    if (reply.kind === "fp") {
      const currentOwner = w.state.activeFpOwner[reply.fp];
      if (!reply.duplicate) {
        assert(
          currentOwner === undefined,
          "fingerprint-mutually-exclusive",
          `Fingerprint ${reply.fp} acquired by ${reply.postId} while held by ${String(currentOwner)}`,
        );
        w.state.activeFpOwner[reply.fp] = reply.postId;
      } else {
        expect(reply.existingPostId, "duplicate-reports-owner").toEqual(currentOwner ?? null);
      }
      return;
    }

    if (sent.action.op === "releaseFp") {
      if (w.state.activeFpOwner[sent.action.fp] === sent.action.postId) {
        delete w.state.activeFpOwner[sent.action.fp];
      }
    }
  },
  state: () => ({
    activeFpOwner: {},
    completed: [],
    enqueued: [],
    inFlight: [],
    nextJob: 0,
  }),
});
