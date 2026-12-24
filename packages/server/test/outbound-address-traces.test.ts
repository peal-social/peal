import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { deliverStandardWebhook } from "../src/adapters/Registry.ts";
import { ServerConfig, ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { downloadMedia } from "../src/media/MediaIngest.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import {
  makeObservabilityLayer,
  redactOtlpPayloadJson,
  redactTelemetryAttributes,
} from "../src/telemetry/Observability.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";

const HOST = "hooks.receiver.example";
const PATH_SECRET = "B0SYNTHETIC-path-credential";
const QUERY_SECRET = "synthetic-query-credential";
const ADDRESS = `https://${HOST}/services/T0/${PATH_SECRET}?key=${QUERY_SECRET}`;
const AXIOM = "https://eu-central-1.aws.edge.axiom.co";

type Reply = (
  request: HttpClientRequest.HttpClientRequest,
) => FakeHttpReply | Effect.Effect<FakeHttpReply, HttpClientError.HttpClientError>;

const configLayer = ServerConfigTest({
  axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
  axiomOtlpEndpoint: Option.some(AXIOM),
});

/** Everything the server sends to Axiom while `use` runs against a receiver that answers `reply`. */
const exportedDuring = <E>(
  reply: Reply,
  use: Effect.Effect<unknown, E, OperationalStore | PublicHttp>,
) =>
  Effect.gen(function* () {
    const batches: string[] = [];
    const http = PublicHttpFake((request) => {
      if (new URL(request.url).origin !== AXIOM) {
        return reply(request);
      }
      batches.push(request.body._tag === "Uint8Array" ? (request.body.text ?? "") : "");

      return { body: "{}", status: 200 };
    });
    const telemetry = Layer.unwrap(Effect.map(ServerConfig, makeObservabilityLayer)).pipe(
      Layer.provide([configLayer, http]),
    );
    yield* Effect.gen(function* () {
      const flusher = yield* OtlpExporter.Flusher;
      yield* use;
      yield* flusher.flush;
    }).pipe(Effect.provide([http, OperationalStoreMemory, telemetry]));

    return batches.join("\n");
  });

const deliverOneWebhook = Effect.gen(function* () {
  const store = yield* OperationalStore;
  yield* store.enqueueJob({
    fingerprint: null,
    id: "wh_1",
    kind: "webhookDelivery",
    maxAttempts: 3,
    payloadJson: JSON.stringify({
      endpointId: "whe_1",
      endpointUrl: ADDRESS,
      eventType: "post.published",
      payloadJson: "{}",
      secret: "whsec_c3ludGhldGljLXNlY3JldA==",
      workspaceId: "ws_1",
    }),
    runAtMs: yield* Clock.currentTimeMillis,
    targetRef: "whe_1",
    workspaceId: "ws_1",
  });
  yield* runWebhookDeliveryOnce();
  const job = yield* store.getJob("wh_1");
  expect(job?.attempts).toBe(1);
});

const answers: readonly (readonly [string, Reply])[] = [
  ["accepts it", () => ({ status: 204 })],
  ["refuses it", () => ({ status: 500 })],
  [
    "can't be reached",
    (request) =>
      Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ description: "reset", request }),
        }),
      ),
  ],
  ["sends it elsewhere", () => ({ headers: { location: "http://127.0.0.1/" }, status: 302 })],
];

const expectHostOnly = (exported: string) => {
  expect(exported).toContain(HOST);
  expect(exported).not.toContain(PATH_SECRET);
  expect(exported).not.toContain(QUERY_SECRET);
};

describe("the address a customer gave stays out of traces", () => {
  for (const [name, reply] of answers) {
    it.effect(`of a webhook when the receiver ${name}`, () =>
      Effect.gen(function* () {
        const exported = yield* exportedDuring(reply, deliverOneWebhook);

        expectHostOnly(exported);
        expect(exported).toContain("whe_1");
      }),
    );

    it.effect(`of a webhook sent without the queue when the receiver ${name}`, () =>
      Effect.gen(function* () {
        const exported = yield* exportedDuring(
          reply,
          deliverStandardWebhook({
            eventId: "evt_1",
            eventType: "post.published",
            payload: {},
            target: { secret: "whsec_c3ludGhldGljLXNlY3JldA==", url: ADDRESS },
          }).pipe(Effect.ignore),
        );

        expectHostOnly(exported);
      }),
    );

    it.effect(`of a file added by URL when the server ${name}`, () =>
      Effect.gen(function* () {
        const exported = yield* exportedDuring(
          reply,
          Effect.gen(function* () {
            const publicHttp = yield* PublicHttp;
            yield* downloadMedia({
              expectedMimeType: "image/png",
              publicHttp,
              sourceUrl: ADDRESS,
            }).pipe(Effect.ignore);
          }),
        );

        expectHostOnly(exported);
      }),
    );
  }
});

describe("the query of a traced request", () => {
  it("keeps the names of its parameters and none of their values", () => {
    const query = "key=abc&page=2&flag";
    const expected = "key=[REDACTED]&page=[REDACTED]&[REDACTED]";

    expect(redactTelemetryAttributes({ "url.query": query })).toEqual({ "url.query": expected });

    const exported = Option.getOrThrow(
      redactOtlpPayloadJson(
        JSON.stringify({
          resourceSpans: [
            {
              scopeSpans: [
                {
                  spans: [{ attributes: [{ key: "url.query", value: { stringValue: query } }] }],
                },
              ],
            },
          ],
        }),
      ),
    );
    expect(exported).toContain(expected);
    expect(exported).not.toContain("abc");
  });
});
