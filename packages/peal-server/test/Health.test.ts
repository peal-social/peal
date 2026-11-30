import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { HealthRoutes, healthPath, MemoryReadiness, PostgresReadiness, Readiness, readyPath } from "../src/Health.ts";
import { isUntraced } from "../src/Telemetry.ts";
import { databaseMissing, databaseUrl } from "./stores/support.ts";

// The probes, served alone on a real HTTP server: unauthenticated, and
// saying nothing but 204 or 503.

const served = (readiness: Layer.Layer<Readiness>) =>
  HttpRouter.serve(HealthRoutes.pipe(Layer.provide(readiness))).pipe(Layer.provideMerge(NodeHttpServer.layerTest));

const get = (path: string) =>
  HttpClient.execute(HttpClientRequest.get(path)).pipe(
    Effect.flatMap((response) => Effect.map(response.text, (text) => ({ status: response.status, text }))),
  );

const answers = (readiness: Layer.Layer<Readiness>) =>
  Effect.all([get(healthPath), get(readyPath)]).pipe(Effect.provide(served(readiness)));

describe("the probes", () => {
  it.live("answer 204 when the server is ready, without a credential", () =>
    Effect.gen(function* () {
      const [health, ready] = yield* answers(MemoryReadiness);
      assert.deepStrictEqual(health, { status: 204, text: "" });
      assert.deepStrictEqual(ready, { status: 204, text: "" });
    }),
  );

  it.live("readiness answers 503 and nothing more when the server is not ready; health still answers", () =>
    Effect.gen(function* () {
      const [health, ready] = yield* answers(Layer.succeed(Readiness, Readiness.of({ ready: Effect.succeed(false) })));
      assert.strictEqual(health.status, 204);
      assert.deepStrictEqual(ready, { status: 503, text: "not ready" });
    }),
  );

  it.live("a database nobody answers at is not ready, within the check's time", () =>
    Effect.gen(function* () {
      const nowhere = PostgresReadiness(Effect.succeed(Redacted.make("postgres://synthetic:synthetic@127.0.0.1:9/none")), {
        runners: false,
      });
      const [, ready] = yield* answers(nowhere);
      assert.strictEqual(ready.status, 503);
    }),
  );

  it("are left out of request logs and traces, a query included", () => {
    assert.isTrue(isUntraced(healthPath));
    assert.isTrue(isUntraced(readyPath));
    assert.isTrue(isUntraced(`${readyPath}?probe=1`));
    assert.isTrue(isUntraced("/l/Abc1234"));
    assert.isFalse(isUntraced("/api/v1/posts"));
    assert.isFalse(isUntraced("/api/readiness"));
  });
});

describe.skipIf(databaseUrl === "")(`the readiness on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`, () => {
  const url = Effect.succeed(Redacted.make(databaseUrl));

  it.live("is ready when the database answers", () =>
    Effect.gen(function* () {
      const [, ready] = yield* answers(PostgresReadiness(url, { runners: false }));
      assert.deepStrictEqual(ready, { status: 204, text: "" });
    }),
  );

  it.live("on the cluster, is not ready while no runner is registered", () =>
    Effect.gen(function* () {
      // The test database has no cluster: no runners table, or no healthy runner in it.
      const [, ready] = yield* answers(PostgresReadiness(url, { runners: true }));
      assert.strictEqual(ready.status, 503);
    }),
  );
});
