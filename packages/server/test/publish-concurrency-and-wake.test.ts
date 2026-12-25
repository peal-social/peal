import { describe, expect, it } from "@effect/vitest";
import { CreatePost, PealApi, SchedulePost } from "@peal/domain";
import { PostId, PostTargetId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { DEFAULT_JOB_LEASE_MS } from "../src/db/OperationalStoreTypes.ts";
import { runInSlots } from "../src/workers/JobSlots.ts";
import { makeJobWake } from "../src/workers/JobWake.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { makePealWorkersLive } from "../src/workers/WorkerSupervisor.ts";
import {
  decodeRequestBody,
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  seedXAccount,
  xConfig,
} from "./connection-harness.ts";

/** Yields virtual time and lets microtasks / WebCrypto promises settle. */
const settle = (steps = 5, stepMs = 10) =>
  Effect.gen(function* () {
    for (let step = 0; step < steps; step += 1) {
      yield* TestClock.adjust(stepMs);
      yield* Effect.promise(() => Bun.sleep(1));
    }
  });

const scheduleXPostAt = (input: {
  readonly postId: string;
  readonly prefix: string;
  readonly scheduledAtMs: number;
  readonly socialAccountId: ReturnType<typeof seedXAccount> extends Effect.Effect<
    infer A,
    infer _E,
    infer _R
  >
    ? A
    : never;
  readonly text: string;
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const headers = Headers.fromInput({ authorization: `Bearer ${input.prefix}_owner` });
    const postId = PostId.make(input.postId);

    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: `ik_${input.postId}`,
        parts: [{ mediaIds: [], text: input.text }],
        postId,
        targets: [
          {
            options: { platform: "x" },
            platform: "x",
            socialAccountId: input.socialAccountId,
            targetId: PostTargetId.make(`tgt_${input.postId}`),
          },
        ],
        workspaceId: input.workspaceId,
      }),
      { headers },
    );
    yield* peal.SchedulePost(
      new SchedulePost({
        postId,
        scheduledAt: DateTime.makeUnsafe(input.scheduledAtMs),
        timeZone: TimeZone.make("UTC"),
        workspaceId: input.workspaceId,
      }),
      { headers },
    );
  });

describe("JobWake coordinator", () => {
  it.effect("never misses a notification that arrives between snapshot and wait", () =>
    Effect.gen(function* () {
      const wake = makeJobWake<"publishPost">();
      const nowMs = yield* Clock.currentTimeMillis;

      const mark = wake.snapshot("publishPost");
      yield* wake.notify("publishPost", nowMs);

      const waiter = yield* Effect.forkChild(wake.wait("publishPost", "10 minutes", mark));
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;

      expect(waiter.pollUnsafe()).toBeDefined();
      yield* Fiber.join(waiter);
    }),
  );

  it.effect("wakes at an upcoming runAtMs and does not busy-loop once consumed", () =>
    Effect.gen(function* () {
      const wake = makeJobWake<"publishPost">();
      const startMs = yield* Clock.currentTimeMillis;

      yield* wake.notify("publishPost", startMs + 3_000);
      const firstMark = wake.snapshot("publishPost");
      const waiter = yield* Effect.forkChild(wake.wait("publishPost", "10 minutes", firstMark));

      yield* TestClock.adjust("2 seconds");
      expect(waiter.pollUnsafe()).toBeUndefined();

      yield* TestClock.adjust("1 second");
      yield* Fiber.join(waiter);

      // Once that timestamp has been consumed, the next wait sleeps for its full interval.
      const secondMark = wake.snapshot("publishPost");
      const secondWaiter = yield* Effect.forkChild(
        wake.wait("publishPost", "10 minutes", secondMark),
      );
      yield* TestClock.adjust("5 minutes");
      expect(secondWaiter.pollUnsafe()).toBeUndefined();

      yield* TestClock.adjust("5 minutes");
      yield* Fiber.join(secondWaiter);
    }),
  );

  it.effect("wakes at the earlier of multiple future runAtMs notifications", () =>
    Effect.gen(function* () {
      const wake = makeJobWake<"publishPost">();
      const startMs = yield* Clock.currentTimeMillis;

      // Later time first, then an earlier time, then an even later time that must not override it.
      yield* wake.notify("publishPost", startMs + 6_000);
      yield* wake.notify("publishPost", startMs + 2_000);
      yield* wake.notify("publishPost", startMs + 8_000);

      const mark = wake.snapshot("publishPost");
      const waiter = yield* Effect.forkChild(wake.wait("publishPost", "10 minutes", mark));
      yield* TestClock.adjust("1 second");
      expect(waiter.pollUnsafe()).toBeUndefined();

      yield* TestClock.adjust("1 second");
      yield* Fiber.join(waiter);
    }),
  );

  it.effect("wakes immediately on due runAtMs without clearing a tracked future wake time", () =>
    Effect.gen(function* () {
      const wake = makeJobWake<"publishPost">();
      const startMs = yield* Clock.currentTimeMillis;

      // Schedule a future job at +5s, then notify an immediate job with runAtMs === nowMs.
      yield* wake.notify("publishPost", startMs + 5_000);
      const mark = wake.snapshot("publishPost");
      yield* wake.notify("publishPost", startMs);

      const immediateWaiter = yield* Effect.forkChild(wake.wait("publishPost", "10 minutes", mark));
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      expect(immediateWaiter.pollUnsafe()).toBeDefined();
      yield* Fiber.join(immediateWaiter);

      // The future +5s wake time must still be intact and wake at +5s.
      const afterImmediateMark = wake.snapshot("publishPost");
      const futureWaiter = yield* Effect.forkChild(
        wake.wait("publishPost", "10 minutes", afterImmediateMark),
      );
      yield* TestClock.adjust("4 seconds");
      expect(futureWaiter.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(futureWaiter);
    }),
  );
});

describe("immediate worker wake on enqueue", () => {
  it.effect("wakes post-dispatch for an immediate post without waiting for the poll interval", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const publishedTexts: string[] = [];
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config: { billingEnabled: false, ...xConfig },
          onOutbound: (request) => {
            const { pathname } = new URL(request.url);
            if (pathname === "/2/tweets") {
              publishedTexts.push(decodeRequestBody(request));

              return jsonReply({ data: { id: `tw_${String(publishedTexts.length)}`, text: "ok" } });
            }

            return jsonReply({});
          },
        });

        yield* Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_wake_now");
          yield* seedConnectionWorkspace({ prefix: "wakenow", tier: "pro", workspaceId });
          const socialAccountId = yield* seedXAccount({
            accountId: "soc_wakenow",
            oauthClientId: "x_peal_client",
            prefix: "wakenow",
            workspaceId,
          });
          yield* runtime.control.drain;

          yield* Layer.build(
            makePealWorkersLive({
              erasureInterval: "1 hour",
              liveVerificationInterval: "1 hour",
              mediaDeletionInterval: "1 hour",
              metricsSyncInterval: "1 hour",
              postDispatchInterval: "10 minutes",
              scheduledJobPruneInterval: "1 hour",
              tokenHealthInterval: "1 hour",
              webhookDeliveryInterval: "10 minutes",
            }).pipe(Layer.provide(sharedLayer)),
          );
          // Let the initial empty cycle finish and enter the 10-minute wait.
          yield* settle(10, 50);
          expect(publishedTexts).toHaveLength(0);

          const nowMs = yield* Clock.currentTimeMillis;
          yield* scheduleXPostAt({
            postId: "post_wake_now",
            prefix: "wakenow",
            scheduledAtMs: nowMs,
            socialAccountId,
            text: "Immediate publish wake",
            workspaceId,
          });
          yield* runtime.control.drain;

          // Advance well below the 10-minute poll interval; JobWake must wake the dispatcher.
          yield* settle(20, 20);
          expect(publishedTexts).toHaveLength(1);
          expect(publishedTexts[0]).toContain("Immediate publish wake");
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.effect(
    "wakes post-dispatch right at a near-future scheduled time before the poll interval",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const publishedTexts: string[] = [];
          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false, ...xConfig },
            onOutbound: (request) => {
              const { pathname } = new URL(request.url);
              if (pathname === "/2/tweets") {
                publishedTexts.push(decodeRequestBody(request));

                return jsonReply({
                  data: { id: `tw_${String(publishedTexts.length)}`, text: "ok" },
                });
              }

              return jsonReply({});
            },
          });

          yield* Effect.gen(function* () {
            const workspaceId = WorkspaceId.make("ws_wake_future");
            yield* seedConnectionWorkspace({ prefix: "wakefuture", tier: "pro", workspaceId });
            const socialAccountId = yield* seedXAccount({
              accountId: "soc_wakefuture",
              oauthClientId: "x_peal_client",
              prefix: "wakefuture",
              workspaceId,
            });
            yield* runtime.control.drain;

            yield* Layer.build(
              makePealWorkersLive({
                erasureInterval: "1 hour",
                liveVerificationInterval: "1 hour",
                mediaDeletionInterval: "1 hour",
                metricsSyncInterval: "1 hour",
                postDispatchInterval: "10 minutes",
                scheduledJobPruneInterval: "1 hour",
                tokenHealthInterval: "1 hour",
                webhookDeliveryInterval: "10 minutes",
              }).pipe(Layer.provide(sharedLayer)),
            );
            yield* settle(10, 50);

            const nowMs = yield* Clock.currentTimeMillis;
            yield* scheduleXPostAt({
              postId: "post_wake_future",
              prefix: "wakefuture",
              scheduledAtMs: nowMs + 3_000,
              socialAccountId,
              text: "Future scheduled wake",
              workspaceId,
            });
            yield* runtime.control.drain;

            // Not due yet at +1s.
            yield* settle(5, 200);
            expect(publishedTexts).toHaveLength(0);

            // Due at +3s, well before the 10-minute poll interval.
            yield* settle(15, 200);
            expect(publishedTexts).toHaveLength(1);
            expect(publishedTexts[0]).toContain("Future scheduled wake");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.effect(
    "wakes webhook-delivery immediately on enqueue without waiting for the poll interval",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const deliveredUrls: string[] = [];
          const { sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false, ...xConfig },
            onOutbound: (request) => {
              if (request.url.startsWith("https://hooks.wake-test.example")) {
                deliveredUrls.push(request.url);

                return jsonReply({ ok: true });
              }

              return jsonReply({});
            },
          });

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            yield* Layer.build(
              makePealWorkersLive({
                erasureInterval: "1 hour",
                liveVerificationInterval: "1 hour",
                mediaDeletionInterval: "1 hour",
                metricsSyncInterval: "1 hour",
                postDispatchInterval: "10 minutes",
                scheduledJobPruneInterval: "1 hour",
                tokenHealthInterval: "1 hour",
                webhookDeliveryInterval: "10 minutes",
              }).pipe(Layer.provide(sharedLayer)),
            );
            yield* settle(10, 50);
            expect(deliveredUrls).toHaveLength(0);

            const nowMs = yield* Clock.currentTimeMillis;
            yield* store.enqueueJob({
              fingerprint: null,
              id: "wh_wake_immediate",
              kind: "webhookDelivery",
              maxAttempts: 3,
              payloadJson: JSON.stringify({
                endpointUrl: "https://hooks.wake-test.example/events",
                eventType: "post.published",
                payloadJson: JSON.stringify({ ok: true }),
                secret: "whsec_c3ludGhldGljLXNlY3JldA==",
                workspaceId: "ws_wh_wake",
              }),
              runAtMs: nowMs,
              targetRef: "endpoint_1",
              workspaceId: "ws_wh_wake",
            });

            yield* settle(20, 20);
            expect(deliveredUrls).toEqual(["https://hooks.wake-test.example/events"]);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.effect(
    "wakes runInSlots immediately for a newly enqueued job while a slow job holds another slot",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;
        const slowStarted = yield* Deferred.make<void>();
        const releaseSlow = yield* Deferred.make<void>();
        const fastFinished = yield* Deferred.make<void>();

        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_slow",
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: nowMs,
          targetRef: "slow",
          workspaceId: "ws_slow",
        });

        const slotsFiber = yield* runInSlots({
          claim: (limit) => Effect.orDie(store.claimDueJobs("publishPost", limit)),
          kind: "publishPost",
          run: (job) =>
            job.id === "job_slow"
              ? Deferred.succeed(slowStarted, undefined).pipe(
                  Effect.andThen(Deferred.await(releaseSlow)),
                  Effect.andThen(
                    Effect.orDie(store.completeJob(job.workspaceId, job.id, job.attempts)),
                  ),
                )
              : store
                  .completeJob(job.workspaceId, job.id, job.attempts)
                  .pipe(
                    Effect.orDie,
                    Effect.andThen(Deferred.succeed(fastFinished, undefined)),
                    Effect.asVoid,
                  ),
          slots: 4,
          worker: "post-dispatch",
        }).pipe(Effect.forkChild);

        yield* Deferred.await(slowStarted);

        // Enqueue a second immediate job while job_slow still holds slot 1.
        // Without JobWake in runInSlots, this would wait 15 seconds for REFILL_INTERVAL.
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_fast",
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: nowMs,
          targetRef: "fast",
          workspaceId: "ws_fast",
        });

        yield* Deferred.await(fastFinished);
        expect((yield* store.getJob("job_fast"))?.status).toBe("completed");
        expect((yield* store.getJob("job_slow"))?.status).toBe("running");

        yield* Deferred.succeed(releaseSlow, undefined);
        yield* Fiber.join(slotsFiber);
        expect((yield* store.getJob("job_slow"))?.status).toBe("completed");
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("does not invoke jobWake.wait or re-claim while all slots are full", () =>
    Effect.gen(function* () {
      const inner = yield* OperationalStore;
      const innerWake = inner.jobWake;
      let wakeWaitCalls = 0;
      const spiedStore = {
        ...inner,
        ...(innerWake === undefined
          ? {}
          : {
              jobWake: {
                ...innerWake,
                wait: (
                  kind: Parameters<typeof innerWake.wait>[0],
                  maxWait: Parameters<typeof innerWake.wait>[1],
                  sinceSeq: number,
                ) => {
                  wakeWaitCalls += 1;

                  return innerWake.wait(kind, maxWait, sinceSeq);
                },
              },
            }),
      };

      const nowMs = yield* Clock.currentTimeMillis;
      const slotHeld = yield* Deferred.make<void>();
      const releaseSlot = yield* Deferred.make<void>();
      let claimCalls = 0;

      yield* spiedStore.enqueueJob({
        fingerprint: null,
        id: "job_full_1",
        kind: "publishPost",
        maxAttempts: 3,
        payloadJson: "{}",
        runAtMs: nowMs,
        targetRef: "full_1",
        workspaceId: "ws_full",
      });

      const slotsFiber = yield* runInSlots({
        claim: (limit) => {
          claimCalls += 1;

          return Effect.orDie(spiedStore.claimDueJobs("publishPost", limit));
        },
        kind: "publishPost",
        run: (job) =>
          job.id === "job_full_1"
            ? Deferred.succeed(slotHeld, undefined).pipe(
                Effect.andThen(Deferred.await(releaseSlot)),
                Effect.andThen(
                  Effect.orDie(spiedStore.completeJob(job.workspaceId, job.id, job.attempts)),
                ),
              )
            : Effect.orDie(spiedStore.completeJob(job.workspaceId, job.id, job.attempts)),
        slots: 1,
        worker: "post-dispatch",
      }).pipe(Effect.provideService(OperationalStore, spiedStore), Effect.forkChild);

      yield* Deferred.await(slotHeld);
      expect(claimCalls).toBe(1);
      expect(wakeWaitCalls).toBe(0);

      // Enqueue a second job while the only slot is busy; neither jobWake.wait nor claim may run yet.
      yield* spiedStore.enqueueJob({
        fingerprint: null,
        id: "job_full_2",
        kind: "publishPost",
        maxAttempts: 3,
        payloadJson: "{}",
        runAtMs: nowMs,
        targetRef: "full_2",
        workspaceId: "ws_full",
      });
      yield* settle(5, 10);
      expect(claimCalls).toBe(1);
      expect(wakeWaitCalls).toBe(0);

      yield* Deferred.succeed(releaseSlot, undefined);
      yield* Fiber.join(slotsFiber);
      expect((yield* spiedStore.getJob("job_full_2"))?.status).toBe("completed");
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("does not miss a job enqueued during claim inside runInSlots", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const nowMs = yield* Clock.currentTimeMillis;
      const releaseSlow = yield* Deferred.make<void>();
      const arrivedFinished = yield* Deferred.make<void>();
      let injected = false;

      yield* store.enqueueJob({
        fingerprint: null,
        id: "job_mid_slow",
        kind: "publishPost",
        maxAttempts: 3,
        payloadJson: "{}",
        runAtMs: nowMs,
        targetRef: "mid_slow",
        workspaceId: "ws_mid",
      });

      const slotsFiber = yield* runInSlots({
        claim: (limit) =>
          Effect.gen(function* () {
            const claimed = yield* store.claimDueJobs("publishPost", limit);
            if (!injected && claimed.length > 0) {
              injected = true;
              // Enqueue right after claim returned, BEFORE runInSlots enters its wait!
              yield* store.enqueueJob({
                fingerprint: null,
                id: "job_mid_arrived",
                kind: "publishPost",
                maxAttempts: 3,
                payloadJson: "{}",
                runAtMs: nowMs,
                targetRef: "mid_arrived",
                workspaceId: "ws_mid_2",
              });
            }

            return claimed;
          }).pipe(Effect.orDie),
        kind: "publishPost",
        run: (job) =>
          job.id === "job_mid_slow"
            ? Deferred.await(releaseSlow).pipe(
                Effect.andThen(
                  Effect.orDie(store.completeJob(job.workspaceId, job.id, job.attempts)),
                ),
              )
            : store
                .completeJob(job.workspaceId, job.id, job.attempts)
                .pipe(
                  Effect.orDie,
                  Effect.andThen(Deferred.succeed(arrivedFinished, undefined)),
                  Effect.asVoid,
                ),
        slots: 4,
        worker: "post-dispatch",
      }).pipe(Effect.forkChild);

      // Must complete immediately without advancing TestClock by REFILL_INTERVAL (15s).
      yield* Deferred.await(arrivedFinished);
      expect((yield* store.getJob("job_mid_arrived"))?.status).toBe("completed");

      yield* Deferred.succeed(releaseSlow, undefined);
      yield* Fiber.join(slotsFiber);
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("falls back to periodic polling when OperationalStore omits jobWake", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const deliveredUrls: string[] = [];
        const { sharedLayer } = yield* makeConnectionHarness({
          config: { billingEnabled: false, ...xConfig },
          onOutbound: (request) => {
            if (request.url.startsWith("https://hooks.nowake.example")) {
              deliveredUrls.push(request.url);

              return jsonReply({ ok: true });
            }

            return jsonReply({});
          },
        });

        const withoutWakeLayer = Layer.merge(
          sharedLayer,
          Layer.effect(
            OperationalStore,
            Effect.map(OperationalStore, ({ jobWake: _omitted, ...rest }) => rest),
          ).pipe(Layer.provide(sharedLayer)),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* Layer.build(
            makePealWorkersLive({
              erasureInterval: "1 hour",
              liveVerificationInterval: "1 hour",
              mediaDeletionInterval: "1 hour",
              metricsSyncInterval: "1 hour",
              postDispatchInterval: "1 hour",
              scheduledJobPruneInterval: "1 hour",
              tokenHealthInterval: "1 hour",
              webhookDeliveryInterval: "5 seconds",
            }).pipe(Layer.provide(withoutWakeLayer)),
          );
          yield* settle(5, 20);

          const nowMs = yield* Clock.currentTimeMillis;
          yield* store.enqueueJob({
            fingerprint: null,
            id: "wh_nowake",
            kind: "webhookDelivery",
            maxAttempts: 3,
            payloadJson: JSON.stringify({
              endpointUrl: "https://hooks.nowake.example/events",
              eventType: "post.published",
              payloadJson: JSON.stringify({ ok: true }),
              secret: "whsec_c3ludGhldGljLXNlY3JldA==",
              workspaceId: "ws_wh_nowake",
            }),
            runAtMs: nowMs,
            targetRef: "endpoint_1",
            workspaceId: "ws_wh_nowake",
          });

          // Without jobWake, delivery waits for the 5-second interval rather than waking early.
          yield* settle(5, 20);
          expect(deliveredUrls).toHaveLength(0);

          yield* TestClock.adjust("5 seconds");
          yield* settle(10, 20);
          expect(deliveredUrls).toEqual(["https://hooks.nowake.example/events"]);
        }).pipe(Effect.provide(withoutWakeLayer));
      }),
    ),
  );
});

describe("concurrent dispatch throughput, multi-tenant fairness, and clean shutdown", () => {
  it.live(
    "does not starve workspace B behind 50 posts from workspace A while bounding workspace A",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const order: string[] = [];
          let activeA = 0;
          let maxActiveA = 0;

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false, ...xConfig },
            onOutbound: (request) => {
              const { pathname } = new URL(request.url);
              if (pathname !== "/2/tweets") {
                return jsonReply({});
              }
              const body = decodeRequestBody(request);
              const isA = body.includes("wsA_post_");
              const label = isA ? "A" : "B";

              return Effect.acquireUseRelease(
                Effect.sync(() => {
                  order.push(label);
                  if (isA) {
                    activeA += 1;
                    maxActiveA = Math.max(maxActiveA, activeA);
                  }
                }),
                () =>
                  Effect.sleep("15 millis").pipe(
                    Effect.as(
                      jsonReply({ data: { id: `tw_${String(order.length)}`, text: label } }),
                    ),
                  ),
                () =>
                  Effect.sync(() => {
                    if (isA) {
                      activeA -= 1;
                    }
                  }),
              );
            },
          });

          yield* Effect.gen(function* () {
            const wsA = WorkspaceId.make("ws_fair_a");
            const wsB = WorkspaceId.make("ws_fair_b");
            yield* seedConnectionWorkspace({ prefix: "faira", tier: "pro", workspaceId: wsA });
            yield* seedConnectionWorkspace({ prefix: "fairb", tier: "pro", workspaceId: wsB });
            const accA = yield* seedXAccount({
              accountId: "soc_fair_a",
              oauthClientId: "x_peal_client",
              prefix: "faira",
              workspaceId: wsA,
            });
            const accB = yield* seedXAccount({
              accountId: "soc_fair_b",
              oauthClientId: "x_peal_client",
              prefix: "fairb",
              workspaceId: wsB,
            });

            const dueMs = (yield* Clock.currentTimeMillis) - 60_000;
            yield* Effect.forEach(
              Array.from({ length: 50 }, (_, index) => index),
              (index) =>
                scheduleXPostAt({
                  postId: `post_a_${String(index)}`,
                  prefix: "faira",
                  scheduledAtMs: dueMs + index,
                  socialAccountId: accA,
                  text: `wsA_post_${String(index)}`,
                  workspaceId: wsA,
                }),
              { concurrency: 8 },
            );
            yield* Effect.forEach(
              [0, 1],
              (index) =>
                scheduleXPostAt({
                  postId: `post_b_${String(index)}`,
                  prefix: "fairb",
                  scheduledAtMs: dueMs + 1000 + index,
                  socialAccountId: accB,
                  text: `wsB_post_${String(index)}`,
                  workspaceId: wsB,
                }),
              { concurrency: 2 },
            );
            yield* runtime.control.drain;

            const summary = yield* runPostDispatchOnce();
            expect(summary.completedJobs).toBe(52);
            expect(summary.publishedTargets).toBe(52);
            expect(order).toHaveLength(52);

            // Workspace B's 2 posts must run in the opening wave, never starved behind all 50 of A.
            const bPositions = order.flatMap((label, idx) => (label === "B" ? [idx] : []));
            expect(bPositions).toHaveLength(2);
            expect(Math.max(...bPositions)).toBeLessThan(12);

            // Workspace A gets higher throughput (> 2) while strictly bounded by its per-workspace share (8).
            expect(maxActiveA).toBeGreaterThan(2);
            expect(maxActiveA).toBeLessThanOrEqual(8);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    30_000,
  );

  it.effect(
    "dispatches across more than 4 concurrent slots and stops cleanly on interruption without leaking leases",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let inflight = 0;
          let peakInflight = 0;
          const reachedTwelve = yield* Deferred.make<void>();
          const releaseAll = yield* Deferred.make<void>();

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false, ...xConfig },
            onOutbound: (request) => {
              const { pathname } = new URL(request.url);
              if (pathname !== "/2/tweets") {
                return jsonReply({});
              }

              return Effect.acquireUseRelease(
                Effect.gen(function* () {
                  inflight += 1;
                  peakInflight = Math.max(peakInflight, inflight);
                  if (inflight >= 12) {
                    yield* Deferred.succeed(reachedTwelve, undefined);
                  }
                }),
                () =>
                  Deferred.await(releaseAll).pipe(
                    Effect.as(jsonReply({ data: { id: "tw_conc", text: "ok" } })),
                  ),
                () =>
                  Effect.sync(() => {
                    inflight -= 1;
                  }),
              );
            },
          });

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const dueMs = (yield* Clock.currentTimeMillis) - 60_000;

            yield* Effect.forEach(
              Array.from({ length: 12 }, (_, index) => index),
              (index) =>
                Effect.gen(function* () {
                  const ws = WorkspaceId.make(`ws_conc_${String(index)}`);
                  const prefix = `conc${String(index)}`;
                  yield* seedConnectionWorkspace({ prefix, tier: "pro", workspaceId: ws });
                  const acc = yield* seedXAccount({
                    accountId: `soc_conc_${String(index)}`,
                    oauthClientId: "x_peal_client",
                    prefix,
                    workspaceId: ws,
                  });
                  yield* scheduleXPostAt({
                    postId: `post_conc_${String(index)}`,
                    prefix,
                    scheduledAtMs: dueMs,
                    socialAccountId: acc,
                    text: `conc_${String(index)}`,
                    workspaceId: ws,
                  });
                }),
              { concurrency: 4 },
            );
            yield* runtime.control.drain;

            const cycle = yield* Effect.forkChild(runPostDispatchOnce());
            yield* Deferred.await(reachedTwelve);

            // Proves all 12 workspaces run in parallel (well above the previous 4-slot cap).
            expect(peakInflight).toBe(12);

            // Interrupting mid-flight stops all in-flight fibers cleanly.
            yield* Fiber.interrupt(cycle);
            expect(inflight).toBe(0);

            // After lease expiry, jobs are not stuck and can be reclaimed cleanly.
            yield* TestClock.adjust(DEFAULT_JOB_LEASE_MS + 1_000);
            const reclaimed = yield* store.claimDueJobs("publishPost", 20);
            expect(reclaimed).toHaveLength(12);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );
});
