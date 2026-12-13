import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import type { Actor } from "peal-domain-shared/Actor";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { idempotency } from "../src/Public/Domain.ts";
import {
  IdempotencyKeys,
  MemoryIdempotencyKeys,
  withIdempotencyGuard,
} from "../src/Public/Idempotency.ts";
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
  readonly headers: Readonly<globalThis.Record<string, string>>;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: globalThis.Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
      headers: response.headers,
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

const connected = (name: string, workspaceId: string, key: globalThis.Record<string, string>) =>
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
  it.effect(
    "derives commandId from workspace, operation, target and key without hashing the payload",
    () =>
      Effect.gen(function* () {
        const first = yield* idempotency("ws-1", "posts.edit", "k-1", { text: "first" }, "post-1");
        const second = yield* idempotency(
          "ws-1",
          "posts.edit",
          "k-1",
          { text: "second" },
          "post-1",
        );
        const otherPost = yield* idempotency(
          "ws-1",
          "posts.edit",
          "k-1",
          { text: "second" },
          "post-2",
        );
        assert.isDefined(first.commandId);
        assert.strictEqual(first.commandId, second.commandId);
        assert.notStrictEqual(first.commandId, otherPost.commandId);
      }),
  );

  it.effect(
    "produces distinct derived ids when reusing Idempotency-Key across different workflow, campaign, ad set, and template targets",
    () =>
      Effect.gen(function* () {
        const key = "shared-entity-key-1";
        const wfTestA = yield* idempotency("ws-1", "workflows.test", key, {}, "wf_a");
        const wfTestB = yield* idempotency("ws-1", "workflows.test", key, {}, "wf_b");
        const wfTestIdA = yield* wfTestA.idOf("execution");
        const wfTestIdB = yield* wfTestB.idOf("execution");
        assert.notStrictEqual(wfTestIdA, wfTestIdB);

        const wfTrigA = yield* idempotency("ws-1", "workflows.trigger", key, {}, "wf_a");
        const wfTrigB = yield* idempotency("ws-1", "workflows.trigger", key, {}, "wf_b");
        const wfTrigIdA = yield* wfTrigA.idOf("execution");
        const wfTrigIdB = yield* wfTrigB.idOf("execution");
        assert.notStrictEqual(wfTrigIdA, wfTrigIdB);

        const wfDupA = yield* idempotency("ws-1", "workflows.duplicate", key, {}, "wf_a");
        const wfDupB = yield* idempotency("ws-1", "workflows.duplicate", key, {}, "wf_b");
        const wfDupIdA = yield* wfDupA.idOf("workflow");
        const wfDupIdB = yield* wfDupB.idOf("workflow");
        assert.notStrictEqual(wfDupIdA, wfDupIdB);
        assert.notStrictEqual(wfDupA.commandId, wfDupB.commandId);

        const campA = yield* idempotency("ws-1", "ads.updateCampaign", key, {}, "cmp_a");
        const campB = yield* idempotency("ws-1", "ads.updateCampaign", key, {}, "cmp_b");
        const campUpdateIdA = yield* campA.idOf("campaign-update");
        const campUpdateIdB = yield* campB.idOf("campaign-update");
        assert.notStrictEqual(campUpdateIdA, campUpdateIdB);
        assert.notStrictEqual(campA.commandId, campB.commandId);

        const adSetA = yield* idempotency("ws-1", "ads.updateAdSet", key, {}, "as_a");
        const adSetB = yield* idempotency("ws-1", "ads.updateAdSet", key, {}, "as_b");
        const adSetUpdateIdA = yield* adSetA.idOf("adset-update");
        const adSetUpdateIdB = yield* adSetB.idOf("adset-update");
        assert.notStrictEqual(adSetUpdateIdA, adSetUpdateIdB);
        assert.notStrictEqual(adSetA.commandId, adSetB.commandId);

        const tplA = yield* idempotency(
          "ws-1",
          "automations.templates.install.0",
          key,
          {},
          "tpl_a",
        );
        const tplB = yield* idempotency(
          "ws-1",
          "automations.templates.install.0",
          key,
          {},
          "tpl_b",
        );
        const tplIdA = yield* tplA.idOf("t0");
        const tplIdB = yield* tplB.idOf("t0");
        assert.notStrictEqual(tplIdA, tplIdB);
        assert.notStrictEqual(tplA.commandId, tplB.commandId);
      }),
  );

  it.effect(
    "keeps the payload guard when the first request fails 5xx while the same one, sent meanwhile, is refused as in flight",
    () =>
      Effect.gen(function* () {
        const store = yield* IdempotencyKeys;
        const actor: Actor = {
          _tag: "Member",
          userId: UserId.make("usr-idem-race"),
          workspaceId: WorkspaceId.make("ws-idem-race"),
          permissions: ["post:create"],
          via: { _tag: "ApiKey", keyId: "key-idem-race" },
        };
        const postsRoute = {
          method: "POST",
          path: "/api/v1/posts",
          params: {},
          rule: undefined,
        } as const;
        const makeReq = <T>(body: T) =>
          HttpServerRequest.fromWeb(
            new Request("http://localhost/api/v1/posts", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "idempotency-key": "race-key-1",
              },
              body: JSON.stringify(body),
            }),
          );
        let runs = 0;
        const counted = (status: number) =>
          Effect.sync(() => {
            runs += 1;
            return HttpServerResponse.jsonUnsafe({ run: runs }, { status });
          });

        const reqAClaimed = yield* Deferred.make<void>();
        const releaseReqA = yield* Deferred.make<void>();

        // Req A claims the slot, and fails 500 once released.
        const fiberA = yield* Effect.forkChild(
          withIdempotencyGuard(
            store,
            actor,
            makeReq({ text: "payload-1" }),
            postsRoute,
            Effect.gen(function* () {
              runs += 1;
              yield* Deferred.succeed(reqAClaimed, undefined);
              yield* Deferred.await(releaseReqA);

              return HttpServerResponse.jsonUnsafe({ error: "transient" }, { status: 500 });
            }),
          ),
        );
        yield* Deferred.await(reqAClaimed);

        // The identical Req B, while Req A runs, is refused as in flight, and does not run.
        const resB = yield* withIdempotencyGuard(
          store,
          actor,
          makeReq({ text: "payload-1" }),
          postsRoute,
          counted(200),
        );
        assert.strictEqual(resB.status, 409);
        assert.strictEqual(resB.headers["retry-after"], "2");
        assert.strictEqual(runs, 1);

        // A conflicting payload meanwhile MUST get 409 IdempotencyKeyReused.
        const midFlightConflict = yield* withIdempotencyGuard(
          store,
          actor,
          makeReq({ text: "payload-2" }),
          postsRoute,
          counted(200),
        );
        assert.strictEqual(midFlightConflict.status, 409);
        assert.include(
          new TextDecoder().decode(
            midFlightConflict.body._tag === "Uint8Array" ? midFlightConflict.body.body : undefined,
          ),
          "IdempotencyKeyReused",
        );

        yield* Deferred.succeed(releaseReqA, undefined);
        const resA = yield* Fiber.join(fiberA);
        assert.strictEqual(resA.status, 500);

        // Req A failed, so the key is free: Req B, sent again, runs and succeeds.
        const resBAgain = yield* withIdempotencyGuard(
          store,
          actor,
          makeReq({ text: "payload-1" }),
          postsRoute,
          counted(200),
        );
        assert.strictEqual(resBAgain.status, 200);
        assert.strictEqual(runs, 2);

        // After Req B succeeds 200, a conflicting payload MUST STILL get 409.
        const postCommitConflict = yield* withIdempotencyGuard(
          store,
          actor,
          makeReq({ text: "payload-2" }),
          postsRoute,
          counted(200),
        );
        assert.strictEqual(postCommitConflict.status, 409);
        assert.strictEqual(runs, 2);
      }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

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
        assert.strictEqual(editReplay.headers["peal-idempotent-replay"], "true");
        assert.deepStrictEqual(editReplay.body, editFirst.body);
        assert.isUndefined(editFirst.headers["peal-idempotent-replay"]);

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
        assert.strictEqual(tagReplay.headers["peal-idempotent-replay"], "true");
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

        // Creating an endpoint under a key gives its secret once: sent again, it runs again and is refused.
        const createHeaders = { ...key, "idempotency-key": "synthetic-webhook-create-1" };
        const createBody = {
          url: "https://receiver.fake.invalid/idem/keyed",
          eventTypes: ["post.published"],
        };
        const created1 = yield* call("POST", "/api/v1/webhooks", createHeaders, createBody);
        assert.strictEqual(created1.status, 200, JSON.stringify(created1.body));
        assert.isString(created1.body.secret);
        const created2 = yield* call("POST", "/api/v1/webhooks", createHeaders, createBody);
        assert.isUndefined(created2.headers["peal-idempotent-replay"]);
        assert.strictEqual(created2.status, 409, JSON.stringify(created2.body));
        assert.strictEqual(created2.body._tag, "WebhookAlreadyCreated");
        assert.notInclude(JSON.stringify(created2.body), created1.body.secret);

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
        assert.strictEqual(patchReplay.headers["peal-idempotent-replay"], "true");
        assert.deepStrictEqual(patchReplay.body, patchFirst.body);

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
        assert.strictEqual(testReplay.headers["peal-idempotent-replay"], "true");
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

        // 6. Unknown `"dryRun": true` or `"validateOnly": true` on a normal mutating endpoint
        //    (e.g. POST /api/v1/posts) MUST NOT bypass 409 IdempotencyKeyReused!
        const dryRunHeaders = { ...key, "idempotency-key": "synthetic-dryrun-bypass-1" };
        const dryRunFirst = yield* call("POST", "/api/v1/posts", dryRunHeaders, {
          ...draft(accountId, "First post with bogus dryRun"),
          dryRun: true,
        });
        assert.strictEqual(dryRunFirst.status, 200, JSON.stringify(dryRunFirst.body));

        const dryRunConflict = yield* call("POST", "/api/v1/posts", dryRunHeaders, {
          ...draft(accountId, "Second conflicting post with bogus dryRun"),
          dryRun: true,
        });
        assert.strictEqual(dryRunConflict.status, 409, JSON.stringify(dryRunConflict.body));
        assert.deepInclude(dryRunConflict.body, {
          _tag: "IdempotencyKeyReused",
          code: "idempotency_key_reused",
        });

        const validateOnlyHeaders = {
          ...key,
          "idempotency-key": "synthetic-validateonly-bypass-1",
        };
        const validateFirst = yield* call("POST", "/api/v1/posts", validateOnlyHeaders, {
          ...draft(accountId, "First post with bogus validateOnly"),
          validateOnly: true,
        });
        assert.strictEqual(validateFirst.status, 200, JSON.stringify(validateFirst.body));

        const validateConflict = yield* call("POST", "/api/v1/posts", validateOnlyHeaders, {
          ...draft(accountId, "Second conflicting post with bogus validateOnly"),
          validateOnly: true,
        });
        assert.strictEqual(validateConflict.status, 409, JSON.stringify(validateConflict.body));
        assert.deepInclude(validateConflict.body, {
          _tag: "IdempotencyKeyReused",
          code: "idempotency_key_reused",
        });
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "keeps one record and one rule per route, whatever spelling of its path the router takes",
    () =>
      Effect.gen(function* () {
        const owner = yield* signUp("spelling");
        const workspaceId = WorkspaceId.make("ws-idem-spelling");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic idempotency workspace", slug: slugOf("idem-spelling") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const key = { authorization: `Bearer ${yield* secretOf(owner, workspaceId, permissions)}` };
        const endpoint = {
          url: "https://receiver.fake.invalid/spelling",
          eventTypes: ["post.published"],
        };

        // A webhook's creation keeps no answer, its signing secret in it, under any spelling.
        let webhookId = "";
        for (const [index, path] of [
          "/api/v1//webhooks",
          "/api/v1/Webhooks",
          "/api/v1/%77ebhooks",
          "/API/V1/WEBHOOKS",
        ].entries()) {
          const keyed = { ...key, "idempotency-key": `spelling-create-${String(index)}` };
          const created = yield* call("POST", path, keyed, endpoint);
          assert.strictEqual(created.status, 200, `${path} ${JSON.stringify(created.body)}`);
          webhookId = created.body.webhook.id;
          const again = yield* call("POST", path, keyed, endpoint);
          assert.strictEqual(again.status, 409, path);
          assert.strictEqual(again.body._tag, "WebhookAlreadyCreated", path);
          assert.isUndefined(again.headers["peal-idempotent-replay"], path);
        }

        // A rotation under one key rotates each time.
        const rotateOnce = { ...key, "idempotency-key": "spelling-rotate" };
        const rotatePath = `/api/v1/Webhooks/${webhookId}/Rotate-Secret`;
        const rotated = yield* call("POST", rotatePath, rotateOnce);
        const rotatedAgain = yield* call("POST", rotatePath, rotateOnce);
        assert.strictEqual(rotated.status, 200, JSON.stringify(rotated.body));
        assert.strictEqual(rotatedAgain.status, 200, JSON.stringify(rotatedAgain.body));
        assert.notStrictEqual(rotatedAgain.body.secret, rotated.body.secret);

        // One key sent through two spellings of one route: one record, the first answer back.
        const describeOnce = { ...key, "idempotency-key": "spelling-describe" };
        const described = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, describeOnce, {
          description: "Spelled once",
        });
        assert.strictEqual(described.status, 200, JSON.stringify(described.body));
        const respelled = yield* call("PATCH", `/api/v1//Webhooks/${webhookId}`, describeOnce, {
          description: "Spelled once",
        });
        assert.strictEqual(respelled.status, 200, JSON.stringify(respelled.body));
        assert.strictEqual(respelled.headers["peal-idempotent-replay"], "true");

        // A browser session's write needs a trusted origin, replayed or not.
        const session: globalThis.Record<string, string> = {
          ...browser(owner, workspaceId),
          "idempotency-key": "spelling-session",
        };
        const byBrowser = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, session, {
          description: "From the browser",
        });
        assert.strictEqual(byBrowser.status, 200, JSON.stringify(byBrowser.body));
        const noOrigin = Record.remove(session, "origin");
        const withoutOrigin = yield* call("PATCH", `/api/v1/webhooks/${webhookId}`, noOrigin, {
          description: "From the browser",
        });
        assert.strictEqual(withoutOrigin.status, 401, JSON.stringify(withoutOrigin.body));
        assert.isUndefined(withoutOrigin.headers["peal-idempotent-replay"]);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
