import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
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

const finishAll = (workspaceIds: readonly string[], ids: readonly string[]) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const jobs = workspaceIds.flatMap((workspaceId) => ids.map((id) => ({ id, workspaceId })));
    yield* Effect.forEach(jobs, ({ id, workspaceId }) => store.completeJob(workspaceId, id), {
      concurrency: 1,
    });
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

        const first = yield* claimOwn([busy, quiet], kind, 2);
        expect(first.map(({ id }) => id)).toEqual([busyIds[0], quietIds[0]]);
        const second = yield* claimOwn([busy, quiet], kind, 3);
        expect(second.map(({ id }) => id)).toEqual([busyIds[1], busyIds[2], quietIds[1]]);

        yield* finishAll([busy, quiet], [...busyIds, ...quietIds]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("respect the most jobs one workspace may run at once", () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = uniqueId("ws_many");
        const ids = yield* enqueueJobs({ count: 4, runAtMs: 1000, workspaceId });
        const claim = claimOwn([workspaceId], "publishPost", 4, ONE_MINUTE, {
          independentServers: NO_LIMIT,
          perWorkspace: 2,
        }).pipe(Effect.map((jobs) => jobs.map(({ id }) => id)));

        const first = yield* claim;
        expect(first).toEqual(ids.slice(0, 2));
        const whileBothRun = yield* claim;
        expect(whileBothRun).toEqual([]);
        yield* store.completeJob(workspaceId, ids[0] ?? "");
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
        const claim = claimOwn(all, "publishPost", 6, ONE_MINUTE, {
          independentServers: 2,
          perWorkspace: 2,
        }).pipe(Effect.map((jobs) => jobs.map((job) => job.workspaceId)));

        const first = yield* claim;
        expect(first).toEqual([...independent.slice(0, 2), ...onBluesky]);
        const whileTwoRun = yield* claim;
        expect(whileTwoRun).toEqual([]);
        yield* store.completeJob(independent[0] ?? "", ids[0]?.[0] ?? "");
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
        const claim = (leaseMs: number) => claimOwn([workspaceId], "publishPost", 1, leaseMs);

        const first = yield* claim(0);
        expect(first).toMatchObject([{ attempts: 1, id }]);
        yield* store.renewJobLease(workspaceId, id, 1);
        const renewed = yield* claim(0);
        expect(renewed).toEqual([]);

        yield* store.renewJobLease(workspaceId, id, 1, 0);
        const second = yield* claim(0);
        expect(second).toMatchObject([{ attempts: 2, id }]);
        yield* store.renewJobLease(workspaceId, id, 1);
        yield* store.renewJobLease(uniqueId("ws_other"), id, 2);
        const third = yield* claim(ONE_MINUTE);
        expect(third).toMatchObject([{ attempts: 3, id }]);

        yield* finishAll([workspaceId], [id]);
      }).pipe(Effect.provide(layer)),
    );
  });
}

describe("webhook deliveries", () => {
  it.live("reach one workspace while another has a long queue", () => {
    const delivered: string[] = [];
    const http = PublicHttpFake((request) => {
      delivered.push(new URL(request.url).hostname);

      return { body: "", status: 200 };
    });

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      const nowMs = yield* Clock.currentTimeMillis;
      const enqueue = (workspaceId: string, index: number, runAtMs: number) =>
        store.enqueueJob({
          fingerprint: null,
          id: `wh_${workspaceId}_${String(index)}`,
          kind: "webhookDelivery",
          maxAttempts: 3,
          payloadJson: JSON.stringify({
            endpointUrl: `https://${workspaceId}.example/hook`,
            eventType: "post.published",
            payloadJson: "{}",
            secret: "whsec_c3ludGhldGljLXNlY3JldA==",
            workspaceId,
          }),
          runAtMs,
          targetRef: "endpoint",
          workspaceId,
        });
      yield* Effect.forEach(
        Array.from({ length: 60 }).keys().toArray(),
        (index) => enqueue("busy", index, nowMs - ONE_MINUTE),
        { concurrency: 1 },
      );
      yield* enqueue("quiet", 0, nowMs - 1000);

      yield* runWebhookDeliveryOnce();

      expect(delivered).toContain("quiet.example");
    }).pipe(Effect.provide([OperationalStoreMemory, http]));
  });
});
