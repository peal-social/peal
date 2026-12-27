import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import type { ScheduledJobKind } from "../src/db/OperationalStoreTypes.ts";
import {
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  JOB_ROUND_DELAY_MS,
} from "../src/db/OperationalStoreTypes.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

const stores = [
  { layer: OperationalStoreMemory, name: "memory", skip: false },
  {
    layer: OperationalStorePostgres.pipe(
      Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 4)),
      Layer.orDie,
    ),
    name: "PostgreSQL",
    skip: postgresUrl === "",
  },
];

for (const { layer, name, skip } of stores) {
  describe.skipIf(skip)(`Erasure jobs and billing rows (${name})`, () => {
    /** Enqueues a job that is on its only attempt, with a lease that has already run out. */
    const claimOnlyAttempt = (kind: ScheduledJobKind) =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;
        const id = `${kind}_${crypto.randomUUID()}`;
        const workspaceId = `ws_${id}`;
        yield* store.enqueueJob({
          fingerprint: null,
          id,
          kind,
          maxAttempts: 1,
          payloadJson: "{}",
          runAtMs: nowMs - 60_000,
          targetRef: id,
          workspaceId,
        });
        const claimed = yield* store.claimDueJobs(kind, { limit: 1_000, leaseMs: 0 });
        expect(claimed.find((job) => job.id === id)?.attempts).toBe(1);

        return { id, nowMs, workspaceId };
      });

    for (const kind of ["erasure", "mediaDeletion", "userCleanup"] as const) {
      it.live(
        `gives a job that deletes data a new round when its last lease runs out: ${kind}`,
        () =>
          Effect.gen(function* () {
            const store = yield* OperationalStore;
            const { id, nowMs, workspaceId } = yield* claimOnlyAttempt(kind);

            const claimed = yield* store.claimDueJobs(kind, { limit: 1_000, leaseMs: 0 });

            expect(claimed.find((job) => job.id === id)).toBeUndefined();
            const job = yield* store.getJob(id);
            expect(job).toMatchObject({
              attempts: 0,
              lastError: FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
              status: "pending",
            });
            expect(job?.runAtMs).toBeGreaterThan(nowMs + JOB_ROUND_DELAY_MS / 2);
            yield* store.cancelJob(workspaceId, id);
          }).pipe(Effect.provide(layer)),
      );
    }

    it.live("still fails other jobs when their last lease runs out", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const { id } = yield* claimOnlyAttempt("webhookDelivery");

        yield* store.claimDueJobs("webhookDelivery", { limit: 1_000, leaseMs: 0 });

        const job = yield* store.getJob(id);
        expect(job?.status).toBe("failed");
        expect(job?.attempts).toBe(1);
      }).pipe(Effect.provide(layer)),
    );

    it.live("restarts a job only for the worker that holds it", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const { id, nowMs, workspaceId } = yield* claimOnlyAttempt("erasure");

        yield* store.restartJob({
          workspaceId,
          jobId: id,
          reason: "stale",
          runAtMs: nowMs + 60_000,
          expectedAttempts: 7,
        });
        yield* store.restartJob({
          workspaceId: `${workspaceId}x`,
          jobId: id,
          reason: "another workspace",
          runAtMs: nowMs + 60_000,
          expectedAttempts: 1,
        });
        const untouched = yield* store.getJob(id);
        expect(untouched?.status).toBe("running");
        yield* store.restartJob({
          workspaceId,
          jobId: id,
          reason: "Stripe is down",
          runAtMs: nowMs + 60_000,
          expectedAttempts: 1,
        });

        const job = yield* store.getJob(id);
        expect(job).toMatchObject({
          attempts: 0,
          lastError: "Stripe is down",
          runAtMs: nowMs + 60_000,
          status: "pending",
        });
        yield* store.cancelJob(workspaceId, id);
      }).pipe(Effect.provide(layer)),
    );

    it.live("remembers the Stripe events that were processed", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const eventId = `evt_${crypto.randomUUID()}`;

        const before = yield* store.hasStripeEvent(eventId);
        expect(before).toBe(false);
        yield* store.recordStripeEvent(eventId);
        yield* store.recordStripeEvent(eventId);

        const after = yield* store.hasStripeEvent(eventId);
        expect(after).toBe(true);
        const other = yield* store.hasStripeEvent(`${eventId}_other`);
        expect(other).toBe(false);
      }).pipe(Effect.provide(layer)),
    );

    it.live("updates a billing row but never creates one", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = `ws_${crypto.randomUUID()}`;
        const billing = {
          billingEnabled: true,
          byoXAppConfigured: false,
          lastStripeEventCreated: 5_000,
          stripeCustomerId: "cus_update",
          stripeSubscriptionId: null,
          tier: "free" as const,
          workspaceId,
        };

        const created = yield* store.updateWorkspaceBilling(billing);
        expect(created).toBe(false);
        const missing = yield* store.getWorkspaceBilling(workspaceId);
        expect(missing).toBeNull();

        yield* store.upsertWorkspaceBilling({ ...billing, tier: "pro" });
        const updated = yield* store.updateWorkspaceBilling(billing);
        expect(updated).toBe(true);
        const updatedByOlderEvent = yield* store.updateWorkspaceBilling({
          ...billing,
          lastStripeEventCreated: 4_000,
          tier: "scale",
        });
        expect(updatedByOlderEvent).toBe(false);
        const { lastStripeEventCreated: _created, ...withoutEvent } = billing;
        const updatedWithoutEvent = yield* store.updateWorkspaceBilling({
          ...withoutEvent,
          stripeCustomerId: "cus_other",
        });
        expect(updatedWithoutEvent).toBe(true);

        const stored = yield* store.getWorkspaceBilling(workspaceId);
        expect(stored).toMatchObject({
          lastStripeEventCreated: 5_000,
          stripeCustomerId: "cus_other",
          tier: "free",
        });
        yield* store.deleteWorkspaceData(workspaceId);
      }).pipe(Effect.provide(layer)),
    );
  });
}
