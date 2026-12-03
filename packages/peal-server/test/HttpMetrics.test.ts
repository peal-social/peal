import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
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

  it.effect("records status 500 on unhandled handler failures", () =>
    Effect.gen(function* () {
      const attrs = {
        "http.request.method": "POST",
        "http.route": "/api/rpc/publishing/w/:workspace",
        "http.response.status_code": "500",
        "peal.surface": "domain",
      } as const;
      const before = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;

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
          Effect.provideService(Logger.CurrentLoggers, new Set()),
        ),
      );

      const after = (yield* Metric.value(Metric.withAttributes(httpRequests, attrs))).count;
      assert.strictEqual(after - before, 1);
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
