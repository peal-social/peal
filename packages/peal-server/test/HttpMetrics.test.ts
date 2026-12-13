import { assert, describe, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as References from "effect/References";
import { answering } from "../src/Docker/Answers.ts";
import { boundHttpMethod, httpRequestDuration, httpRequests } from "../src/HttpMetrics.ts";

const request = (url: string, method = "GET") =>
  HttpServerRequest.fromWeb(new Request(url, { method }));

describe("HTTP RED metrics", () => {
  it("bounds non-standard HTTP methods to OTHER", () => {
    assert.strictEqual(boundHttpMethod("get"), "GET");
    assert.strictEqual(boundHttpMethod("POST"), "POST");
    assert.strictEqual(boundHttpMethod("PROPFIND"), "OTHER");
    assert.strictEqual(boundHttpMethod("CUSTOM_VERB"), "OTHER");
  });

  it.effect("records bounded RED counter and duration histogram on answered requests", () =>
    Effect.gen(function* () {
      const attrs = {
        "http.request.method": "GET",
        "http.route": "/api/v1/posts/:id",
        "http.response.status_code": "200",
        "peal.surface": "public_api",
      } as const;
      const beforeCount = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;
      const beforeHist = (yield* Metric.value(Metric.withAttributes(httpRequestDuration, attrs)))
        .count;

      yield* HttpServerResponse.empty({ status: 200 }).pipe(
        Effect.succeed,
        answering,
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          request("http://api.test/api/v1/posts/post_01JABC1234567890?secret=drop"),
        ),
        Effect.provideService(Logger.CurrentLoggers, new Set()),
      );

      const afterCount = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;
      const afterHist = (yield* Metric.value(Metric.withAttributes(httpRequestDuration, attrs)))
        .count;
      assert.strictEqual(afterCount - beforeCount, 1);
      assert.strictEqual(afterHist - beforeHist, 1);
    }),
  );

  it.effect("records status 500 and logs answered on unhandled handler defects", () =>
    Effect.gen(function* () {
      const attrs = {
        "http.request.method": "POST",
        "http.route": "/api/rpc/publishing/w/:workspace",
        "http.response.status_code": "500",
        "peal.surface": "domain",
      } as const;
      const before = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;
      const logged: Array<Effect.Success<typeof References.CurrentLogAnnotations>> = [];
      const collector = Logger.make(({ message, fiber }) => {
        if (JSON.stringify(message).includes("answered")) {
          logged.push(fiber.getRef(References.CurrentLogAnnotations));
        }
      });

      yield* Effect.exit(
        Effect.die(new Error("boom")).pipe(
          answering,
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            request(
              "http://api.test/api/rpc/publishing/w/ws_1f7abae8d4fc420e99c99744895f3b10",
              "POST",
            ),
          ),
          Effect.provideService(Logger.CurrentLoggers, new Set([collector])),
        ),
      );

      const after = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;
      assert.strictEqual(after - before, 1);
      assert.strictEqual(logged.at(-1)?.["http.status"], 500);
    }),
  );

  it.effect("records 404 (not 500) on RouteNotFound and logs answered", () =>
    Effect.gen(function* () {
      const req = request("http://api.test/api/missing-route", "GET");
      const attrs404 = {
        "http.request.method": "GET",
        "http.route": "/api/missing-route",
        "http.response.status_code": "404",
        "peal.surface": "internal",
      } as const;
      const attrs500 = { ...attrs404, "http.response.status_code": "500" } as const;
      const before404 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs404))).count;
      const before500 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs500))).count;
      const logged: Array<Effect.Success<typeof References.CurrentLogAnnotations>> = [];
      const collector = Logger.make(({ message, fiber }) => {
        if (JSON.stringify(message).includes("answered")) {
          logged.push(fiber.getRef(References.CurrentLogAnnotations));
        }
      });

      const routeNotFound = new HttpServerError.HttpServerError({
        reason: new HttpServerError.RouteNotFound({ request: req }),
      });
      yield* Effect.fail(routeNotFound).pipe(
        answering,
        Effect.provideService(HttpServerRequest.HttpServerRequest, req),
        Effect.provideService(Logger.CurrentLoggers, new Set([collector])),
        Effect.exit,
      );

      const after404 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs404))).count;
      const after500 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs500))).count;
      assert.strictEqual(after404 - before404, 1);
      assert.strictEqual(after500 - before500, 0);
      assert.strictEqual(logged.at(-1)?.["http.status"], 404);
    }),
  );

  it.effect("records 499 (not 500) on client-aborted requests and logs answered", () =>
    Effect.gen(function* () {
      const req = request("http://api.test/rpc/access", "POST");
      const attrs499 = {
        "http.request.method": "POST",
        "http.route": "/rpc/access",
        "http.response.status_code": "499",
        "peal.surface": "domain",
      } as const;
      const attrs500 = { ...attrs499, "http.response.status_code": "500" } as const;
      const before499 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs499))).count;
      const before500 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs500))).count;
      const logged: Array<Effect.Success<typeof References.CurrentLogAnnotations>> = [];
      const collector = Logger.make(({ message, fiber }) => {
        if (JSON.stringify(message).includes("answered")) {
          logged.push(fiber.getRef(References.CurrentLogAnnotations));
        }
      });

      const clientAbort = Cause.annotate(Cause.interrupt(), HttpServerError.ClientAbort.annotation);
      yield* clientAbort.pipe(
        Effect.failCause,
        answering,
        Effect.provideService(HttpServerRequest.HttpServerRequest, req),
        Effect.provideService(Logger.CurrentLoggers, new Set([collector])),
        Effect.exit,
      );

      const after499 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs499))).count;
      const after500 = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs500))).count;
      assert.strictEqual(after499 - before499, 1);
      assert.strictEqual(after500 - before500, 0);
      assert.strictEqual(logged.at(-1)?.["http.status"], 499);
    }),
  );

  it.effect("keeps untraced paths dark in RED metrics", () =>
    Effect.gen(function* () {
      const attrs = {
        "http.request.method": "GET",
        "http.route": "/api/l/:code",
        "http.response.status_code": "302",
        "peal.surface": "internal",
      } as const;
      const before = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;

      yield* HttpServerResponse.empty({ status: 302 }).pipe(
        Effect.succeed,
        answering,
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          request("http://api.test/api/l/0000000"),
        ),
        Effect.provideService(Logger.CurrentLoggers, new Set()),
      );

      const after = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;
      assert.strictEqual(after - before, 0);
    }),
  );
});
