import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import { type Actor, member } from "../src/Actor.ts";
import { calendarDayOf } from "../src/Clicks/clickRange.ts";
import { follow } from "../server/follow.ts";
import { issue } from "../server/issue.ts";
import { PublicApi, PublicApiLive } from "../server/PublicApi.ts";
import { headersFor } from "../server/Session.ts";
import { channel, code1, destination, post, target, ws } from "./fixtures.ts";
import { base, eventually, human, world } from "./support.ts";

// The contract-style API on a real HTTP server, over a fresh in-memory model per test.
const served = () =>
  Layer.unwrap(
    Effect.map(
      HttpRouter.toHttpEffect(
        HttpApiBuilder.layer(PublicApi).pipe(
          Layer.provide(PublicApiLive),
          Layer.provide([HttpPlatform.layer, Etag.layer]),
        ),
      ),
      (app) => HttpServer.serve()(app),
    ),
  ).pipe(Layer.provideMerge(NodeHttpServer.layerTest), Layer.provideMerge(world([code1])));

const call = (request: HttpClientRequest.HttpClientRequest, actor?: Actor) =>
  (actor === undefined ? request : HttpClientRequest.setHeaders(request, headersFor(actor))).pipe(
    HttpClient.execute,
    Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))),
  );

const admin = member(ws, ["post:read", "organization:update", "analytics:read"]);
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
      yield* issue({ channelId: channel, destinations: [destination], part: 0, postId: post, targetId: target, workspaceId: ws });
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
