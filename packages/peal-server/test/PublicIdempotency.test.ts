import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { idempotency } from "../src/Public/Domain.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_idempotency",
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = (
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: unknown,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;
    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const permissions = [
  "social-accounts:read",
  "social-accounts:connect",
  "post:read",
  "post:create",
  "post:schedule",
  "post:update",
  "post:delete",
  "webhooks:read",
  "webhooks:manage",
];

const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-idem-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic idempotency workspace", slug: slugOf(`idem-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, permissions);
    return { workspaceId, key: { authorization: `Bearer ${key}` } };
  });

const connected = (name: string, workspaceId: string, key: Record<string, string>) =>
  Effect.gen(function* () {
    const answer = yield* call(
      "POST",
      "/test/connect",
      { ...key, "peal-workspace": workspaceId, origin },
      {
        workspaceId,
        platform: "mastodon",
        platformAccountId: `fake-idem-${name}`,
        handle: `@idem_${name}@fake.invalid`,
      },
    );
    assert.strictEqual(answer.status, 200);
    const id: string = answer.body.socialAccountId;
    yield* until(
      call("GET", `/api/v1/social-accounts/${id}`, key),
      (read) => read.body?.status === "active",
    );
    return id;
  });

const draft = (accountId: string, text: string) => ({
  content: { parts: [{ text }] },
  targets: [{ socialAccountId: accountId }],
});

describe("public API Idempotency-Key conflict detection", () => {
  it("derives commandId from workspace, operation, target and key without hashing the payload", () => {
    const first = idempotency("ws-1", "posts.edit", "k-1", { text: "first" }, "post-1");
    const second = idempotency("ws-1", "posts.edit", "k-1", { text: "second" }, "post-1");
    const otherPost = idempotency("ws-1", "posts.edit", "k-1", { text: "second" }, "post-2");
    assert.isDefined(first.commandId);
    assert.strictEqual(first.commandId, second.commandId);
    assert.notStrictEqual(first.commandId, otherPost.commandId);
  });

  it.live(
    "replays identical retries and rejects conflicting payloads on non-create aggregate and decision mutations",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("mutations");
        const accountId = yield* connected("mutations", workspaceId, key);

        const created = yield* call(
          "POST",
          "/api/v1/posts",
          key,
          draft(accountId, "Initial synthetic draft"),
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        const postId: string = created.body.id;

        // 1. Aggregate non-create mutation: PUT /api/v1/posts/:postId (EditPost)
        const editHeaders = { ...key, "idempotency-key": "synthetic-edit-conflict-1" };
        const editFirst = yield* call(
          "PUT",
          `/api/v1/posts/${postId}`,
          editHeaders,
          draft(accountId, "First synthetic revision"),
        );
        assert.strictEqual(editFirst.status, 200, JSON.stringify(editFirst.body));
        assert.strictEqual(editFirst.body.content.parts[0].text, "First synthetic revision");

        // Identical retry succeeds idempotently with the same target id.
        const editReplay = yield* call(
          "PUT",
          `/api/v1/posts/${postId}`,
          editHeaders,
          draft(accountId, "First synthetic revision"),
        );
        assert.strictEqual(editReplay.status, 200, JSON.stringify(editReplay.body));
        assert.strictEqual(editReplay.body.targets[0].id, editFirst.body.targets[0].id);

        // Same Idempotency-Key with a DIFFERENT payload returns 409 and does NOT apply the second payload.
        const editConflict = yield* call(
          "PUT",
          `/api/v1/posts/${postId}`,
          editHeaders,
          draft(accountId, "Conflicting second revision"),
        );
        assert.strictEqual(editConflict.status, 409, JSON.stringify(editConflict.body));
        assert.deepInclude(editConflict.body, {
          _tag: "IdempotencyKeyReused",
          code: "idempotency_key_reused",
        });

        const afterEdit = yield* call("GET", `/api/v1/posts/${postId}`, key);
        assert.strictEqual(afterEdit.status, 200);
        assert.strictEqual(afterEdit.body.content.parts[0].text, "First synthetic revision");

        // 2. Decision non-create mutation: PUT /api/v1/posts/:postId/tags (TagPost)
        const tagA = yield* call("POST", "/api/v1/tags", key, { name: "Alpha", colour: "teal" });
        const tagB = yield* call("POST", "/api/v1/tags", key, { name: "Beta", colour: "amber" });
        assert.strictEqual(tagA.status, 200);
        assert.strictEqual(tagB.status, 200);

        const tagHeaders = { ...key, "idempotency-key": "synthetic-tag-conflict-1" };
        const tagFirst = yield* call("PUT", `/api/v1/posts/${postId}/tags`, tagHeaders, {
          tagIds: [tagA.body.id],
        });
        assert.strictEqual(tagFirst.status, 200, JSON.stringify(tagFirst.body));
        assert.deepStrictEqual(tagFirst.body, { tagIds: [tagA.body.id] });

        // Identical retry succeeds idempotently.
        const tagReplay = yield* call("PUT", `/api/v1/posts/${postId}/tags`, tagHeaders, {
          tagIds: [tagA.body.id],
        });
        assert.strictEqual(tagReplay.status, 200);
        assert.deepStrictEqual(tagReplay.body, { tagIds: [tagA.body.id] });

        // Same key with DIFFERENT tagIds returns 409 and leaves tags unchanged.
        const tagConflict = yield* call("PUT", `/api/v1/posts/${postId}/tags`, tagHeaders, {
          tagIds: [tagB.body.id],
        });
        assert.strictEqual(tagConflict.status, 409, JSON.stringify(tagConflict.body));
        assert.deepInclude(tagConflict.body, {
          _tag: "IdempotencyKeyReused",
          code: "idempotency_key_reused",
        });

        const afterTags = yield* call("GET", `/api/v1/posts/${postId}/tags`, key);
        assert.strictEqual(afterTags.status, 200);
        assert.deepStrictEqual(afterTags.body, { tagIds: [tagA.body.id] });

        // 3. Decision non-create mutation: PATCH /api/v1/webhooks/:webhookId (UpdateEndpoint)
        const webhook = yield* call("POST", "/api/v1/webhooks", key, {
          url: "https://receiver.fake.invalid/idem/hook",
          eventTypes: ["post.published"],
          description: "Original description",
        });
        assert.strictEqual(webhook.status, 200, JSON.stringify(webhook.body));
        const webhookId: string = webhook.body.webhook.id;

        const patchHeaders = { ...key, "idempotency-key": "synthetic-webhook-patch-1" };
        const patchFirst = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, patchHeaders, {
          description: "First updated description",
        });
        assert.strictEqual(patchFirst.status, 200, JSON.stringify(patchFirst.body));
        assert.strictEqual(patchFirst.body.description, "First updated description");

        const patchReplay = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, patchHeaders, {
          description: "First updated description",
        });
        assert.strictEqual(patchReplay.status, 200);
        assert.strictEqual(patchReplay.body.description, "First updated description");

        const patchConflict = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, patchHeaders, {
          description: "Second conflicting description",
        });
        assert.strictEqual(patchConflict.status, 409, JSON.stringify(patchConflict.body));
        assert.deepInclude(patchConflict.body, {
          _tag: "IdempotencyKeyReused",
          code: "idempotency_key_reused",
        });

        const afterWebhook = yield* call("GET", `/api/v1/webhooks/${webhookId}`, key);
        assert.strictEqual(afterWebhook.status, 200);
        assert.strictEqual(afterWebhook.body.description, "First updated description");

        // 4. Query-string change on POST /api/v1/webhooks/:webhookId/test with same key -> 409
        const testHeaders = { ...key, "idempotency-key": "synthetic-webhook-test-1" };
        const testFirst = yield* call(
          "POST",
          `/api/v1/webhooks/${webhookId}/test?type=post.published`,
          testHeaders,
        );
        assert.strictEqual(testFirst.status, 200, JSON.stringify(testFirst.body));

        const testReplay = yield* call(
          "POST",
          `/api/v1/webhooks/${webhookId}/test?type=post.published`,
          testHeaders,
        );
        assert.strictEqual(testReplay.status, 200);
        assert.strictEqual(testReplay.body.eventId, testFirst.body.eventId);

        const testConflict = yield* call(
          "POST",
          `/api/v1/webhooks/${webhookId}/test?type=post.failed`,
          testHeaders,
        );
        assert.strictEqual(testConflict.status, 409, JSON.stringify(testConflict.body));
        assert.deepInclude(testConflict.body, {
          _tag: "IdempotencyKeyReused",
          code: "idempotency_key_reused",
        });

        // 5. A rejected first request does NOT poison the Idempotency-Key.
        const retryHeaders = { ...key, "idempotency-key": "synthetic-after-failure-1" };
        const rejected = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, retryHeaders, {});
        assert.strictEqual(rejected.status, 400);

        const succeeded = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, retryHeaders, {
          description: "Accepted after fixing empty body",
        });
        assert.strictEqual(succeeded.status, 200, JSON.stringify(succeeded.body));
        assert.strictEqual(succeeded.body.description, "Accepted after fixing empty body");
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
