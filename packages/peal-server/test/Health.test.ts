import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  HealthRoutes,
  healthPath,
  MemoryReadiness,
  PostgresReadiness,
  Readiness,
  readyPath,
} from "../src/Health.ts";
import { isUntraced } from "../src/Telemetry.ts";
import { databaseMissing, databaseUrl } from "./stores/support.ts";

// The probes, served alone on a real HTTP server: unauthenticated, and
// saying nothing but 204 or 503.

const served = (readiness: Layer.Layer<Readiness>) =>
  HttpRouter.serve(HealthRoutes.pipe(Layer.provide(readiness))).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
  );

const get = (path: string) =>
  HttpClient.execute(HttpClientRequest.get(path)).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({ status: response.status, text })),
    ),
  );

const answers = (readiness: Layer.Layer<Readiness>) =>
  Effect.all([get(healthPath), get(readyPath)], { concurrency: 1 }).pipe(
    Effect.provide(served(readiness)),
  );

describe("the probes", () => {
  it.live("answer 204 when the server is ready, without a credential", () =>
    Effect.gen(function* () {
      const [health, ready] = yield* answers(MemoryReadiness);
      assert.deepStrictEqual(health, { status: 204, text: "" });
      assert.deepStrictEqual(ready, { status: 204, text: "" });
    }),
  );

  it.live(
    "readiness answers 503 and nothing more when the server is not ready; health still answers",
    () =>
      Effect.gen(function* () {
        const [health, ready] = yield* answers(
          Layer.succeed(Readiness, Readiness.of({ ready: Effect.succeed(false) })),
        );
        assert.strictEqual(health.status, 204);
        assert.deepStrictEqual(ready, { status: 503, text: "not ready" });
      }),
  );

  it.live("a database nobody answers at is not ready, within the check's time", () =>
    Effect.gen(function* () {
      const nowhere = PostgresReadiness(
        Effect.succeed(Redacted.make("postgres://synthetic:synthetic@127.0.0.1:9/none")),
        {
          runners: false,
        },
      );
      const [, ready] = yield* answers(nowhere);
      assert.strictEqual(ready.status, 503);
    }),
  );

  it("are left out of request logs and traces, a query included", () => {
    assert.isTrue(isUntraced(healthPath));
    assert.isTrue(isUntraced(readyPath));
    assert.isTrue(isUntraced(`${readyPath}?probe=1`));
    assert.isTrue(isUntraced("/l/Abc1234"));
    assert.isTrue(isUntraced("/api/l/Abc1234"));
    assert.isFalse(isUntraced("/api/v1/posts"));
    assert.isFalse(isUntraced("/api/readiness"));
  });
});

describe.skipIf(databaseUrl === "")(
  `the readiness on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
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

    it.live(
      "on the cluster, counts only a runner whose heartbeat is recent: a stopped one stays marked healthy",
      () =>
        Effect.gen(function* () {
          // Effect Cluster's own table, as its Postgres storage makes it; a runner
          // that stops (killed, scaled away, replaced) keeps its row and its
          // `healthy` flag until another registers at its address.
          const db = yield* Drizzle.Postgres(url);
          const address = `synthetic-readiness-${Date.now()}:34431`;
          yield* db.execute(sql`CREATE TABLE IF NOT EXISTS cluster_runners (
        address VARCHAR(255) PRIMARY KEY, runner TEXT NOT NULL,
        healthy BOOLEAN NOT NULL DEFAULT TRUE, last_heartbeat TIMESTAMP NOT NULL DEFAULT NOW())`);
          const stale = Effect.acquireRelease(
            db.execute(sql`INSERT INTO cluster_runners (address, runner, healthy, last_heartbeat)
          VALUES (${address}, 'synthetic', true, NOW() - INTERVAL '5 minutes')`),
            () =>
              db
                .execute(sql`DELETE FROM cluster_runners WHERE address = ${address}`)
                .pipe(Effect.orDie),
          );
          yield* stale;
          const [, before] = yield* answers(PostgresReadiness(url, { runners: true }));
          assert.strictEqual(before.status, 503);
          yield* db.execute(
            sql`UPDATE cluster_runners SET last_heartbeat = NOW() WHERE address = ${address}`,
          );
          const [, after] = yield* answers(PostgresReadiness(url, { runners: true }));
          assert.strictEqual(after.status, 204);
        }).pipe(Effect.scoped),
    );
  },
);
