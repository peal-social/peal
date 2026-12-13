import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Logger from "effect/Logger";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";
import { answering } from "../src/Docker/Answers.ts";
import { untracedExactPaths, untracedPathPrefixes } from "../src/Telemetry.ts";

// The Api's answers reach the collector, and the monitors "The Api fails requests"
// and "The server logs errors" read them. The bootstrap gives the server's
// fibers the process's OTLP logger, never the Api's start-up: a request
// keeps the loggers its fiber has, and adds one JSON line on stdout for
// `docker service logs`. A stand-in logger plays the collector's exporter.

const root = new URL("..", import.meta.url).pathname;

interface Line {
  readonly message: unknown;
  readonly annotations: Effect.Success<typeof References.CurrentLogAnnotations>;
}

const request = (url: string) => HttpServerRequest.fromWeb(new Request(url));

describe("the Api's answers", () => {
  it.effect(
    "are logged through the request's own loggers, the collector's among them, and on stdout",
    () =>
      Effect.gen(function* () {
        const exported: Array<Line> = [];
        const collector = Logger.make(({ message, fiber }) => {
          exported.push({ message, annotations: fiber.getRef(References.CurrentLogAnnotations) });
        });
        let loggers: ReadonlySet<Logger.Logger<unknown, unknown>> = new Set();
        const handler = Effect.gen(function* () {
          loggers = yield* Logger.CurrentLoggers;
          yield* Effect.logWarning("a handler's own line");

          return HttpServerResponse.empty({ status: 503 });
        });
        yield* answering(handler).pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            request("http://api.test/api/v1/posts?cursor=synthetic"),
          ),
          Effect.provideService(Logger.CurrentLoggers, new Set([collector])),
        );
        const answered = exported.find((line) => JSON.stringify(line.message).includes("answered"));
        assert.isDefined(answered);
        assert.strictEqual(answered?.annotations["http.status"], 503);
        assert.strictEqual(answered?.annotations["http.method"], "GET");
        assert.strictEqual(answered?.annotations["url.path"], "/api/v1/posts");
        assert.strictEqual(answered?.annotations["http.route"], "/api/v1/posts");
        assert.strictEqual(answered?.annotations["peal.surface"], "public_api");
        assert.isTrue(Predicate.isNumber(answered?.annotations["duration_ms"]));
        assert.isAtLeast(answered?.annotations["duration_ms"] as number, 0);
        assert.isTrue(
          exported.some((line) => JSON.stringify(line.message).includes("a handler's own line")),
        );
        assert.isTrue(loggers.has(collector));
        assert.isTrue(loggers.has(Logger.consoleJson));
      }),
  );

  it.effect("normalizes dynamic IDs and attaches active trace_id on answered lines", () =>
    Effect.gen(function* () {
      const exported: Array<Line> = [];
      const collector = Logger.make(({ message, fiber }) => {
        exported.push({ message, annotations: fiber.getRef(References.CurrentLogAnnotations) });
      });
      yield* HttpServerResponse.empty({ status: 200 }).pipe(
        Effect.succeed,
        answering,
        Effect.withSpan("test-request"),
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          request("http://api.test/api/rpc/publishing/w/ws_1f7abae8d4fc420e99c99744895f3b10"),
        ),
        Effect.provideService(Logger.CurrentLoggers, new Set([collector])),
      );
      const answered = exported.find((line) => JSON.stringify(line.message).includes("answered"));
      assert.isDefined(answered);
      assert.strictEqual(answered?.annotations["http.route"], "/api/rpc/publishing/w/:workspace");
      assert.strictEqual(answered?.annotations["url.path"], "/api/rpc/publishing/w/:workspace");
      assert.strictEqual(answered?.annotations["peal.surface"], "domain");
      assert.isTrue(Predicate.isString(answered?.annotations["trace_id"]));
    }),
  );

  it.effect("leave a short link's redirect and the probes unlogged and disable child tracing", () =>
    Effect.gen(function* () {
      const exported: Array<unknown> = [];
      const collector = Logger.make(({ message }) => {
        exported.push(message);
      });
      const untracedPaths = [
        ...untracedExactPaths,
        ...untracedPathPrefixes.map((prefix) => `${prefix}synthetic-secret-token`),
      ];
      const tracerStates: Array<boolean> = [];
      for (const path of untracedPaths) {
        yield* Effect.gen(function* () {
          const tracerEnabled = yield* References.TracerEnabled;
          tracerStates.push(tracerEnabled);

          return HttpServerResponse.empty({ status: 204 });
        }).pipe(
          answering,
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            request(`http://api.test${path}`),
          ),
          Effect.provideService(Logger.CurrentLoggers, new Set([collector])),
        );
      }
      assert.deepStrictEqual(exported, []);
      assert.deepStrictEqual(
        tracerStates,
        untracedPaths.map(() => false),
      );
    }),
  );

  it("are served by the Api through `answering`, which never swaps a request's loggers for the start-up's", () => {
    const api = readFileSync(join(root, "src/Docker/PealApi.ts"), "utf8");
    assert.include(api, "answering(fetch)");
    assert.notInclude(api, "Logger.CurrentLoggers");
  });
});
