import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { maxEndpoints } from "peal-domain-webhooks/Limits";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// The routes that draw an endpoint's secret answer their refusals as the
// public API does: each rejection's declared status, and the envelope
// (`_tag`, `code`, `message`, `requestId`) with its own fields beside.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

interface WebhookRouteBody {
  readonly _tag?: string;
  readonly code?: string;
  readonly message?: string;
  readonly requestId?: string | undefined;
  readonly problem?: string;
  readonly permission?: string;
  readonly reason?: string;
  readonly allowed?: number;
  readonly issues?: ReadonlyArray<{ readonly path: ReadonlyArray<string | number> }>;
}

const call = <T>(
  method: "POST" | "PATCH",
  path: string,
  headers: Record<string, string>,
  body: T,
) =>
  HttpClientRequest.make(method)(path).pipe(
    HttpClientRequest.setHeaders(headers),
    HttpClientRequest.bodyJsonUnsafe(body),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.json, (json) => ({
        status: response.status,
        requestId: response.headers["x-request-id"],
        body: json as WebhookRouteBody,
      })),
    ),
  );

const workspace = "ws-webhook-routes";
const creation = (url: string) => ({ url, eventTypes: ["post.published"] });

describe("the webhook endpoint routes", () => {
  it.live("answer each refusal with its declared status, in the API's envelope", () =>
    Effect.gen(function* () {
      const owner = yield* openWorkspace(workspace);
      const manager = yield* keyOf(owner, workspace, ["webhooks:read", "webhooks:manage"]);
      const reader = yield* keyOf(owner, workspace, ["webhooks:read"]);

      // No credential.
      const anonymous = yield* call(
        "POST",
        "/api/webhooks/endpoints",
        {},
        creation("https://receiver.fake.invalid/hooks"),
      );
      assert.strictEqual(anonymous.status, 401);
      assert.deepInclude(anonymous.body, {
        _tag: "Unauthenticated",
        code: "unauthenticated",
        requestId: anonymous.requestId,
      });
      assert.isString(anonymous.body.message);

      // A body the route cannot read: what was wrong, and where.
      const unread = yield* call("POST", "/api/webhooks/endpoints", manager, {
        eventTypes: ["post.published"],
      });
      assert.strictEqual(unread.status, 400);
      assert.deepInclude(unread.body, {
        _tag: "InvalidRequest",
        code: "invalid_request",
        requestId: unread.requestId,
      });
      assert.isAbove(unread.body.issues?.length ?? 0, 0);
      assert.strictEqual(unread.body.issues?.[0]?.path[0], "body");

      // A rejection of the model, with the key's own workspace: no Peal-Workspace needed.
      const plain = yield* call(
        "POST",
        "/api/webhooks/endpoints",
        manager,
        creation("http://receiver.fake.invalid/hooks"),
      );
      assert.strictEqual(plain.status, 422);
      assert.deepInclude(plain.body, {
        _tag: "InvalidUrl",
        code: "invalid_url",
        problem: "notHttps",
        requestId: plain.requestId,
      });
      assert.include(plain.body.message ?? "", "HTTPS");

      // A missing permission, as the API words it.
      const refused = yield* call(
        "POST",
        "/api/webhooks/endpoints",
        reader,
        creation("https://receiver.fake.invalid/hooks"),
      );
      assert.strictEqual(refused.status, 403);
      assert.deepInclude(refused.body, {
        _tag: "Forbidden",
        code: "forbidden",
        permission: "webhooks:manage",
        reason: "missingPermission",
      });

      // An endpoint the workspace does not have.
      const missing = yield* call(
        "PATCH",
        "/api/webhooks/endpoints/ep-synthetic-missing",
        manager,
        { description: "synthetic" },
      );
      assert.strictEqual(missing.status, 404);
      assert.deepInclude(missing.body, { _tag: "EndpointNotFound", code: "endpoint_not_found" });

      // As many endpoints as a workspace may have, then one more: a state, 409.
      for (let n = 0; n < maxEndpoints; n++) {
        const made = yield* call(
          "POST",
          "/api/webhooks/endpoints",
          manager,
          creation(`https://receiver.fake.invalid/hooks/${n}`),
        );
        assert.strictEqual(made.status, 201, JSON.stringify(made.body));
      }
      const tooMany = yield* call(
        "POST",
        "/api/webhooks/endpoints",
        manager,
        creation("https://receiver.fake.invalid/hooks/more"),
      );
      assert.strictEqual(tooMany.status, 409);
      assert.deepInclude(tooMany.body, {
        _tag: "TooManyEndpoints",
        code: "too_many_endpoints",
        allowed: maxEndpoints,
      });
    }).pipe(Effect.provide(served())),
  );
});
