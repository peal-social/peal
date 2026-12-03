import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { ports } from "./support.ts";

// `GET /api/v1/analytics/export`, as the contract declares it.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

const get = (path: string, headers: Record<string, string>) =>
  HttpClientRequest.get(path).pipe(
    HttpClientRequest.setHeaders(headers),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({
        status: response.status,
        headers: response.headers,
        text,
      })),
    ),
  );

const workspace = "ws-analytics-export";

describe("the analytics export", () => {
  it.live(
    "answers a file, in the format asked, and refuses what the contract refuses, in the envelope",
    () =>
      Effect.gen(function* () {
        const owner = yield* openWorkspace(workspace);
        const reader = yield* keyOf(owner, workspace, ["analytics:read"]);
        const other = yield* keyOf(owner, workspace, ["post:read"]);

        const csv = yield* get(
          "/api/v1/analytics/export?kind=days&format=csv&from=2026-11-01&to=2026-11-30",
          reader,
        );
        assert.strictEqual(csv.status, 200, csv.text);
        assert.include(csv.headers["content-type"], "text/csv");
        assert.include(
          csv.headers["content-disposition"],
          'filename="analytics-days-2026-11-01-2026-11-30.csv"',
        );
        assert.isTrue(
          csv.text.startsWith('"date","socialAccountId","platform"'),
          JSON.stringify(csv.text.slice(0, 80)),
        );

        const lines = yield* get(
          "/api/v1/analytics/export?kind=posts&format=ndjson&from=2026-11-01&to=2026-11-30",
          reader,
        );
        assert.strictEqual(lines.status, 200, lines.text);
        assert.include(lines.headers["content-type"], "application/x-ndjson");

        // A query the endpoint does not take: the contract's InvalidRequest, with where.
        const unread = yield* get(
          "/api/v1/analytics/export?kind=weeks&format=csv&from=2026-11-01&to=2026-11-30",
          reader,
        );
        assert.strictEqual(unread.status, 400);
        assert.deepInclude(JSON.parse(unread.text), {
          _tag: "InvalidRequest",
          code: "invalid_request",
        });

        // A range that runs backwards.
        const backwards = yield* get(
          "/api/v1/analytics/export?kind=days&format=csv&from=2026-11-30&to=2026-11-01",
          reader,
        );
        assert.strictEqual(backwards.status, 400);
        assert.deepInclude(JSON.parse(backwards.text), {
          _tag: "InvalidDateRange",
          code: "invalid_date_range",
        });

        // Without analytics:read.
        const refused = yield* get(
          "/api/v1/analytics/export?kind=days&format=csv&from=2026-11-01&to=2026-11-30",
          other,
        );
        assert.strictEqual(refused.status, 403);
        assert.deepInclude(JSON.parse(refused.text), {
          _tag: "Forbidden",
          permission: "analytics:read",
        });
      }).pipe(Effect.provide(served())),
  );
});
