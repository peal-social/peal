import { describe, expect, it } from "@effect/vitest";
import type { PlanTier } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import type { ScheduledJobKind } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

const uniqueId = (prefix: string): string =>
  `${prefix}_${globalThis.crypto.randomUUID().replaceAll("-", "")}`;

const sqlLayer = Layer.suspend(() => makePostgresSqlLayer(Redacted.make(postgresUrl), 4));

const stores = [
  { layer: OperationalStoreMemory, name: "in memory", skip: false },
  {
    layer: OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
    name: "in PostgreSQL",
    skip: postgresUrl.length === 0,
  },
];

const ONE_MINUTE = 60_000;
const NO_LIMIT = 1000;

/** Enqueues jobs due long ago, so they come before anything another suite left in the database. */
const enqueueJobs = (input: {
  readonly count: number;
  readonly kind?: ScheduledJobKind;
  readonly runAtMs: number;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const ids: string[] = [];
    for (let index = 0; index < input.count; index += 1) {
      const id = uniqueId(`job_${String(index)}`);
      ids.push(id);
      yield* store.enqueueJob({
        fingerprint: null,
        id,
        kind: input.kind ?? "publishPost",
        maxAttempts: 3,
        payloadJson: "{}",
        runAtMs: input.runAtMs + index,
        targetRef: "target",
        workspaceId: input.workspaceId,
      });
    }

    return ids;
  });

const connectAccount = (workspaceId: string, serviceUrl: string | null) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* store.connectEncryptedToken(
      {
        accessTokenCiphertext: "access",
        accountKind: "social",
        accountRefId: uniqueId("soc"),
        expiresAtMs: null,
        externalAccountId: uniqueId("did"),
        handle: "@owner.example",
        loginCustomerId: null,
        platform: "bluesky",
        refreshTokenCiphertext: null,
        scopes: "atproto.app-password",
        serviceUrl,
        workspaceId,
        xAnalyticsOptIn: false,
      },
      null,
    );
  });

/** Claims jobs and keeps only the ones this test made. */
const claimOwn = (
  workspaceIds: readonly string[],
  ...args: Parameters<OperationalStore["Service"]["claimDueJobs"]>
) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const claimed = yield* store.claimDueJobs(...args);

    return claimed.filter((job) => workspaceIds.includes(job.workspaceId));
  });

/** Puts the workspaces on a plan of Peal Cloud, all founded by the same person. */
const foundWorkspaces = (tier: PlanTier, workspaceIds: readonly string[]) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const userId = uniqueId("usr");
    yield* Effect.forEach(
      workspaceIds,
      (workspaceId) =>
        Effect.andThen(
          store.upsertMembership({
            email: "owner@peal.example",
            mfaEnabled: false,
            name: "Owner",
            role: "owner",
            userId,
            workspaceId,
          }),
          store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: null,
            stripeSubscriptionId: null,
            tier,
            workspaceId,
          }),
        ),
      { concurrency: 1 },
    );
  });

const finishAll = (workspaceIds: readonly string[], ids: readonly string[]) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const jobs = workspaceIds.flatMap((workspaceId) => ids.map((id) => ({ id, workspaceId })));
    yield* Effect.forEach(
      jobs,
      ({ id, workspaceId }) => store.completeJob({ workspaceId, jobId: id }),
      {
        concurrency: 1,
      },
    );
  });

for (const { layer, name, skip } of stores) {
  describe.skipIf(skip)(`due jobs of several workspaces ${name}`, () => {
    it.live("take turns, however long one workspace has been waiting", () =>
      Effect.gen(function* () {
        const busy = uniqueId("ws_busy");
        const quiet = uniqueId("ws_quiet");
        const kind = "webhookDelivery";
        const busyIds = yield* enqueueJobs({ count: 5, kind, runAtMs: 1000, workspaceId: busy });
        const quietIds = yield* enqueueJobs({ count: 2, kind, runAtMs: 2000, workspaceId: quiet });

        const first = yield* claimOwn([busy, quiet], kind, { limit: 2 });
        expect(first.map(({ id }) => id)).toEqual([busyIds[0], quietIds[0]]);
        const second = yield* claimOwn([busy, quiet], kind, { limit: 3 });
        expect(second.map(({ id }) => id)).toEqual([busyIds[1], busyIds[2], quietIds[1]]);

        yield* finishAll([busy, quiet], [...busyIds, ...quietIds]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("go to whoever was served least recently, however old the others' jobs are", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const kind = "webhookDelivery";
        const busy = Array.from({ length: 4 }, (_, index) => uniqueId(`ws_busy${String(index)}`));
        const quiet = uniqueId("ws_quiet");
        const all = [...busy, quiet];
        const ids = yield* Effect.forEach(
          busy,
          (workspaceId) => enqueueJobs({ count: 4, kind, runAtMs: 1000, workspaceId }),
          { concurrency: 1 },
        );
        const quietIds = yield* enqueueJobs({ count: 2, kind, runAtMs: 9000, workspaceId: quiet });

        const served: string[] = [];
        for (let round = 0; round < 10; round += 1) {
          for (const job of yield* claimOwn(all, kind, { limit: 1 })) {
            served.push(job.workspaceId);
            yield* store.completeJob({
              workspaceId: job.workspaceId,
              jobId: job.id,
              expectedAttempts: job.attempts,
            });
          }
        }

        // Everyone gets one job before anyone gets a second one.
        expect(new Set(served.slice(0, 5))).toEqual(new Set(all));
        expect(new Set(served.slice(5))).toEqual(new Set(all));

        yield* finishAll(all, [...ids.flat(), ...quietIds]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("count a new job from when it was stored, not from a date in the past", () =>
      Effect.gen(function* () {
        const [waiting, backdated] = [uniqueId("ws_waiting"), uniqueId("ws_backdated")];
        const kind = "liveVerification";
        const nowMs = yield* Clock.currentTimeMillis;
        const [first = ""] = yield* enqueueJobs({
          count: 1,
          kind,
          runAtMs: nowMs - ONE_MINUTE,
          workspaceId: waiting,
        });
        yield* Effect.sleep("5 millis");
        const [second = ""] = yield* enqueueJobs({
          count: 1,
          kind,
          runAtMs: 0,
          workspaceId: backdated,
        });

        const claimed = yield* claimOwn([waiting, backdated], kind, { limit: 1 });
        expect(claimed.map(({ id }) => id)).toEqual([first]);

        yield* finishAll([waiting, backdated], [first, second]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("share one person's part between all their Free workspaces", () =>
      Effect.gen(function* () {
        const free = [uniqueId("ws_free1"), uniqueId("ws_free2"), uniqueId("ws_free3")];
        const paid = [uniqueId("ws_paid1"), uniqueId("ws_paid2")];
        yield* foundWorkspaces("free", free);
        yield* foundWorkspaces("pro", paid);
        const all = [...free, ...paid];
        const ids = yield* Effect.forEach(
          all,
          (workspaceId) => enqueueJobs({ count: 3, runAtMs: 1000, workspaceId }),
          { concurrency: 1 },
        );
        const claim = claimOwn(all, "publishPost", {
          leaseMs: ONE_MINUTE,
          limit: 50,
          share: { independentServers: NO_LIMIT, perWorkspace: 2 },
        }).pipe(Effect.map((jobs) => jobs.map((job) => job.workspaceId)));

        const first = yield* claim;
        expect(first.filter((workspaceId) => free.includes(workspaceId))).toHaveLength(2);
        expect(first.filter((workspaceId) => paid.includes(workspaceId))).toHaveLength(4);
        const whileTheyRun = yield* claim;
        expect(whileTheyRun).toEqual([]);

        yield* finishAll(all, ids.flat());
      }).pipe(Effect.provide(layer)),
    );

    it.live("name the same holder for one person's Free workspaces only", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const [freeA, freeB, paid, unbilled] = [
          uniqueId("ws_free_a"),
          uniqueId("ws_free_b"),
          uniqueId("ws_paid"),
          uniqueId("ws_unbilled"),
        ] as const;
        yield* foundWorkspaces("free", [freeA, freeB]);
        yield* foundWorkspaces("pro", [paid]);

        const holders = yield* Effect.forEach(
          [freeA, freeB, paid, unbilled],
          (workspaceId) => store.getShareHolder(workspaceId),
          { concurrency: 1 },
        );
        expect(holders[0]).toBe(holders[1] ?? "");
        expect(holders).not.toContain(freeA);
        expect(holders.slice(2)).toEqual([paid, unbilled]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("respect the most jobs one workspace may run at once", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = uniqueId("ws_many");
        const ids = yield* enqueueJobs({ count: 4, runAtMs: 1000, workspaceId });
        const claim = claimOwn([workspaceId], "publishPost", {
          leaseMs: ONE_MINUTE,
          limit: 4,
          share: { independentServers: NO_LIMIT, perWorkspace: 2 },
        }).pipe(Effect.map((jobs) => jobs.map(({ id }) => id)));

        const first = yield* claim;
        expect(first).toEqual(ids.slice(0, 2));
        const whileBothRun = yield* claim;
        expect(whileBothRun).toEqual([]);
        yield* store.completeJob({ workspaceId, jobId: ids[0] ?? "" });
        const afterOneEnded = yield* claim;
        expect(afterOneEnded).toEqual([ids[2] ?? ""]);

        yield* finishAll([workspaceId], ids);
      }).pipe(Effect.provide(layer)),
    );

    it.live("limit the workspaces whose accounts are on servers of their own together", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const independent = [uniqueId("ws_own1"), uniqueId("ws_own2"), uniqueId("ws_own3")];
        const onBluesky = [uniqueId("ws_bsky"), uniqueId("ws_hosted"), uniqueId("ws_none")];
        yield* Effect.forEach(
          independent,
          (workspaceId) =>
            connectAccount(workspaceId, `https://pds.${workspaceId.replace("_", "-")}.example`),
          { concurrency: 1 },
        );
        yield* connectAccount(onBluesky[0] ?? "", "https://bsky.social");
        yield* connectAccount(onBluesky[1] ?? "", "https://amanita.us-east.host.bsky.network");
        yield* connectAccount(onBluesky[2] ?? "", null);
        const all = [...independent, ...onBluesky];
        const ids = yield* Effect.forEach(
          all,
          (workspaceId, index) => enqueueJobs({ count: 1, runAtMs: 1000 + index, workspaceId }),
          { concurrency: 1 },
        );
        const claim = claimOwn(all, "publishPost", {
          leaseMs: ONE_MINUTE,
          limit: 6,
          share: { independentServers: 2, perWorkspace: 2 },
        }).pipe(Effect.map((jobs) => jobs.map((job) => job.workspaceId)));

        const first = yield* claim;
        expect(first).toEqual([...independent.slice(0, 2), ...onBluesky]);
        const whileTwoRun = yield* claim;
        expect(whileTwoRun).toEqual([]);
        yield* store.completeJob({ workspaceId: independent[0] ?? "", jobId: ids[0]?.[0] ?? "" });
        const afterOneEnded = yield* claim;
        expect(afterOneEnded).toEqual(independent.slice(2));

        yield* finishAll(all, ids.flat());
      }).pipe(Effect.provide(layer)),
    );

    it.live("stay with a worker that renews its lease, and only with that worker", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = uniqueId("ws_lease");
        const [id = ""] = yield* enqueueJobs({ count: 1, runAtMs: 1000, workspaceId });
        const claim = (leaseMs: number) =>
          claimOwn([workspaceId], "publishPost", { leaseMs, limit: 1 });

        const first = yield* claim(0);
        expect(first).toMatchObject([{ attempts: 1, id }]);
        yield* store.renewJobLease({ workspaceId, jobId: id, expectedAttempts: 1 });
        const renewed = yield* claim(0);
        expect(renewed).toEqual([]);

        yield* store.renewJobLease({ workspaceId, jobId: id, expectedAttempts: 1, leaseMs: 0 });
        const second = yield* claim(0);
        expect(second).toMatchObject([{ attempts: 2, id }]);
        yield* store.renewJobLease({ workspaceId, jobId: id, expectedAttempts: 1 });
        yield* store.renewJobLease({
          workspaceId: uniqueId("ws_other"),
          jobId: id,
          expectedAttempts: 2,
        });
        const third = yield* claim(ONE_MINUTE);
        expect(third).toMatchObject([{ attempts: 3, id }]);

        yield* finishAll([workspaceId], [id]);
      }).pipe(Effect.provide(layer)),
    );
  });
}

/** Endpoints that answer at once, except those of `slow.example`, which take 14 s. */
const fakeEndpoints = () => {
  const delivered: string[] = [];
  const layer = PublicHttpFake((request) => {
    const { hostname } = new URL(request.url);
    delivered.push(hostname);
    const reply = { body: "", status: 200 };

    return hostname.endsWith("slow.example")
      ? Effect.sleep("14 seconds").pipe(Effect.as(reply))
      : reply;
  });

  return { delivered, layer };
};

const enqueueDelivery = (input: {
  readonly host: string;
  readonly index?: number;
  readonly runAtMs: number;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const { host, index = 0, runAtMs, workspaceId } = input;
    yield* store.enqueueJob({
      fingerprint: null,
      id: `wh_${workspaceId}_${String(index)}`,
      kind: "webhookDelivery",
      maxAttempts: 3,
      payloadJson: JSON.stringify({
        endpointUrl: `https://${host}/hook`,
        eventType: "post.published",
        payloadJson: "{}",
        secret: "whsec_c3ludGhldGljLXNlY3JldA==",
        workspaceId,
      }),
      runAtMs,
      targetRef: "endpoint",
      workspaceId,
    });
  });

/** Lets virtual time pass, and gives the signatures, which use real promises, time to be made. */
const passSeconds = (seconds: number) =>
  Effect.gen(function* () {
    for (let second = 0; second < seconds; second += 1) {
      yield* TestClock.adjust("1 second");
      yield* Effect.promise(() => Bun.sleep(1));
    }
  });

describe("webhook deliveries", () => {
  it.live("reach one workspace while another has a long queue", () => {
    const { delivered, layer } = fakeEndpoints();

    return Effect.gen(function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      yield* Effect.forEach(
        Array.from({ length: 60 }).keys().toArray(),
        (index) =>
          enqueueDelivery({
            host: "busy.example",
            index,
            runAtMs: nowMs - ONE_MINUTE,
            workspaceId: "busy",
          }),
        { concurrency: 1 },
      );
      yield* enqueueDelivery({
        host: "quiet.example",
        runAtMs: nowMs - 1000,
        workspaceId: "quiet",
      });

      yield* runWebhookDeliveryOnce();

      // The quiet workspace has its turn right after the busy one's first jobs.
      expect(delivered.indexOf("quiet.example")).toBeGreaterThanOrEqual(0);
      expect(delivered.indexOf("quiet.example")).toBeLessThan(20);
      expect(delivered).toHaveLength(61);
    }).pipe(Effect.provide([OperationalStoreMemory, layer]));
  });

  it.effect("reach a customer while one person's Free workspaces hold slow endpoints", () => {
    const { delivered, layer } = fakeEndpoints();
    const free = Array.from({ length: 20 }, (_, index) => `ws_free_${String(index)}`);

    return Effect.gen(function* () {
      yield* TestClock.setTime(1_800_000_000_000);
      const nowMs = yield* Clock.currentTimeMillis;
      yield* foundWorkspaces("free", free);
      yield* Effect.forEach(
        free.flatMap((workspaceId) => [0, 1, 2].map((index) => ({ index, workspaceId }))),
        ({ index, workspaceId }) =>
          enqueueDelivery({
            host: `${workspaceId.replaceAll("_", "-")}.slow.example`,
            index,
            runAtMs: nowMs - ONE_MINUTE,
            workspaceId,
          }),
        { concurrency: 1 },
      );
      const cycle = yield* Effect.forkChild(runWebhookDeliveryOnce());
      yield* passSeconds(5);
      yield* enqueueDelivery({ host: "quiet.example", runAtMs: nowMs, workspaceId: "quiet" });

      // Free slots look for new jobs every 15 seconds, whatever the slow endpoints do.
      yield* passSeconds(16);

      expect(delivered).toContain("quiet.example");
      yield* Fiber.interrupt(cycle);
    }).pipe(Effect.provide([OperationalStoreMemory, layer]));
  });
});
