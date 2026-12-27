import { describe, expect, it } from "@effect/vitest";
import { PublishDispatcher } from "@peal/domain";
import { PostId, WorkspaceId } from "@peal/shared/Ids";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import type { ScheduledJobRecord } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"]?.trim() ?? "";
// Older than any other job, so claiming one job always claims a job of these tests.
const PAST = DateTime.makeUnsafe("2000-01-01T00:00:00.000Z");
const PAST_MS = DateTime.toEpochMillis(PAST);

const TestRuntimeContext = Layer.succeed(RuntimeContext, {
  Type: "Peal.TestRuntimeContext",
  env: {},
  get: <T>() => Effect.succeed<T | undefined>(undefined),
  id: "job-workspace-isolation",
  set: (key: string) => Effect.succeed(key),
});

/** Every job the dispatcher asked to store, in order. */
const enqueued: Pick<ScheduledJobRecord, "id" | "kind" | "workspaceId">[] = [];

const withDispatcher = (store: Layer.Layer<OperationalStore>) => {
  const recording = Layer.effect(
    OperationalStore,
    Effect.map(OperationalStore, (inner) => ({
      ...inner,
      enqueueJob: (job: Parameters<typeof inner.enqueueJob>[0]) => {
        enqueued.push(job);

        return inner.enqueueJob(job);
      },
    })),
  ).pipe(Layer.provide(store));

  return PublishDispatcherLive.pipe(
    Layer.provideMerge(recording),
    Layer.provideMerge(TestRuntimeContext),
  );
};

/** The jobs of `kind` these workspaces have in the store. */
const storedJobs = (kind: ScheduledJobRecord["kind"], workspaceIds: readonly string[]) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const ids = new Set<string>();
    for (const job of enqueued) {
      if (job.kind === kind) {
        ids.add(job.id);
      }
    }
    const jobs = yield* Effect.forEach(ids, (id) => store.getJob(id), { concurrency: 1 });

    return jobs.filter(
      (job): job is ScheduledJobRecord => job !== null && workspaceIds.includes(job.workspaceId),
    );
  });

/** Claims the oldest due publish job, as a worker would. */
const claimOldest = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const [job] = yield* store.claimDueJobs("publishPost", { limit: 1 });

  return job;
});

const publishAt = (workspaceId: string, postId: string) =>
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;
    yield* dispatcher.enqueueScheduledPublish({
      postId: PostId.make(postId),
      scheduledAt: PAST,
      workspaceId: WorkspaceId.make(workspaceId),
    });
  });

const cancel = (workspaceId: string, postId: string) =>
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;
    yield* dispatcher.cancelScheduledPublish({
      postId: PostId.make(postId),
      workspaceId: WorkspaceId.make(workspaceId),
    });
  });

const legacyPublishJob = (workspaceId: string, postId: string) => ({
  fingerprint: null,
  id: `pub_${workspaceId}_${postId}`,
  kind: "publishPost" as const,
  maxAttempts: 3,
  payloadJson: JSON.stringify({ postId, workspaceId }),
  runAtMs: PAST_MS,
  targetRef: postId,
  workspaceId,
});

const suite = (name: string, layer: ReturnType<typeof withDispatcher>) => {
  const uniq = () => Math.random().toString(36).slice(2, 10);
  // The PostgreSQL store is shared with other tests, so leave no due job behind.
  const removeJobs = Effect.gen(function* () {
    const store = yield* OperationalStore;
    const workspaceIds = new Set(enqueued.splice(0).map((job) => job.workspaceId));
    yield* Effect.forEach(workspaceIds, (id) => store.deleteWorkspaceData(id), {
      concurrency: 1,
      discard: true,
    });
  }).pipe(Effect.orDie);

  describe(`scheduled jobs stay inside their workspace (${name})`, () => {
    it.live(
      "cancelling a post never removes the job of a pair whose ids join to the same text",
      () =>
        Effect.gen(function* () {
          const workspace = `ws_${uniq()}`;
          yield* publishAt(workspace, "a_b");
          yield* cancel(`${workspace}_a`, "b");
          const jobs = yield* storedJobs("publishPost", [workspace]);
          expect(jobs.map((job) => job.targetRef)).toEqual(["a_b"]);
        }).pipe(Effect.ensuring(removeJobs), Effect.provide(layer)),
    );

    it.live("scheduling first under the same joined text never blocks the other workspace", () =>
      Effect.gen(function* () {
        const workspace = `ws_${uniq()}`;
        yield* publishAt(`${workspace}_a`, "b");
        yield* publishAt(workspace, "a_b");
        const jobs = yield* storedJobs("publishPost", [workspace, `${workspace}_a`]);
        expect(jobs.map((job) => `${job.workspaceId} ${job.targetRef}`).toSorted()).toEqual(
          [`${workspace} a_b`, `${workspace}_a b`].toSorted(),
        );
      }).pipe(Effect.ensuring(removeJobs), Effect.provide(layer)),
    );

    it.live("live checks and webhooks of two workspaces are separate jobs", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const dispatcher = yield* PublishDispatcher;
        const run = uniq();
        const one = WorkspaceId.make(`ws_1${run}`);
        const two = WorkspaceId.make(`ws_2${run}`);
        const pairs = [
          { endpointId: `wh${run}`, postId: `x_${run}`, targetId: "t", workspaceId: one },
          { endpointId: `wh${run}_x`, postId: run, targetId: "t", workspaceId: two },
        ];
        for (const { endpointId, postId, workspaceId } of pairs) {
          yield* store.saveWebhookEndpoint({
            createdAtIso: "2026-01-01T00:00:00.000Z",
            events: ["post.scheduled"],
            id: endpointId,
            revoked: false,
            secretCiphertext: "enc",
            url: "https://hooks.isolation.example/peal",
            workspaceId,
          });
          yield* dispatcher.emitWebhook({
            eventIdentity: "seq_1",
            eventType: "post.scheduled",
            postId: PostId.make(postId),
            workspaceId,
          });
        }
        const webhooks = yield* storedJobs("webhookDelivery", [one, two]);
        expect(webhooks.map((job) => job.workspaceId).toSorted()).toEqual([one, two]);
        const audits = yield* Effect.forEach([one, two], (id) => store.listAuditEvents(id), {
          concurrency: 1,
        });
        expect(audits.map((list) => list.length)).toEqual([1, 1]);

        for (const [postId, targetId, workspaceId] of [
          [`p${run}`, "t_1", one],
          [`p${run}_t`, "1", two],
        ] as const) {
          yield* dispatcher.enqueueLiveVerification({
            postId: PostId.make(postId),
            targetId,
            workspaceId,
          });
        }
        const checks = yield* storedJobs("liveVerification", [one, two]);
        expect(checks.map((job) => job.workspaceId).toSorted()).toEqual([one, two]);
      }).pipe(Effect.ensuring(removeJobs), Effect.provide(layer)),
    );

    it.live(
      "an enqueue that hits another workspace's job fails and leaves that job as it was",
      () =>
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const workspace = `ws_${uniq()}`;
          const job = legacyPublishJob(workspace, "post_1");
          yield* store.enqueueJob(job);
          const outcome = yield* store
            .enqueueJob({ ...job, targetRef: "post_2", workspaceId: `${workspace}x` })
            .pipe(Effect.result);
          expect(Result.isFailure(outcome)).toBe(true);
          const kept = yield* store.getJob(job.id);
          expect(kept?.workspaceId).toBe(workspace);
          expect(kept?.targetRef).toBe("post_1");
          // Its own workspace may still replace it.
          yield* store.enqueueJob({ ...job, targetRef: "post_3" });
          expect((yield* store.getJob(job.id))?.targetRef).toBe("post_3");
        }).pipe(Effect.ensuring(removeJobs), Effect.provide(layer)),
    );

    it.live("cancelling, completing and failing a job need the workspace it belongs to", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspace = `ws_${uniq()}`;
        const job = legacyPublishJob(workspace, "post_1");
        yield* store.enqueueJob(job);
        yield* store.cancelJob(`${workspace}x`, job.id);
        yield* store.completeJob({ workspaceId: `${workspace}x`, jobId: job.id });
        yield* store.failJob({
          workspaceId: `${workspace}x`,
          jobId: job.id,
          reason: "no",
          retryAtMs: null,
        });
        expect((yield* store.getJob(job.id))?.status).toBe("pending");

        const running = yield* claimOldest;
        expect(running?.id).toBe(job.id);
        const attempts = running?.attempts ?? 0;
        yield* store.completeJob({
          workspaceId: `${workspace}x`,
          jobId: job.id,
          expectedAttempts: attempts,
        });
        yield* store.failJob({
          workspaceId: `${workspace}x`,
          jobId: job.id,
          reason: "no",
          retryAtMs: null,
          expectedAttempts: attempts,
        });
        expect((yield* store.getJob(job.id))?.status).toBe("running");
        yield* store.failJob({
          workspaceId: workspace,
          jobId: job.id,
          reason: "yes",
          retryAtMs: null,
          expectedAttempts: attempts,
        });
        expect((yield* store.getJob(job.id))?.status).toBe("failed");
        yield* store.cancelJob(workspace, job.id);
        const cancelled = yield* store.getJob(job.id);
        expect(cancelled).toBeNull();
      }).pipe(Effect.ensuring(removeJobs), Effect.provide(layer)),
    );

    it.live("jobs stored under the old ids are cancelled, and replaced instead of doubled", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspace = `ws_${uniq()}`;
        yield* store.enqueueJob(legacyPublishJob(workspace, "post_1"));
        yield* cancel(workspace, "post_1");
        const afterCancel = yield* storedJobs("publishPost", [workspace]);
        expect(afterCancel).toEqual([]);

        yield* store.enqueueJob(legacyPublishJob(workspace, "post_2"));
        yield* publishAt(workspace, "post_2");
        const replaced = yield* storedJobs("publishPost", [workspace]);
        expect(replaced.map((job) => job.targetRef)).toEqual(["post_2"]);
        yield* cancel(workspace, "post_2");

        // A worker holds the old job (running): scheduling again adds no second one.
        yield* store.enqueueJob(legacyPublishJob(workspace, "post_3"));
        const held = yield* claimOldest;
        expect(held?.targetRef).toBe("post_3");
        yield* publishAt(workspace, "post_3");
        const second = yield* storedJobs("publishPost", [workspace]);
        expect(second.map((job) => [job.targetRef, job.status])).toEqual([["post_3", "running"]]);
      }).pipe(Effect.ensuring(removeJobs), Effect.provide(layer)),
    );
  });
};

suite("memory", withDispatcher(OperationalStoreMemory));

if (postgresUrl.length > 0) {
  suite(
    "PostgreSQL",
    withDispatcher(
      OperationalStorePostgres.pipe(
        Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 4)),
        Layer.orDie,
      ),
    ),
  );
}
