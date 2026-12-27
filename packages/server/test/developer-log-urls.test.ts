import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { redactDeveloperLogUrls } from "../src/db/DeveloperLogRedaction.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import type { DeveloperLogRecord } from "../src/db/OperationalStoreTypes.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];
const SECRET_URL = "https://hooks.example.com/services/T0/synthetic-credential?key=synthetic-key";

const SESSION_ID = "cs_0123456789abcdef01234567";

const makeLog = (fields: Partial<DeveloperLogRecord> = {}): DeveloperLogRecord => ({
  createdAtIso: "2026-12-23T10:00:00.000Z",
  endpoint: SECRET_URL,
  id: "log_wh_synthetic_1",
  kind: "webhook",
  latencyMs: 12,
  method: "POST",
  requestSummary: "post.published to whe_1 (attempt 1)",
  responseSummary: `Network error: TransportError: timed out (POST ${SECRET_URL})`,
  statusCode: 502,
  workspaceId: "ws_logs",
  ...fields,
});

describe("developer log URLs", () => {
  it.each([
    [SECRET_URL, "https://hooks.example.com/[redacted]"],
    ["https://hooks.example.com:8443?key=synthetic", "https://hooks.example.com:8443/[redacted]"],
    ["https://hooks.example.com/#synthetic", "https://hooks.example.com/[redacted]"],
    ["https://user:synthetic@hooks.example.com/", "https://hooks.example.com/"],
    ["https://hooks.example.com/a synthetic path", "https://hooks.example.com/[redacted]"],
    [
      String.raw`https://hooks.example.com\services\synthetic?key=synthetic`,
      "https://hooks.example.com/[redacted]",
    ],
    [
      String.raw`https://hooks.example.com:8443\synthetic/path`,
      "https://hooks.example.com:8443/[redacted]",
    ],
    ["https://hooks.example.com", "https://hooks.example.com"],
    ["/v1/posts/validate", "/v1/posts/validate"],
  ])("keeps only the origin of %j", (endpoint, expected) => {
    const once = redactDeveloperLogUrls(
      makeLog({ endpoint, responseSummary: `Failed for ${endpoint}` }),
    );

    expect(once.endpoint).toBe(expected);
    expect(once.responseSummary).toBe(`Failed for ${expected}`);
    expect(redactDeveloperLogUrls(once)).toEqual(once);
  });

  it.each([
    [`/v1/connect-sessions/${SESSION_ID}`, "/v1/connect-sessions/[redacted]"],
    [`/v1/connect-sessions/${SESSION_ID}/finalize`, "/v1/connect-sessions/[redacted]/finalize"],
    [`/V1//Connect-Sessions//${SESSION_ID}/`, "/V1//Connect-Sessions//[redacted]/"],
    [`/v1/connect%2Dsessions/%63${SESSION_ID.slice(1)}`, "/v1/connect%2Dsessions/[redacted]"],
    [`/v1/connect-sessions%2F${SESSION_ID}`, "/v1/[redacted]"],
    // Paths that reach no route are logged too.
    [`/v1/connect-session/${SESSION_ID.toUpperCase()};a`, "/v1/connect-session/[redacted]"],
    [`/v1/connect-sessions/${SESSION_ID}%zz`, "/v1/connect-sessions/[redacted]"],
    [`/v1/sessions/%63${SESSION_ID.slice(1)}%zz`, "/v1/sessions/[redacted]"],
    [`/v1/connect-sessions/${SESSION_ID}/$&`, "/v1/connect-sessions/[redacted]/$&"],
    ["/v1/ads/connections/acs_0123456789abcdef0123", "/v1/ads/connections/[redacted]"],
    ["/v1/connect-sessions", "/v1/connect-sessions"],
    ["/v1/posts/pst_1/targets/soc_1/retry", "/v1/posts/pst_1/targets/soc_1/retry"],
    [
      "/v1/ads/change-sheets/acs_prop_0123456789abcdef",
      "/v1/ads/change-sheets/acs_prop_0123456789abcdef",
    ],
  ])("removes the connect session ID from the request path %j", (endpoint, expected) => {
    const once = redactDeveloperLogUrls(
      makeLog({
        endpoint,
        kind: "api",
        method: "GET",
        requestSummary: `GET ${endpoint}`,
        responseSummary: "HTTP 200",
      }),
    );

    expect(once.endpoint).toBe(expected);
    expect(once.requestSummary).toBe(`GET ${expected}`);
    expect(redactDeveloperLogUrls(once)).toEqual(once);
  });

  it("redacts a URL with backslashes that only the summary holds", () => {
    const log = redactDeveloperLogUrls(
      makeLog({
        responseSummary: String.raw`Failed (POST https://down.example.com\services\synthetic)`,
      }),
    );

    expect(log.responseSummary).toBe("Failed (POST https://down.example.com/[redacted])");
  });

  it("stores no secret part of a webhook URL when a delivery works, fails, or is blocked", async () => {
    const logs = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const urls = {
          backslashes: String.raw`https://hooks.example.com\services\synthetic-credential`,
          blocked: "https://10.0.0.5/services/synthetic-credential",
          failed: "https://down.example.com/services/synthetic-credential",
          sent: SECRET_URL,
        };

        for (const [name, endpointUrl] of Object.entries(urls)) {
          yield* store.enqueueJob({
            fingerprint: null,
            id: `job_${name}`,
            kind: "webhookDelivery",
            maxAttempts: 1,
            payloadJson: JSON.stringify({
              endpointId: `whe_${name}`,
              endpointUrl,
              eventType: "post.published",
              payloadJson: "{}",
              secret: "whsec_synthetic",
              workspaceId: "ws_logs",
            }),
            runAtMs: 0,
            targetRef: `whe_${name}`,
            workspaceId: "ws_logs",
          });
        }

        yield* runWebhookDeliveryOnce();

        return yield* store.listDeveloperLogs("ws_logs");
      }).pipe(
        Effect.provide([
          OperationalStoreMemory,
          PublicHttpFake((request) =>
            new URL(request.url).hostname === "down.example.com"
              ? Effect.fail(
                  new HttpClientError.HttpClientError({
                    reason: new HttpClientError.TransportError({
                      description: `Unable to connect to "${request.url}"`,
                      request,
                    }),
                  }),
                )
              : { status: 200 },
          ),
        ]),
      ),
    );

    expect(logs.map((log) => log.statusCode).toSorted((left, right) => left - right)).toEqual([
      200, 200, 403, 502,
    ]);
    expect(JSON.stringify(logs)).not.toContain("synthetic");
    // The endpoint can still be told apart from another one on the same host.
    expect(logs.map((log) => log.requestSummary).toSorted()).toEqual([
      "post.published to whe_backslashes (attempt 1)",
      "post.published to whe_blocked (attempt 1)",
      "post.published to whe_failed (attempt 1)",
      "post.published to whe_sent (attempt 1)",
    ]);
  });

  it.skipIf(!postgresUrl)(
    "redacts in PostgreSQL when a log is written, and when an older one is read",
    async () => {
      const workspaceId = `ws_logs_${String(Date.now())}`;
      const sqlLayer = makePostgresSqlLayer(Redacted.make(postgresUrl ?? ""), 2);

      const { listed, stored } = await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const sql = yield* SqlClient;
          const written = makeLog({ id: `${workspaceId}_new`, workspaceId });
          yield* store.recordDeveloperLog(written);
          const rows = yield* sql`
            SELECT endpoint, response_summary FROM peal_developer_logs WHERE id = ${written.id}
          `;

          // Rows as they were stored before logs were redacted.
          const path = `/v1/connect-sessions/${SESSION_ID}`;
          const olderLogs = [
            makeLog({ id: `${workspaceId}_old`, workspaceId }),
            makeLog({
              endpoint: path,
              id: `${workspaceId}_old_api`,
              kind: "api",
              requestSummary: `GET ${path}`,
              responseSummary: "HTTP 200",
              workspaceId,
            }),
          ];
          yield* Effect.forEach(
            olderLogs,
            (older) => sql`
            INSERT INTO peal_developer_logs (
              id, workspace_id, kind, method, endpoint, status_code,
              latency_ms, request_summary, response_summary, created_at
            ) VALUES (
              ${older.id}, ${workspaceId}, ${older.kind}, ${older.method}, ${older.endpoint},
              ${older.statusCode}, ${older.latencyMs}, ${older.requestSummary},
              ${older.responseSummary}, now()
            )
          `,
            { concurrency: 1 },
          );
          const list = yield* store.listDeveloperLogs(workspaceId);
          yield* sql`DELETE FROM peal_developer_logs WHERE workspace_id = ${workspaceId}`;

          return { listed: list, stored: rows };
        }).pipe(Effect.provide([sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer))])),
      );

      expect(
        Schema.decodeUnknownSync(
          Schema.Array(Schema.Struct({ endpoint: Schema.String, response_summary: Schema.String })),
        )(stored),
      ).toEqual([
        {
          endpoint: "https://hooks.example.com/[redacted]",
          response_summary:
            "Network error: TransportError: timed out (POST https://hooks.example.com/[redacted])",
        },
      ]);
      expect(listed.map((log) => log.endpoint).toSorted()).toEqual([
        "/v1/connect-sessions/[redacted]",
        "https://hooks.example.com/[redacted]",
        "https://hooks.example.com/[redacted]",
      ]);
      expect(JSON.stringify(listed)).not.toContain("synthetic");
      expect(JSON.stringify(listed)).not.toContain(SESSION_ID);
    },
  );
});
