import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { type Actor, member } from "peal-domain-shared/Actor";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { follow } from "../src/ShortLinks/Follow.ts";
import { create } from "../src/ShortLinks/Create.ts";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { headersFor } from "../src/Session.ts";
import { channel, code1, destination, post, target, ws } from "./fixtures.ts";
import { base, eventually, human, ports } from "./support.ts";

// Every route of the server on a real HTTP server, over fresh models in
// memory per test; the test's own code reaches `create` and `follow` through
// the same long-lived clients the routes use.
const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([code1]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, actor?: Actor) =>
  (actor === undefined ? request : HttpClientRequest.setHeaders(request, headersFor(actor))).pipe(
    HttpClient.execute,
    Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))),
  );

const admin = member(ws, ["post:read", "organization:update", "analytics:read", "audit-logs:read"]);
const viewer = member(ws, ["post:read"]);

describe("the public API, in the contract's shapes", () => {
  it.live("reads and sets the default, refusing a member without organization:update", () =>
    Effect.gen(function* () {
      const before = yield* call(HttpClientRequest.get("/api/v1/links/status"), viewer);
      assert.deepStrictEqual(before, {
        status: 200,
        body: { available: true, base: base.href, byDefault: false, shortLength: base.href.length + 7 },
      });
      const refused = yield* call(
        HttpClientRequest.put("/api/v1/links/settings").pipe(HttpClientRequest.bodyJsonUnsafe({ byDefault: true })),
        viewer,
      );
      assert.strictEqual(refused.status, 403);
      assert.deepInclude(refused.body, {
        _tag: "Forbidden",
        reason: "missingPermission",
        permission: "organization:update",
      });
      const set = yield* call(
        HttpClientRequest.put("/api/v1/links/settings").pipe(HttpClientRequest.bodyJsonUnsafe({ byDefault: true })),
        admin,
      );
      assert.deepInclude(set, { status: 200 });
      const after = yield* call(HttpClientRequest.get("/api/v1/links/status"), viewer);
      assert.deepInclude(after.body as object, { byDefault: true });
      const anonymous = yield* call(HttpClientRequest.get("/api/v1/links/status"));
      assert.strictEqual(anonymous.status, 401);
    }).pipe(Effect.provide(served())),
  );

  it.live("lists the links with their clicks, and answers one with its days", () =>
    Effect.gen(function* () {
      yield* create({ channelId: channel, destinations: [destination], part: 0, postId: post, targetId: target, workspaceId: ws });
      yield* follow(code1, human);
      const today = calendarDayOf(yield* DateTime.now);
      const list = yield* eventually(
        call(HttpClientRequest.get("/api/v1/links"), admin),
        ({ body }) => (body as { items?: ReadonlyArray<{ clicks: number }> }).items?.[0]?.clicks === 1,
      );
      assert.strictEqual(list.status, 200);
      assert.deepInclude(list.body as object, { nextCursor: null });
      assert.deepInclude((list.body as { items: ReadonlyArray<object> }).items[0], {
        code: code1,
        clicks: 1,
        destination,
        shortUrl: `${base.href}${code1}`,
        disabled: false,
      });
      assert.deepInclude((list.body as { period: object }).period, { to: today });

      const one = yield* call(HttpClientRequest.get(`/api/v1/links/${code1}?from=${today}&to=${today}`), admin);
      assert.strictEqual(one.status, 200);
      assert.deepStrictEqual((one.body as { days: unknown }).days, [{ clicks: 1, day: today }]);

      const badRange = yield* call(HttpClientRequest.get("/api/v1/links?from=2026-11-20&to=2026-11-19"), admin);
      assert.strictEqual(badRange.status, 400);
      assert.deepInclude(badRange.body as object, { _tag: "InvalidDateRange" });
      const missing = yield* call(HttpClientRequest.get("/api/v1/links/Zzz0000"), admin);
      assert.strictEqual(missing.status, 404);
      const stranger = yield* call(HttpClientRequest.get(`/api/v1/links/${code1}`), member("ws-2", ["analytics:read"]));
      assert.strictEqual(stranger.status, 404);
    }).pipe(Effect.provide(served())),
  );
});
