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
import type { ScheduledJobKind } from "../src/db/OperationalStore.ts";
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

/** Yields the Effect scheduler several times without any wall-clock sleep. */
const yieldTurns = (turns = 8) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < turns; turn += 1) {
      yield* Effect.yieldNow;
    }
  });

/**
 * Wraps `OperationalStore` inside `baseLayer` so `onWait` fires the first time `jobWake.wait` is
 * called for `targetKind`. Lets tests deterministically synchronize on a worker entering its idle
 * wait without wall-clock sleeps.
 */
const withFirstWakeWaitGate = <R, E>(
  baseLayer: Layer.Layer<OperationalStore | R, E>,
  targetKind: ScheduledJobKind,
  firstWaitEntered: Deferred.Deferred<void>,
) =>
  Layer.merge(
    baseLayer,
    Layer.effect(
      OperationalStore,
      Effect.map(OperationalStore, (inner) => {
        const innerWake = inner.jobWake;

        return {
          ...inner,
          ...(innerWake === undefined
            ? {}
            : {
                jobWake: {
                  ...innerWake,
                  wait: (kind, maxWait, sinceSeq) => {
                    if (kind === targetKind) {
                      return Deferred.succeed(firstWaitEntered, undefined).pipe(
                        Effect.andThen(innerWake.wait(kind, maxWait, sinceSeq)),
                      );
                    }

                    return innerWake.wait(kind, maxWait, sinceSeq);
                  },
                },
              }),
        };
      }),
    ).pipe(Layer.provide(baseLayer)),
  );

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
      yield* yieldTurns(4);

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
      yield* yieldTurns(4);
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

  it.effect(
    "promotes an already-due nextRunAtMs when a later future job is notified while the worker is busy",
    () =>
      Effect.gen(function* () {
        const wake = makeJobWake<"publishPost">();
        const startMs = yield* Clock.currentTimeMillis;

        // Job A scheduled for +2s while worker is busy (wait() has not cleared nextRunAtMs yet).
        yield* wake.notify("publishPost", startMs + 2_000);
        const markBeforeJobB = wake.snapshot("publishPost");

        // Clock advances past Job A (+3s) and Job B is scheduled for +5s.
        yield* TestClock.adjust("3 seconds");
        yield* wake.notify("publishPost", startMs + 5_000);

        // First wait wakes immediately because Job A was already due.
        const firstWaiter = yield* Effect.forkChild(
          wake.wait("publishPost", "10 minutes", markBeforeJobB),
        );
        yield* yieldTurns(4);
        expect(firstWaiter.pollUnsafe()).toBeDefined();
        yield* Fiber.join(firstWaiter);

        // Second wait MUST still wake at +5s for Job B (not sleep 10 minutes).
        const markAfterJobA = wake.snapshot("publishPost");
        const secondWaiter = yield* Effect.forkChild(
          wake.wait("publishPost", "10 minutes", markAfterJobA),
        );
        yield* TestClock.adjust("1 second");
        expect(secondWaiter.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(secondWaiter);
      }),
  );
});

describe("immediate worker wake on enqueue", () => {
  it.effect("wakes post-dispatch for an immediate post without waiting for the poll interval", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const publishedTexts: string[] = [];
        const published = yield* Deferred.make<void>();
        const firstWaitEntered = yield* Deferred.make<void>();
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config: { billingEnabled: false, ...xConfig },
          onOutbound: (request) => {
            const { pathname } = new URL(request.url);
            if (pathname === "/2/tweets") {
              publishedTexts.push(decodeRequestBody(request));

              return Deferred.succeed(published, undefined).pipe(
                Effect.as(
                  jsonReply({ data: { id: `tw_${String(publishedTexts.length)}`, text: "ok" } }),
                ),
              );
            }

            return jsonReply({});
          },
        });
        const observedLayer = withFirstWakeWaitGate(sharedLayer, "publishPost", firstWaitEntered);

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
            }).pipe(Layer.provide(observedLayer)),
          );
          yield* Deferred.await(firstWaitEntered);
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

          // Dispatches immediately without advancing virtual time toward the 10-minute poll interval.
          yield* Deferred.await(published);
          const completedAtMs = yield* Clock.currentTimeMillis;
          expect(completedAtMs).toBe(nowMs);
          expect(publishedTexts).toHaveLength(1);
          expect(publishedTexts[0]).toContain("Immediate publish wake");
        }).pipe(Effect.provide(observedLayer));
      }),
    ),
  );

  it.effect(
    "wakes post-dispatch right at a near-future scheduled time before the poll interval",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const publishedTexts: string[] = [];
          const published = yield* Deferred.make<void>();
          const firstWaitEntered = yield* Deferred.make<void>();
          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false, ...xConfig },
            onOutbound: (request) => {
              const { pathname } = new URL(request.url);
              if (pathname === "/2/tweets") {
                publishedTexts.push(decodeRequestBody(request));

                return Deferred.succeed(published, undefined).pipe(
                  Effect.as(
                    jsonReply({
                      data: { id: `tw_${String(publishedTexts.length)}`, text: "ok" },
                    }),
                  ),
                );
              }

              return jsonReply({});
            },
          });
          const observedLayer = withFirstWakeWaitGate(sharedLayer, "publishPost", firstWaitEntered);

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
              }).pipe(Layer.provide(observedLayer)),
            );
            yield* Deferred.await(firstWaitEntered);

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
            yield* TestClock.adjust("1 second");
            yield* yieldTurns();
            expect(publishedTexts).toHaveLength(0);

            // Due at +3s, well before the 10-minute poll interval.
            yield* TestClock.adjust("2 seconds");
            yield* Deferred.await(published);
            const completedAtMs = yield* Clock.currentTimeMillis;
            expect(completedAtMs - nowMs).toBe(3_000);
            expect(publishedTexts).toHaveLength(1);
            expect(publishedTexts[0]).toContain("Future scheduled wake");
          }).pipe(Effect.provide(observedLayer));
        }),
      ),
  );

  it.effect(
    "wakes webhook-delivery immediately on enqueue without waiting for the poll interval",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const deliveredUrls: string[] = [];
          const delivered = yield* Deferred.make<void>();
          const firstWaitEntered = yield* Deferred.make<void>();
          const { sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false, ...xConfig },
            onOutbound: (request) => {
              if (new URL(request.url).hostname === "hooks.wake-test.example") {
                deliveredUrls.push(request.url);

                return Deferred.succeed(delivered, undefined).pipe(
                  Effect.as(jsonReply({ ok: true })),
                );
              }

              return jsonReply({});
            },
          });
          const observedLayer = withFirstWakeWaitGate(
            sharedLayer,
            "webhookDelivery",
            firstWaitEntered,
          );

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
              }).pipe(Layer.provide(observedLayer)),
            );
            yield* Deferred.await(firstWaitEntered);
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

            yield* Deferred.await(delivered);
            const deliveredAtMs = yield* Clock.currentTimeMillis;
            expect(deliveredAtMs).toBe(nowMs);
            expect(deliveredUrls).toEqual(["https://hooks.wake-test.example/events"]);
          }).pipe(Effect.provide(observedLayer));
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
          claim: (limit) => Effect.orDie(store.claimDueJobs("publishPost", { limit })),
          kind: "publishPost",
          run: (job) =>
            job.id === "job_slow"
              ? Deferred.succeed(slowStarted, undefined).pipe(
                  Effect.andThen(Deferred.await(releaseSlow)),
                  Effect.andThen(
                    Effect.orDie(
                      store.completeJob({
                        workspaceId: job.workspaceId,
                        jobId: job.id,
                        expectedAttempts: job.attempts,
                      }),
                    ),
                  ),
                )
              : store
                  .completeJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    expectedAttempts: job.attempts,
                  })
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

          return Effect.orDie(spiedStore.claimDueJobs("publishPost", { limit }));
        },
        kind: "publishPost",
        run: (job) =>
          job.id === "job_full_1"
            ? Deferred.succeed(slotHeld, undefined).pipe(
                Effect.andThen(Deferred.await(releaseSlot)),
                Effect.andThen(
                  Effect.orDie(
                    spiedStore.completeJob({
                      workspaceId: job.workspaceId,
                      jobId: job.id,
                      expectedAttempts: job.attempts,
                    }),
                  ),
                ),
              )
            : Effect.orDie(
                spiedStore.completeJob({
                  workspaceId: job.workspaceId,
                  jobId: job.id,
                  expectedAttempts: job.attempts,
                }),
              ),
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
      yield* TestClock.adjust("1 second");
      yield* yieldTurns();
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
            const claimed = yield* store.claimDueJobs("publishPost", { limit });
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
                  Effect.orDie(
                    store.completeJob({
                      workspaceId: job.workspaceId,
                      jobId: job.id,
                      expectedAttempts: job.attempts,
                    }),
                  ),
                ),
              )
            : store
                .completeJob({
                  workspaceId: job.workspaceId,
                  jobId: job.id,
                  expectedAttempts: job.attempts,
                })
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

  it.effect(
    "re-claims immediately without exiting early when a running job finishes during an empty claim",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;
        const firstStarted = yield* Deferred.make<void>();
        const releaseFirst = yield* Deferred.make<void>();
        const firstCompleted = yield* Deferred.make<void>();
        let claimRound = 0;

        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_cap_1",
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: nowMs,
          targetRef: "cap_1",
          workspaceId: "ws_cap",
        });
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_cap_2",
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: nowMs,
          targetRef: "cap_2",
          workspaceId: "ws_cap",
        });

        const slotsFiber = yield* runInSlots({
          claim: (limit) =>
            Effect.gen(function* () {
              claimRound += 1;
              if (claimRound === 1) {
                // Workspace hits its per-workspace share (1) while another slot stays free.
                return yield* store.claimDueJobs("publishPost", { limit: 1 });
              }
              if (claimRound === 2) {
                // During this empty claim (workspace still capped), job_cap_1 finishes.
                // runInSlots must loop back to claim job_cap_2 instead of returning early!
                yield* Deferred.succeed(releaseFirst, undefined);
                yield* Deferred.await(firstCompleted);
                yield* yieldTurns(4);

                return [];
              }

              return yield* store.claimDueJobs("publishPost", { limit });
            }).pipe(Effect.orDie),
          kind: "publishPost",
          run: (job) =>
            job.id === "job_cap_1"
              ? Deferred.succeed(firstStarted, undefined).pipe(
                  Effect.andThen(Deferred.await(releaseFirst)),
                  Effect.andThen(
                    Effect.orDie(
                      store.completeJob({
                        workspaceId: job.workspaceId,
                        jobId: job.id,
                        expectedAttempts: job.attempts,
                      }),
                    ),
                  ),
                  Effect.andThen(Deferred.succeed(firstCompleted, undefined)),
                  Effect.asVoid,
                )
              : Effect.orDie(
                  store.completeJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    expectedAttempts: job.attempts,
                  }),
                ),
          slots: 2,
          worker: "post-dispatch",
        }).pipe(Effect.forkChild);

        yield* Deferred.await(firstStarted);
        // Trigger a wake so round 2's claim runs while job_cap_1 is still active.
        yield* store.jobWake?.notify("publishPost", nowMs) ?? Effect.void;
        yield* Fiber.join(slotsFiber);

        expect((yield* store.getJob("job_cap_1"))?.status).toBe("completed");
        expect((yield* store.getJob("job_cap_2"))?.status).toBe("completed");
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect(
    "refills a slot freed during claim immediately without sleeping REFILL_INTERVAL while another job stays running",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;
        const firstTwoStarted = yield* Deferred.make<void>();
        const releaseFirst = yield* Deferred.make<void>();
        const firstFinished = yield* Deferred.make<void>();
        const releaseSecond = yield* Deferred.make<void>();
        const thirdCompleted = yield* Deferred.make<void>();
        let startedCount = 0;
        let claimRound = 0;

        for (const index of [1, 2, 3] as const) {
          yield* store.enqueueJob({
            fingerprint: null,
            id: `job_refill_${String(index)}`,
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: nowMs,
            targetRef: `refill_${String(index)}`,
            workspaceId: "ws_refill",
          });
        }

        const slotsFiber = yield* runInSlots({
          claim: (limit) =>
            Effect.gen(function* () {
              claimRound += 1;
              if (claimRound === 1) {
                return yield* store.claimDueJobs("publishPost", { limit: 2 });
              }
              if (claimRound === 2) {
                // job_refill_1 completes during claim while job_refill_2 stays running.
                yield* Deferred.succeed(releaseFirst, undefined);
                yield* Deferred.await(firstFinished);
                yield* yieldTurns(4);

                return [];
              }

              return yield* store.claimDueJobs("publishPost", { limit });
            }).pipe(Effect.orDie),
          kind: "publishPost",
          run: (job) => {
            if (job.id === "job_refill_1") {
              return Effect.gen(function* () {
                startedCount += 1;
                if (startedCount === 2) {
                  yield* Deferred.succeed(firstTwoStarted, undefined);
                }
                yield* Deferred.await(releaseFirst);
                yield* Effect.orDie(
                  store.completeJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    expectedAttempts: job.attempts,
                  }),
                );
                yield* Deferred.succeed(firstFinished, undefined);
              });
            }
            if (job.id === "job_refill_2") {
              return Effect.gen(function* () {
                startedCount += 1;
                if (startedCount === 2) {
                  yield* Deferred.succeed(firstTwoStarted, undefined);
                }
                yield* Deferred.await(releaseSecond);
                yield* Effect.orDie(
                  store.completeJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    expectedAttempts: job.attempts,
                  }),
                );
              });
            }

            return store
              .completeJob({
                workspaceId: job.workspaceId,
                jobId: job.id,
                expectedAttempts: job.attempts,
              })
              .pipe(
                Effect.orDie,
                Effect.andThen(Deferred.succeed(thirdCompleted, undefined)),
                Effect.asVoid,
              );
          },
          slots: 3,
          worker: "post-dispatch",
        }).pipe(Effect.forkChild);

        yield* Deferred.await(firstTwoStarted);
        yield* store.jobWake?.notify("publishPost", nowMs) ?? Effect.void;

        // job_refill_3 must run immediately without advancing TestClock by 15s while job_refill_2 is still blocked.
        yield* Deferred.await(thirdCompleted);
        const completedAtMs = yield* Clock.currentTimeMillis;
        expect(completedAtMs).toBe(nowMs);
        expect((yield* store.getJob("job_refill_3"))?.status).toBe("completed");
        expect((yield* store.getJob("job_refill_2"))?.status).toBe("running");

        yield* Deferred.succeed(releaseSecond, undefined);
        yield* Fiber.join(slotsFiber);
        expect((yield* store.getJob("job_refill_2"))?.status).toBe("completed");
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );

  it.effect("falls back to periodic polling when OperationalStore omits jobWake", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const deliveredUrls: string[] = [];
        const delivered = yield* Deferred.make<void>();
        const firstClaimFinished = yield* Deferred.make<void>();
        const { sharedLayer } = yield* makeConnectionHarness({
          config: { billingEnabled: false, ...xConfig },
          onOutbound: (request) => {
            if (new URL(request.url).hostname === "hooks.nowake.example") {
              deliveredUrls.push(request.url);

              return Deferred.succeed(delivered, undefined).pipe(
                Effect.as(jsonReply({ ok: true })),
              );
            }

            return jsonReply({});
          },
        });

        const withoutWakeLayer = Layer.merge(
          sharedLayer,
          Layer.effect(
            OperationalStore,
            Effect.map(OperationalStore, ({ jobWake: _omitted, ...rest }) => ({
              ...rest,
              claimDueJobs: (kind, { limit, leaseMs, share } = {}) =>
                rest
                  .claimDueJobs(kind, { limit, leaseMs, share })
                  .pipe(
                    Effect.tap(() =>
                      kind === "webhookDelivery"
                        ? Deferred.succeed(firstClaimFinished, undefined)
                        : Effect.void,
                    ),
                  ),
            })),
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
          yield* Deferred.await(firstClaimFinished);
          yield* yieldTurns(32);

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
          yield* TestClock.adjust("2 seconds");
          yield* yieldTurns();
          expect(deliveredUrls).toHaveLength(0);

          yield* TestClock.adjust("3 seconds");
          yield* Deferred.await(delivered);
          expect(deliveredUrls).toEqual(["https://hooks.nowake.example/events"]);
        }).pipe(Effect.provide(withoutWakeLayer));
      }),
    ),
  );
});

describe("concurrent dispatch throughput, multi-tenant fairness, and clean shutdown", () => {
  it.effect(
    "does not starve workspace B behind 50 posts from workspace A while bounding workspace A",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const openingWaveLabels: string[] = [];
          let activeA = 0;
          let activeB = 0;
          let maxActiveA = 0;
          let totalSent = 0;
          const openingWaveFull = yield* Deferred.make<void>();
          const releaseOpeningWave = yield* Deferred.make<void>();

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
                Effect.gen(function* () {
                  totalSent += 1;
                  const isOpeningWave = openingWaveLabels.length < 10;
                  if (isOpeningWave) {
                    openingWaveLabels.push(label);
                  }
                  if (isA) {
                    activeA += 1;
                    maxActiveA = Math.max(maxActiveA, activeA);
                  } else {
                    activeB += 1;
                  }
                  if (openingWaveLabels.length === 10) {
                    yield* Deferred.succeed(openingWaveFull, undefined);
                  }

                  return { id: totalSent, isOpeningWave };
                }),
                ({ id, isOpeningWave }) =>
                  (isOpeningWave ? Deferred.await(releaseOpeningWave) : Effect.void).pipe(
                    Effect.as(jsonReply({ data: { id: `tw_${String(id)}`, text: label } })),
                  ),
                () =>
                  Effect.sync(() => {
                    if (isA) {
                      activeA -= 1;
                    } else {
                      activeB -= 1;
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

            const dispatchFiber = yield* Effect.forkChild(runPostDispatchOnce());
            yield* Deferred.await(openingWaveFull);

            // Opening wave must hold exactly 8 from workspace A and both posts from workspace B.
            expect(activeA).toBe(8);
            expect(activeB).toBe(2);
            expect(openingWaveLabels.filter((label) => label === "B")).toHaveLength(2);

            yield* Deferred.succeed(releaseOpeningWave, undefined);
            const summary = yield* Fiber.join(dispatchFiber);
            expect(summary.completedJobs).toBe(52);
            expect(summary.publishedTargets).toBe(52);
            expect(totalSent).toBe(52);

            // Workspace A gets higher throughput (> 2) while strictly bounded by its per-workspace share (8).
            expect(maxActiveA).toBe(8);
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
                  const workspace = WorkspaceId.make(`ws_conc_${String(index)}`);
                  const prefix = `conc${String(index)}`;
                  yield* seedConnectionWorkspace({ prefix, tier: "pro", workspaceId: workspace });
                  const acc = yield* seedXAccount({
                    accountId: `soc_conc_${String(index)}`,
                    oauthClientId: "x_peal_client",
                    prefix,
                    workspaceId: workspace,
                  });
                  yield* scheduleXPostAt({
                    postId: `post_conc_${String(index)}`,
                    prefix,
                    scheduledAtMs: dueMs,
                    socialAccountId: acc,
                    text: `conc_${String(index)}`,
                    workspaceId: workspace,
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
            const reclaimed = yield* store.claimDueJobs("publishPost", { limit: 20 });
            expect(reclaimed).toHaveLength(12);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    30_000,
  );

  it.effect(
    "bounds concurrent OAuth token renewals during a lapsed-login publish burst",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let inflightRefreshes = 0;
          let peakRefreshes = 0;
          let refreshSeq = 0;
          const reachedFourRefreshes = yield* Deferred.make<void>();
          const releaseFirstWave = yield* Deferred.make<void>();

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false, ...xConfig },
            onOutbound: (request) => {
              const { pathname } = new URL(request.url);
              if (pathname === "/2/oauth2/token") {
                return Effect.acquireUseRelease(
                  Effect.gen(function* () {
                    inflightRefreshes += 1;
                    peakRefreshes = Math.max(peakRefreshes, inflightRefreshes);
                    refreshSeq += 1;
                    const wave = refreshSeq;
                    if (inflightRefreshes === 4) {
                      yield* Deferred.succeed(reachedFourRefreshes, undefined);
                    }

                    return wave;
                  }),
                  (wave) =>
                    (wave <= 4 ? Deferred.await(releaseFirstWave) : Effect.void).pipe(
                      Effect.as(
                        jsonReply({
                          access_token: `tok_fresh_${String(wave)}`,
                          expires_in: 7200,
                          refresh_token: `ref_fresh_${String(wave)}`,
                          scope: "tweet.read tweet.write users.read offline.access",
                          token_type: "bearer",
                        }),
                      ),
                    ),
                  () =>
                    Effect.sync(() => {
                      inflightRefreshes -= 1;
                    }),
                );
              }
              if (pathname === "/2/tweets") {
                return jsonReply({ data: { id: "tw_renewed", text: "ok" } });
              }

              return jsonReply({});
            },
          });

          yield* Effect.gen(function* () {
            const dueMs = (yield* Clock.currentTimeMillis) - 60_000;

            yield* Effect.forEach(
              Array.from({ length: 12 }, (_, index) => index),
              (index) =>
                Effect.gen(function* () {
                  const workspace = WorkspaceId.make(`ws_lapsed_${String(index)}`);
                  const prefix = `lapsed${String(index)}`;
                  yield* seedConnectionWorkspace({ prefix, tier: "pro", workspaceId: workspace });
                  const acc = yield* seedXAccount({
                    accountId: `soc_lapsed_${String(index)}`,
                    expiresInMs: -60_000,
                    oauthClientId: "x_peal_client",
                    prefix,
                    workspaceId: workspace,
                  });
                  yield* scheduleXPostAt({
                    postId: `post_lapsed_${String(index)}`,
                    prefix,
                    scheduledAtMs: dueMs,
                    socialAccountId: acc,
                    text: `lapsed_${String(index)}`,
                    workspaceId: workspace,
                  });
                }),
              { concurrency: 4 },
            );
            yield* runtime.control.drain;

            const cycle = yield* Effect.forkChild(runPostDispatchOnce());
            yield* Deferred.await(reachedFourRefreshes);
            yield* yieldTurns();

            // All 12 workspaces are publishing concurrently, yet at most 4 renewals run at once.
            expect(peakRefreshes).toBe(4);

            yield* Deferred.succeed(releaseFirstWave, undefined);
            const summary = yield* Fiber.join(cycle);
            expect(summary.completedJobs).toBe(12);
            expect(summary.publishedTargets).toBe(12);
            expect(summary.failedTargets).toBe(0);
            expect(summary.retriedJobs).toBe(0);
            expect(peakRefreshes).toBe(4);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    30_000,
  );
});
