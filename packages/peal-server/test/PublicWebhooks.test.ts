import { createHmac } from "node:crypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { webhookEventTypes } from "peal-contract/WebhooksGroup";
import { FakeReceivers, type Received } from "../src/Outbound/FakeReceivers.ts";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// The public API's webhooks group through HTTP, over every model in memory:
// what an automation does with an API key (list the event types, register
// an endpoint and keep its secret, verify a test delivery, rotate, turn it
// off, delete it), and the refusals it meets. Synthetic ids only.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

/** Sends a request and reads its JSON answer, if any. */
const call = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, headers: Record<string, string>, body?: unknown) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;
    // oxlint-disable-next-line typescript/no-explicit-any -- the tests read answers loosely, as a client's JSON
    const json: any = text === "" ? undefined : JSON.parse(text);
    return { status: response.status, body: json };
  }).pipe(Effect.orDie);

/** Whether one of the delivery's signatures is the HMAC-SHA256 of `<id>.<timestamp>.<body>` under the secret. */
const signedWith = (secret: string, received: Received) => {
  const key = Buffer.from(secret.replace(/^whsec_/u, ""), "base64");
  const content = `${received.headers["webhook-id"]}.${received.headers["webhook-timestamp"]}.${received.body}`;
  const mac = createHmac("sha256", key).update(content).digest("base64");
  return (received.headers["webhook-signature"] ?? "").split(" ").includes(`v1,${mac}`);
};

/** The delivery of one event, once the fake receiver took it. */
const deliveryOf = (eventId: string) =>
  Effect.gen(function* () {
    const receivers = yield* FakeReceivers;
    const found = yield* receivers.received.pipe(
      Effect.map((all) => all.find((each) => each.headers["webhook-id"] === eventId)),
      Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: (each) => each !== undefined, times: 300 }),
    );
    assert.isDefined(found, `no delivery of ${eventId}`);
    return found as Received;
  });

const workspace = "ws-public-webhooks";
const url = "https://receiver.fake.invalid/n8n/webhook/synthetic";

describe("the public API's webhooks group", () => {
  it.live("registers an endpoint, signs its deliveries, rotates its secret, turns it off and deletes it", () =>
    Effect.gen(function* () {
      const owner = yield* openWorkspace(workspace);
      const manager = yield* keyOf(owner, workspace, ["webhooks:read", "webhooks:manage"]);

      // The catalogue, for a client to offer.
      const types = yield* call("GET", "/api/v1/webhooks/event-types", manager);
      assert.strictEqual(types.status, 200);
      assert.deepStrictEqual(types.body.items[0], webhookEventTypes[0]);
      assert.strictEqual(types.body.items.length, webhookEventTypes.length);

      // Created under a key: 201, with the secret this once.
      const idempotency = { "idempotency-key": "synthetic-create-1" };
      const created = yield* call("POST", "/api/v1/webhooks", { ...manager, ...idempotency }, {
        url,
        eventTypes: ["post.published", "post.failed"],
        description: "Synthetic workflow",
      });
      assert.strictEqual(created.status, 201, JSON.stringify(created.body));
      const { webhook, secret } = created.body;
      assert.match(secret, /^whsec_[A-Za-z0-9+/]{43}=$/u);
      assert.deepInclude(webhook, {
        url,
        description: "Synthetic workflow",
        eventTypes: ["post.published", "post.failed"],
        socialAccountIds: [],
        headerNames: [],
        status: "enabled",
        disabledReason: null,
        disabledAt: null,
      });
      const id: string = webhook.id;

      // Sent again under the same key: nothing made, the endpoint named, no secret.
      const again = yield* call("POST", "/api/v1/webhooks", { ...manager, ...idempotency }, {
        url,
        eventTypes: ["post.published", "post.failed"],
        description: "Synthetic workflow",
      });
      assert.strictEqual(again.status, 409);
      assert.deepInclude(again.body, { _tag: "WebhookAlreadyCreated", code: "webhook_already_created", webhookId: id });
      assert.notProperty(again.body, "secret");

      // Listed and read, never with its secret.
      const listed = yield* call("GET", "/api/v1/webhooks", manager);
      assert.strictEqual(listed.status, 200);
      assert.deepStrictEqual(
        listed.body.items.map((item: { readonly id: string }) => item.id),
        [id],
      );
      assert.isNull(listed.body.nextCursor);
      const read = yield* call("GET", `/api/v1/webhooks/${id}`, manager);
      assert.strictEqual(read.status, 200);
      assert.deepStrictEqual(read.body, listed.body.items[0]);
      assert.notInclude(JSON.stringify(read.body), secret);

      // A test event, delivered and signed with the secret.
      const tested = yield* call("POST", `/api/v1/webhooks/${id}/test`, manager);
      assert.strictEqual(tested.status, 202, JSON.stringify(tested.body));
      const first = yield* deliveryOf(tested.body.eventId);
      assert.strictEqual(first.method, "POST");
      assert.strictEqual(first.path, "/n8n/webhook/synthetic");
      assert.include(first.body, '"type":"webhook.test"');
      assert.match(first.headers["webhook-timestamp"] ?? "", /^\d+$/u);
      assert.isTrue(signedWith(secret, first));

      // Rotated: a new secret, and both sign for a day.
      const rotated = yield* call("POST", `/api/v1/webhooks/${id}/rotate-secret`, manager);
      assert.strictEqual(rotated.status, 200, JSON.stringify(rotated.body));
      assert.strictEqual(rotated.body.webhook.id, id);
      assert.notStrictEqual(rotated.body.secret, secret);
      const sample = yield* call("POST", `/api/v1/webhooks/${id}/test?type=post.published`, manager);
      assert.strictEqual(sample.status, 202, JSON.stringify(sample.body));
      const second = yield* deliveryOf(sample.body.eventId);
      assert.include(second.body, '"type":"post.published"');
      assert.include(second.body, '"sample":true');
      assert.strictEqual((second.headers["webhook-signature"] ?? "").split(" ").length, 2);
      assert.isTrue(signedWith(rotated.body.secret, second));
      assert.isTrue(signedWith(secret, second));

      // Turned off: nothing is sent to it by hand.
      const off = yield* call("PATCH", `/api/v1/webhooks/${id}`, manager, { enabled: false });
      assert.strictEqual(off.status, 200, JSON.stringify(off.body));
      assert.deepInclude(off.body, { id, status: "disabled", disabledReason: "manual" });
      assert.isString(off.body.disabledAt);
      const refused = yield* call("POST", `/api/v1/webhooks/${id}/test`, manager);
      assert.strictEqual(refused.status, 409);
      assert.deepInclude(refused.body, { _tag: "WebhookNotEnabled", code: "webhook_not_enabled" });

      // Deleted: gone, and a second delete finds nothing.
      const deleted = yield* call("DELETE", `/api/v1/webhooks/${id}`, manager);
      assert.strictEqual(deleted.status, 204);
      const gone = yield* call("GET", `/api/v1/webhooks/${id}`, manager);
      assert.strictEqual(gone.status, 404);
      assert.deepInclude(gone.body, { _tag: "WebhookNotFound", code: "webhook_not_found" });
      const twice = yield* call("DELETE", `/api/v1/webhooks/${id}`, manager);
      assert.strictEqual(twice.status, 404);
    }).pipe(Effect.provide(served())),
  );

  it.live("refuses what the model refuses, in the contract's words", () =>
    Effect.gen(function* () {
      const owner = yield* openWorkspace(`${workspace}-refusals`);
      const manager = yield* keyOf(owner, `${workspace}-refusals`, ["webhooks:read", "webhooks:manage"]);
      const reader = yield* keyOf(owner, `${workspace}-refusals`, ["webhooks:read"]);

      const anonymous = yield* call("GET", "/api/v1/webhooks", {});
      assert.strictEqual(anonymous.status, 401);

      const forbidden = yield* call("POST", "/api/v1/webhooks", reader, { url, eventTypes: ["post.published"] });
      assert.strictEqual(forbidden.status, 403);
      assert.deepInclude(forbidden.body, { _tag: "Forbidden", permission: "webhooks:manage", reason: "missingPermission" });

      const unknownType = yield* call("POST", "/api/v1/webhooks", manager, { url, eventTypes: ["post.synthetic"] });
      assert.strictEqual(unknownType.status, 400);
      assert.deepInclude(unknownType.body, { _tag: "InvalidRequest" });
      assert.deepStrictEqual(unknownType.body.issues[0].path.slice(0, 2), ["body", "eventTypes"]);

      const plain = yield* call("POST", "/api/v1/webhooks", manager, {
        url: "http://receiver.fake.invalid/hooks",
        eventTypes: ["post.published"],
      });
      assert.strictEqual(plain.status, 422);
      assert.deepInclude(plain.body, { _tag: "InvalidWebhookUrl", code: "invalid_webhook_url", problem: "notHttps" });

      const local = yield* call("POST", "/api/v1/webhooks", manager, { url: "https://127.0.0.1/hooks", eventTypes: ["post.published"] });
      assert.strictEqual(local.status, 422);
      assert.deepInclude(local.body, { _tag: "WebhookUrlNotDeliverable", reason: "notPublic" });

      const missing = yield* call("PATCH", "/api/v1/webhooks/ep-synthetic-missing", manager, { description: "synthetic" });
      assert.strictEqual(missing.status, 404);
      assert.deepInclude(missing.body, { _tag: "WebhookNotFound", webhookId: "ep-synthetic-missing" });

      const unknownSample = yield* call("POST", "/api/v1/webhooks/ep-synthetic-missing/test?type=post.synthetic", manager);
      assert.strictEqual(unknownSample.status, 400);
      assert.deepStrictEqual(unknownSample.body.issues[0].path.slice(0, 2), ["query", "type"]);

      const rotateMissing = yield* call("POST", "/api/v1/webhooks/ep-synthetic-missing/rotate-secret", manager);
      assert.strictEqual(rotateMissing.status, 404);
    }).pipe(Effect.provide(served())),
  );
});
