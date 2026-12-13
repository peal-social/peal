import { createHmac } from "node:crypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { webhookEventTypes } from "peal-contract/WebhooksGroup";
import { servePeal } from "../src/Http.ts";
import { FakeReceivers, type Received } from "../src/Outbound/FakeReceivers.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// The public API's webhooks group through HTTP, over every model in memory:
// what an automation does with an API key (list the event types, register
// an endpoint and keep its secret, verify a test delivery, rotate, turn it
// off, delete it), and the refusals it meets. Synthetic ids only.

// Pins Clock wall-time inside the current UTC hour so the 30/hour webhook test
// budget cannot split across an hour rollover (:59:59 -> :00:00) while keeping
// live sleeps for HTTP and delivery polling.
const fixedHourClock = Layer.effect(
  Clock.Clock,
  Effect.gen(function* () {
    const live = yield* Clock.Clock;

    const pinnedMs = Math.floor(live.currentTimeMillisUnsafe() / 3_600_000) * 3_600_000 + 1_800_000;
    const pinnedNs = BigInt(pinnedMs) * 1_000_000n;
    return {
      currentTimeMillisUnsafe: () => pinnedMs,
      currentTimeMillis: Effect.succeed(pinnedMs),
      currentTimeNanosUnsafe: () => pinnedNs,
      currentTimeNanos: Effect.succeed(pinnedNs),
      monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: live.monotonicTimeNanos,
      sleep: (duration) => live.sleep(duration),
    };
  }),
);

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(fixedHourClock),
  );
};

/** Sends a request and reads its JSON answer, if any. */
const call = <T = undefined>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    const json: any = text === "" ? undefined : JSON.parse(text);
    return { status: response.status, body: json, headers: response.headers };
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
      Effect.repeat({
        schedule: Schedule.spaced("50 millis"),
        until: (each) => each !== undefined,
        times: 300,
      }),
    );

    assert.isDefined(found, `no delivery of ${eventId}`);
    return found as Received;
  });

const workspace = "ws-public-webhooks";
const url = "https://receiver.fake.invalid/n8n/webhook/synthetic";

describe("the public API's webhooks group", () => {
  it.live(
    "registers an endpoint, signs its deliveries, rotates its secret, turns it off and deletes it",
    () =>
      Effect.gen(function* () {
        const owner = yield* openWorkspace(workspace);
        const manager = yield* keyOf(owner, workspace, ["webhooks:read", "webhooks:manage"]);

        // The catalogue, for a client to offer.
        const types = yield* call("GET", "/api/v1/webhooks/event-types", manager);
        assert.strictEqual(types.status, 200);
        assert.deepStrictEqual(types.body.items[0], webhookEventTypes[0]);
        assert.strictEqual(types.body.items.length, webhookEventTypes.length);

        // Created under a key: 200, as every create route, with the secret this once.
        const idempotency = { "idempotency-key": "synthetic-create-1" };
        const created = yield* call(
          "POST",
          "/api/v1/webhooks",
          { ...manager, ...idempotency },
          {
            url,
            eventTypes: ["post.published", "post.failed"],
            description: "Synthetic workflow",
          },
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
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
        const again = yield* call(
          "POST",
          "/api/v1/webhooks",
          { ...manager, ...idempotency },
          {
            url,
            eventTypes: ["post.published", "post.failed"],
            description: "Synthetic workflow",
          },
        );
        assert.strictEqual(again.status, 409);
        assert.deepInclude(again.body, {
          _tag: "WebhookAlreadyCreated",
          code: "webhook_already_created",
          webhookId: id,
        });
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
        assert.strictEqual(tested.status, 200, JSON.stringify(tested.body));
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
        const sample = yield* call(
          "POST",
          `/api/v1/webhooks/${id}/test?type=post.published`,
          manager,
        );
        assert.strictEqual(sample.status, 200, JSON.stringify(sample.body));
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
        assert.deepInclude(refused.body, {
          _tag: "WebhookNotEnabled",
          code: "webhook_not_enabled",
        });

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
      const manager = yield* keyOf(owner, `${workspace}-refusals`, [
        "webhooks:read",
        "webhooks:manage",
      ]);
      const reader = yield* keyOf(owner, `${workspace}-refusals`, ["webhooks:read"]);

      const anonymous = yield* call("GET", "/api/v1/webhooks", {});
      assert.strictEqual(anonymous.status, 401);

      const forbidden = yield* call("POST", "/api/v1/webhooks", reader, {
        url,
        eventTypes: ["post.published"],
      });
      assert.strictEqual(forbidden.status, 403);
      assert.deepInclude(forbidden.body, {
        _tag: "Forbidden",
        permission: "webhooks:manage",
        reason: "missingPermission",
      });

      const unknownType = yield* call("POST", "/api/v1/webhooks", manager, {
        url,
        eventTypes: ["post.synthetic"],
      });
      assert.strictEqual(unknownType.status, 400);
      assert.deepInclude(unknownType.body, { _tag: "InvalidRequest" });
      assert.deepStrictEqual(unknownType.body.issues[0].path.slice(0, 2), ["body", "eventTypes"]);

      const plain = yield* call("POST", "/api/v1/webhooks", manager, {
        url: "http://receiver.fake.invalid/hooks",
        eventTypes: ["post.published"],
      });
      assert.strictEqual(plain.status, 422);
      assert.deepInclude(plain.body, {
        _tag: "InvalidWebhookUrl",
        code: "invalid_webhook_url",
        problem: "notHttps",
      });

      const local = yield* call("POST", "/api/v1/webhooks", manager, {
        url: "https://127.0.0.1/hooks",
        eventTypes: ["post.published"],
      });
      assert.strictEqual(local.status, 422);
      assert.deepInclude(local.body, { _tag: "WebhookUrlNotDeliverable", reason: "notPublic" });

      const missing = yield* call("PATCH", "/api/v1/webhooks/ep-synthetic-missing", manager, {
        description: "synthetic",
      });
      assert.strictEqual(missing.status, 404);
      assert.deepInclude(missing.body, {
        _tag: "WebhookNotFound",
        webhookId: "ep-synthetic-missing",
      });

      const unknownSample = yield* call(
        "POST",
        "/api/v1/webhooks/ep-synthetic-missing/test?type=post.synthetic",
        manager,
      );
      assert.strictEqual(unknownSample.status, 400);
      assert.deepStrictEqual(unknownSample.body.issues[0].path.slice(0, 2), ["query", "type"]);

      const rotateMissing = yield* call(
        "POST",
        "/api/v1/webhooks/ep-synthetic-missing/rotate-secret",
        manager,
      );
      assert.strictEqual(rotateMissing.status, 404);
    }).pipe(Effect.provide(served())),
  );

  it.live("keeps each caller to its own permission and workspace", () =>
    Effect.gen(function* () {
      const home = `${workspace}-scopes`;
      const away = `${workspace}-scopes-other`;
      const owner = yield* openWorkspace(home);
      const manager = yield* keyOf(owner, home, ["webhooks:read", "webhooks:manage"]);
      const reader = yield* keyOf(owner, home, ["webhooks:read"]);
      const stranger = yield* openWorkspace(away);
      const theirs = yield* keyOf(stranger, away, ["webhooks:read", "webhooks:manage"]);

      const created = yield* call("POST", "/api/v1/webhooks", manager, {
        url,
        eventTypes: ["post.published"],
      });
      assert.strictEqual(created.status, 200, JSON.stringify(created.body));
      const id: string = created.body.webhook.id;

      // A key that only reads changes nothing, and is told which permission it lacks.
      const changes: ReadonlyArray<readonly ["POST" | "PATCH" | "DELETE", string, unknown]> = [
        ["PATCH", `/api/v1/webhooks/${id}`, { description: "synthetic" }],
        ["PATCH", `/api/v1/webhooks/${id}`, { headers: [{ name: "X-Token", value: "synthetic" }] }],
        ["DELETE", `/api/v1/webhooks/${id}`, undefined],
        ["POST", `/api/v1/webhooks/${id}/test`, undefined],
        ["POST", `/api/v1/webhooks/${id}/rotate-secret`, undefined],
      ];
      for (const [method, path, body] of changes) {
        const refused = yield* call(method, path, reader, body);
        assert.strictEqual(refused.status, 403, `${method} ${path}`);
        assert.deepInclude(refused.body, {
          _tag: "Forbidden",
          reason: "missingPermission",
          permission: "webhooks:manage",
        });
      }

      // Another workspace's key finds no endpoint by its id.
      const reaches: ReadonlyArray<
        readonly ["GET" | "POST" | "PATCH" | "DELETE", string, unknown]
      > = [
        ["GET", `/api/v1/webhooks/${id}`, undefined],
        ["PATCH", `/api/v1/webhooks/${id}`, { description: "synthetic" }],
        ["PATCH", `/api/v1/webhooks/${id}`, { headers: [{ name: "X-Token", value: null }] }],
        ["PATCH", `/api/v1/webhooks/${id}`, { headers: [{ name: "X-Token", value: "synthetic" }] }],
        ["DELETE", `/api/v1/webhooks/${id}`, undefined],
        ["POST", `/api/v1/webhooks/${id}/test`, undefined],
        ["POST", `/api/v1/webhooks/${id}/rotate-secret`, undefined],
      ];
      for (const [method, path, body] of reaches) {
        const hidden = yield* call(method, path, theirs, body);
        assert.strictEqual(hidden.status, 404, `${method} ${path}: ${JSON.stringify(hidden.body)}`);
        assert.deepInclude(hidden.body, { _tag: "WebhookNotFound" });
      }

      // A key names no workspace but its own.
      const named = yield* call("GET", "/api/v1/webhooks", { ...theirs, "peal-workspace": home });
      assert.strictEqual(named.status, 404);
      assert.deepInclude(named.body, { _tag: "WorkspaceNotFound" });
      const namedCreate = yield* call(
        "POST",
        "/api/v1/webhooks",
        { ...theirs, "peal-workspace": home },
        {
          url,
          eventTypes: ["post.published"],
        },
      );
      assert.strictEqual(namedCreate.status, 404);

      // The endpoint is as it was.
      const kept = yield* call("GET", `/api/v1/webhooks/${id}`, manager);
      assert.deepInclude(kept.body, { id, description: "", status: "enabled", headerNames: [] });
    }).pipe(Effect.provide(served())),
  );

  it.live("changes, headers, pages, the limit, keyed replays and the hourly tests", () =>
    Effect.gen(function* () {
      const home = `${workspace}-changes`;
      const owner = yield* openWorkspace(home);
      const manager = yield* keyOf(owner, home, ["webhooks:read", "webhooks:manage"]);

      const created = yield* call("POST", "/api/v1/webhooks", manager, {
        url,
        eventTypes: ["post.published"],
        headers: [{ name: "X-Token", value: "synthetic-token" }],
      });
      assert.strictEqual(created.status, 200, JSON.stringify(created.body));
      const id: string = created.body.webhook.id;
      assert.deepStrictEqual(created.body.webhook.headerNames, ["X-Token"]);

      // An empty change is refused: it would only touch the endpoint's time.
      const empty = yield* call("PATCH", `/api/v1/webhooks/${id}`, manager, {});
      assert.strictEqual(empty.status, 400);
      assert.deepInclude(empty.body, { _tag: "InvalidRequest" });

      // An address that is not HTTPS, or not public.
      const plain = yield* call("PATCH", `/api/v1/webhooks/${id}`, manager, {
        url: "http://receiver.fake.invalid/hooks",
      });
      assert.strictEqual(plain.status, 422);
      assert.deepInclude(plain.body, { _tag: "InvalidWebhookUrl", problem: "notHttps" });
      const inside = yield* call("PATCH", `/api/v1/webhooks/${id}`, manager, {
        url: "https://10.0.0.1/hooks",
      });
      assert.strictEqual(inside.status, 422);
      assert.deepInclude(inside.body, { _tag: "WebhookUrlNotDeliverable", reason: "notPublic" });

      // Headers: a value Peal could not send, a kept header the endpoint lacks, then a kept one and a new one.
      const injected = yield* call("PATCH", `/api/v1/webhooks/${id}`, manager, {
        headers: [{ name: "X-Token", value: "a\r\nb: c" }],
      });
      assert.strictEqual(injected.status, 422);
      assert.deepInclude(injected.body, { _tag: "WebhookHeadersRefused" });
      const tooLong = yield* call("POST", "/api/v1/webhooks", manager, {
        url,
        eventTypes: ["post.published"],
        headers: [{ name: "X-Token", value: "x".repeat(4097) }],
      });
      assert.strictEqual(tooLong.status, 422);
      assert.deepInclude(tooLong.body, { _tag: "WebhookHeadersRefused" });
      const lacking = yield* call("PATCH", `/api/v1/webhooks/${id}`, manager, {
        headers: [{ name: "X-Other", value: null }],
      });
      assert.strictEqual(lacking.status, 422);
      assert.deepInclude(lacking.body, { _tag: "WebhookHeadersRefused" });
      const managerOnly = yield* keyOf(owner, home, ["webhooks:manage"]);
      const added = yield* call("PATCH", `/api/v1/webhooks/${id}`, managerOnly, {
        headers: [
          { name: "X-Token", value: null },
          { name: "X-Team", value: "synthetic-team" },
        ],
      });
      assert.strictEqual(added.status, 200, JSON.stringify(added.body));
      assert.deepStrictEqual(added.body.headerNames, ["X-Token", "X-Team"]);
      const tested = yield* call("POST", `/api/v1/webhooks/${id}/test`, manager);
      const delivered = yield* deliveryOf(tested.body.eventId);
      assert.strictEqual(delivered.headers["x-token"], "synthetic-token");
      assert.strictEqual(delivered.headers["x-team"], "synthetic-team");

      // Ten endpoints at most, listed a page at a time.
      for (let n = 2; n <= 10; n += 1) {
        const more = yield* call("POST", "/api/v1/webhooks", manager, {
          url,
          eventTypes: ["post.published"],
        });
        assert.strictEqual(more.status, 200, JSON.stringify(more.body));
      }
      const eleventh = yield* call("POST", "/api/v1/webhooks", manager, {
        url,
        eventTypes: ["post.published"],
      });
      assert.strictEqual(eleventh.status, 409);
      assert.deepInclude(eleventh.body, { _tag: "LimitReached", kind: "webhook", maximum: 10 });
      const seen: Array<string> = [];
      let cursor: string | null = null;
      do {
        const page: {
          readonly status: number;
          readonly body: {
            readonly items: ReadonlyArray<{ readonly id: string }>;
            readonly nextCursor: string | null;
          };
        } = yield* call(
          "GET",
          `/api/v1/webhooks?limit=4${cursor === null ? "" : `&cursor=${cursor}`}`,
          manager,
        );
        assert.strictEqual(page.status, 200);
        assert.isAtMost(page.body.items.length, 4);
        seen.push(...page.body.items.map((item) => item.id));
        cursor = page.body.nextCursor;
      } while (cursor !== null);
      assert.strictEqual(seen.length, 10);
      assert.deepStrictEqual(seen, seen.toSorted());
      const badCursor = yield* call("GET", "/api/v1/webhooks?cursor=%25%25", manager);
      assert.strictEqual(badCursor.status, 400);

      // A test sent again under its key is the same test.
      const once = { ...manager, "idempotency-key": "synthetic-test-1" };
      const first = yield* call("POST", `/api/v1/webhooks/${id}/test`, once);
      const replay = yield* call("POST", `/api/v1/webhooks/${id}/test`, once);
      assert.strictEqual(first.status, 200);
      assert.strictEqual(replay.status, 200);
      assert.strictEqual(replay.body.eventId, first.body.eventId);
      assert.strictEqual(replay.headers["peal-idempotent-replay"], "true");

      // Thirty tests an hour per workspace: two ran; the replay gave back the first answer and took nothing.
      for (let n = 3; n <= 30; n += 1) {
        const sent = yield* call("POST", `/api/v1/webhooks/${id}/test`, manager);
        assert.strictEqual(sent.status, 200, `test ${n}: ${JSON.stringify(sent.body)}`);
      }
      const tooMany = yield* call("POST", `/api/v1/webhooks/${id}/test`, manager);
      assert.strictEqual(tooMany.status, 429);
      assert.deepInclude(tooMany.body, { _tag: "TooManyWebhookTests" });

      // A delete sent again under its key answers as the first did; without it, the endpoint is gone.
      const deleteOnce = { ...manager, "idempotency-key": "synthetic-delete-1" };
      assert.strictEqual((yield* call("DELETE", `/api/v1/webhooks/${id}`, deleteOnce)).status, 204);
      assert.strictEqual((yield* call("DELETE", `/api/v1/webhooks/${id}`, deleteOnce)).status, 204);
      assert.strictEqual((yield* call("DELETE", `/api/v1/webhooks/${id}`, manager)).status, 404);
    }).pipe(Effect.provide(served())),
  );

  it.live("a create key whose endpoint was deleted is refused as reused", () =>
    Effect.gen(function* () {
      const home = `${workspace}-reused`;
      const owner = yield* openWorkspace(home);
      const manager = yield* keyOf(owner, home, ["webhooks:read", "webhooks:manage"]);
      const keyed = { ...manager, "idempotency-key": "synthetic-create-2" };
      const created = yield* call("POST", "/api/v1/webhooks", keyed, {
        url,
        eventTypes: ["post.published"],
      });
      assert.strictEqual(created.status, 200);
      assert.strictEqual(
        (yield* call("DELETE", `/api/v1/webhooks/${created.body.webhook.id}`, manager)).status,
        204,
      );
      const again = yield* call("POST", "/api/v1/webhooks", keyed, {
        url,
        eventTypes: ["post.published"],
      });
      assert.strictEqual(again.status, 409);
      assert.deepInclude(again.body, {
        _tag: "IdempotencyKeyReused",
        code: "idempotency_key_reused",
      });
    }).pipe(Effect.provide(served())),
  );
});
