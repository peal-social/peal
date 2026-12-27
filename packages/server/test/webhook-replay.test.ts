import { expect, test } from "bun:test";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { enqueueJobOnce, webhookJobId } from "../src/workers/JobIds.ts";
import {
  runWebhookDeliveryOnce,
  WEBHOOK_MAX_ATTEMPTS,
} from "../src/workers/WebhookDeliveryWorker.ts";

const ENDPOINT_ID = "wh_1766500000000_3";
const ENDPOINT_URL = "https://hooks.example.com/peal";
const EVENT_TYPE = "social_account.reconnect_required";

const makeHarness = (workspaceId: WorkspaceId) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const opStore = yield* OperationalStore;
    const platformStore = yield* PlatformStore;

    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_replay"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "workspace:write"],
      secret: "peal_sk_replay",
      userId: UserId.make("usr_replay"),
      workspaceId,
    });
    yield* opStore.saveWebhookEndpoint({
      createdAtIso: "2026-12-23T00:00:00.000Z",
      events: [EVENT_TYPE],
      id: ENDPOINT_ID,
      revoked: false,
      secretCiphertext: `whsec_${btoa("test_secret_key_32_bytes_here")}`,
      url: ENDPOINT_URL,
      workspaceId,
    });

    const infra = Layer.mergeAll(
      Layer.succeed(AuthService, auth),
      Layer.succeed(PlatformStore, platformStore),
      Layer.succeed(OperationalStore, opStore),
      MailerMemory,
      PostHogServiceMemory,
      ServerConfigTest({}),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      makePaymentProviderMemory().layer,
      makePublishDispatcherMemory().layer,
      makeAdExecutorMemory().layer,
    ).pipe(Layer.provide(infra));
    const runtime = makePealRuntimeInMemory().layer.pipe(Layer.provide(externals));
    const { dispose, handler } = HttpRouter.toWebHandler(
      PealServerRoutes.pipe(Layer.provide(Layer.mergeAll(infra, externals, runtime))),
      { disableLogger: true },
    );

    return { dispose, handler, opStore, platformStore };
  }).pipe(
    Effect.provide([
      AuthServiceMemory,
      PlatformStoreMemory,
      OperationalStoreMemory,
      ServerConfigTest({}),
    ]),
  );

const longId = (prefix: string): string => prefix.padEnd(128, "0");

const webhookJob = (
  workspaceId: WorkspaceId,
  { identity, subjectId }: { readonly identity: string; readonly subjectId: string },
) =>
  [
    webhookJobId({
      endpointId: ENDPOINT_ID,
      eventType: EVENT_TYPE,
      identity,
      subjectId,
      workspaceId,
    }),
    {
      fingerprint: null,
      kind: "webhookDelivery",
      maxAttempts: WEBHOOK_MAX_ATTEMPTS,
      payloadJson: JSON.stringify({
        endpointId: ENDPOINT_ID,
        endpointUrl: ENDPOINT_URL,
        eventType: EVENT_TYPE,
        payloadJson: "{}",
        secret: "",
        workspaceId,
      }),
      runAtMs: 0,
      targetRef: ENDPOINT_ID,
      workspaceId,
    },
  ] as const;

const deliveryIdIn = (requestSummary: string | undefined): string | null =>
  /whd_\w+/u.exec(requestSummary ?? "")?.[0] ?? null;

const replayRequest = (deliveryId: string): Request =>
  new Request(
    `http://peal.test/v1/webhooks/endpoints/${ENDPOINT_ID}/deliveries/${deliveryId}/replay`,
    { headers: { authorization: "Bearer peal_sk_replay" }, method: "POST" },
  );

test.each([
  ["ordinary", `ws_${"0".repeat(32)}`, "post_1766500000000_12", "seq_5"],
  ["the longest allowed", longId("ws_"), longId("post_"), longId("seq_")],
])(
  "a failed delivery can be replayed each time it fails, with %s ids",
  async (_label, workspace, subjectId, identity) => {
    const workspaceId = WorkspaceId.make(workspace);
    const { dispose, handler, opStore, platformStore } = await Effect.runPromise(
      makeHarness(workspaceId),
    );
    const refuseDelivery = () =>
      Effect.runPromise(
        runWebhookDeliveryOnce(10).pipe(
          Effect.provide([
            Layer.succeed(OperationalStore, opStore),
            Layer.succeed(PlatformStore, platformStore),
            PublicHttpFake(() => ({ body: "gone", status: 410 })),
          ]),
        ),
      );

    try {
      await Effect.runPromise(
        enqueueJobOnce(opStore, ...webhookJob(workspaceId, { identity, subjectId })),
      );

      const replayed = new Set<string>();
      for (let round = 1; round <= 3; round += 1) {
        expect((await refuseDelivery()).quarantined).toBe(1);

        // The newest log names the delivery, which is how a person finds the id.
        const [log] = await Effect.runPromise(opStore.listDeveloperLogs(workspaceId));
        const deliveryId = deliveryIdIn(log?.requestSummary) ?? "missing";
        const response = await handler(replayRequest(deliveryId));
        expect(response.status).toBe(200);
        replayed.add(deliveryId);
      }
      expect(replayed.size).toBe(3);
    } finally {
      await dispose();
    }
  },
);

test("a delivery id is logged only once retries are over, and it can then be replayed", async () => {
  const workspaceId = WorkspaceId.make(`ws_${"0".repeat(32)}`);
  const { dispose, handler, opStore, platformStore } = await Effect.runPromise(
    makeHarness(workspaceId),
  );
  // Each entry is the id named by one attempt's log, in order.
  const logged: (string | null)[] = [];
  let nowMs = Date.UTC(2027, 0, 1);
  const deliver = async (status: number) => {
    const known = new Set(
      (await Effect.runPromise(opStore.listDeveloperLogs(workspaceId))).map((log) => log.id),
    );
    // Past the longest delay between two attempts, so the next one is always due.
    nowMs += 24 * 60 * 60 * 1000;
    const summary = await Effect.runPromise(
      TestClock.setTime(nowMs).pipe(
        Effect.andThen(runWebhookDeliveryOnce(10)),
        Effect.provide([
          TestClock.layer(),
          Layer.succeed(OperationalStore, opStore),
          Layer.succeed(PlatformStore, platformStore),
          PublicHttpFake(() => ({ body: "", status })),
        ]),
      ),
    );
    const logs = await Effect.runPromise(opStore.listDeveloperLogs(workspaceId));
    const added = logs.filter((log) => !known.has(log.id));
    expect(added).toHaveLength(1);
    logged.push(deliveryIdIn(added[0]?.requestSummary));

    return summary;
  };

  try {
    const [jobId, job] = webhookJob(workspaceId, {
      identity: "seq_5",
      subjectId: "post_1766500000000_12",
    });
    await Effect.runPromise(enqueueJobOnce(opStore, jobId, job));

    for (let attempt = 1; attempt < WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
      expect(await deliver(503)).toMatchObject({ quarantined: 0, retried: 1 });
    }
    expect(await deliver(503)).toMatchObject({ quarantined: 1, retried: 0 });

    const deliveryId = logged.pop();
    expect(logged).toEqual(Array.from({ length: WEBHOOK_MAX_ATTEMPTS - 1 }, () => null));
    expect(deliveryId).toStartWith("whd_");
    expect((await handler(replayRequest(deliveryId ?? "missing"))).status).toBe(200);

    // The replay succeeds, so there is nothing left to send again.
    expect(await deliver(200)).toMatchObject({ delivered: 1 });
    expect(logged.pop()).toBeNull();
  } finally {
    await dispose();
  }
});

test("a delivery waits and can be replayed when its endpoint couldn't be read or opened", async () => {
  const workspaceId = WorkspaceId.make(`ws_${"0".repeat(32)}`);
  const { dispose, opStore, platformStore } = await Effect.runPromise(makeHarness(workspaceId));
  let sent = 0;
  let isDatabaseAway = true;
  let nowMs = Date.UTC(2027, 0, 1);
  const deliver = () => {
    nowMs += 24 * 60 * 60 * 1000;

    return Effect.runPromise(
      TestClock.setTime(nowMs).pipe(
        Effect.andThen(runWebhookDeliveryOnce(10)),
        Effect.provide([
          TestClock.layer(),
          Layer.succeed(OperationalStore, {
            ...opStore,
            listActiveWebhookEndpoints: (...args) =>
              isDatabaseAway
                ? Effect.fail(new OperationalStoreError({ reason: "the connection was cut" }))
                : opStore.listActiveWebhookEndpoints(...args),
          }),
          Layer.succeed(PlatformStore, platformStore),
          PublicHttpFake(() => {
            sent += 1;

            return { body: "", status: 200 };
          }),
        ]),
      ),
    );
  };

  try {
    const [jobId, job] = webhookJob(workspaceId, {
      identity: "seq_5",
      subjectId: "post_1766500000000_12",
    });
    await Effect.runPromise(enqueueJobOnce(opStore, jobId, job));
    expect(await deliver()).toMatchObject({ failed: 0, retried: 1 });
    isDatabaseAway = false;
    expect(await deliver()).toMatchObject({ delivered: 1 });
    expect(sent).toBe(1);

    // When every attempt fails that way, the delivery is kept for a replay.
    isDatabaseAway = true;
    const [lostId, lost] = webhookJob(workspaceId, {
      identity: "seq_6",
      subjectId: "post_1766500000000_13",
    });
    await Effect.runPromise(enqueueJobOnce(opStore, lostId, lost));
    for (let attempt = 1; attempt < WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
      expect(await deliver()).toMatchObject({ quarantined: 0, retried: 1 });
    }
    expect(await deliver()).toMatchObject({ quarantined: 1, retried: 0 });
    const kept = await Effect.runPromise(platformStore.listWebhookDlq(workspaceId));
    expect(kept).toMatchObject([{ endpointId: ENDPOINT_ID, eventId: lostId.id }]);
  } finally {
    await dispose();
  }
});
