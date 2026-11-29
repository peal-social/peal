import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { type Actor, member } from "peal-domain-shared/Actor";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { headersFor } from "../src/Session.ts";
import { ws } from "./fixtures.ts";
import { ports } from "./support.ts";

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

/** One JSON-RPC message to `/mcp`, its answer read whether it comes as JSON or as Server-Sent Events. */
const rpc = (body: object, options: { readonly actor?: Actor; readonly session?: string } = {}) =>
  HttpClientRequest.post("/mcp").pipe(
    HttpClientRequest.setHeaders({
      accept: "application/json, text/event-stream",
      ...(options.actor === undefined ? {} : headersFor(options.actor)),
      ...(options.session === undefined ? {} : { "mcp-session-id": options.session }),
    }),
    HttpClientRequest.bodyJsonUnsafe(body),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => {
        const data = text.includes("data:")
          ? text
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim())
              .at(-1)
          : text;
        return {
          status: response.status,
          session: response.headers["mcp-session-id"],
          message: data === undefined || data === "" ? null : (JSON.parse(data) as Record<string, any>),
        };
      }),
    ),
  );

const owner = member(ws, ["post:read", "organization:update", "analytics:read", "audit-logs:read"]);

const initialize = (actor?: Actor) =>
  Effect.gen(function* () {
    const init = yield* rpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "0.0.0" } },
      },
      actor === undefined ? {} : { actor },
    );
    const session = init.session;
    yield* rpc(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { ...(actor === undefined ? {} : { actor }), ...(session === undefined ? {} : { session }) },
    );
    return { init, session };
  });

describe("the MCP endpoint", () => {
  it.live("lists both domains' tools, and answers a read and a command of each as the caller", () =>
    Effect.gen(function* () {
      const { init, session } = yield* initialize(owner);
      assert.strictEqual(init.status, 200);
      assert.strictEqual(init.message?.["result"]?.serverInfo?.name, "peal");
      const as = { actor: owner, ...(session === undefined ? {} : { session }) };

      const listed = yield* rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, as);
      const names = (listed.message?.["result"]?.tools as ReadonlyArray<{ name: string }>).map((tool) => tool.name).sort();
      assert.deepStrictEqual(names, [
        "audit-logs_AuditLogList_ask",
        "shortlinks_ChooseShortLinkDefault_send",
        "shortlinks_ShortLinkClicks_get",
        "shortlinks_ShortLinkDefault_get",
        "shortlinks_ShortLinkReport_ask",
      ]);

      const chose = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "shortlinks_ChooseShortLinkDefault_send", arguments: { input: { workspaceId: ws, byDefault: true } } },
        },
        as,
      );
      assert.notStrictEqual(chose.message?.["result"]?.isError, true);
      // The receipt carries the default now in force.
      assert.deepStrictEqual(chose.message?.["result"]?.structuredContent?.reply, { byDefault: true });

      const read = yield* rpc(
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "shortlinks_ShortLinkDefault_get", arguments: { key: ws } } },
        as,
      );
      assert.deepStrictEqual(read.message?.["result"]?.structuredContent, { value: { byDefault: true } });

      const report = yield* rpc(
        { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "shortlinks_ShortLinkReport_ask", arguments: { input: {} } } },
        as,
      );
      assert.deepStrictEqual(report.message?.["result"]?.structuredContent?.entries, []);

      const auditLogs = yield* rpc(
        { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "audit-logs_AuditLogList_ask", arguments: { input: {} } } },
        as,
      );
      assert.isArray(auditLogs.message?.["result"]?.structuredContent?.entries);

      const refused = yield* rpc(
        { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "audit-logs_AuditLogList_ask", arguments: { input: {} } } },
        { actor: member(ws, ["post:read"]), ...(session === undefined ? {} : { session }) },
      );
      assert.strictEqual(refused.message?.["result"]?.isError, true);
      assert.include(JSON.stringify(refused.message?.["result"]?.content), "MissingPermission");
    }).pipe(Effect.provide(served())),
  );

  it.live("a call without a credential is refused with the session's error", () =>
    Effect.gen(function* () {
      const { session } = yield* initialize();
      const call = yield* rpc(
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "shortlinks_ShortLinkDefault_get", arguments: { key: ws } } },
        session === undefined ? {} : { session },
      );
      assert.strictEqual(call.message?.["result"]?.isError, true);
      assert.include(JSON.stringify(call.message?.["result"]?.content), "Unauthorized");
    }).pipe(Effect.provide(served())),
  );
});
