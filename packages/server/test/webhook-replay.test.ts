import { expect, test } from "bun:test";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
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
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";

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
        enqueueJobOnce(
          opStore,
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
            maxAttempts: 9,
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
        ),
      );

      const replayed = new Set<string>();
      for (let round = 1; round <= 3; round += 1) {
        expect((await refuseDelivery()).quarantined).toBe(1);

        // The newest log names the delivery, which is how a person finds the id.
        const [log] = await Effect.runPromise(opStore.listDeveloperLogs(workspaceId));
        const deliveryId = /whd_\w+/u.exec(log?.requestSummary ?? "")?.[0] ?? "missing";
        const response = await handler(
          new Request(
            `http://peal.test/v1/webhooks/endpoints/${ENDPOINT_ID}/deliveries/${deliveryId}/replay`,
            { headers: { authorization: "Bearer peal_sk_replay" }, method: "POST" },
          ),
        );
        expect(response.status).toBe(200);
        replayed.add(deliveryId);
      }
      expect(replayed.size).toBe(3);
    } finally {
      await dispose();
    }
  },
);
