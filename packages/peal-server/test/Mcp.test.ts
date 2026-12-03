import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { listing } from "peal-mcp/PealMcp";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { ws } from "./fixtures.ts";
import { byText } from "./order.ts";
import { ports } from "./support.ts";

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

/** One JSON-RPC message to `/mcp` (or `path`), its answer read whether it comes as JSON or as Server-Sent Events. */
const rpc = (
  body: object,
  options: {
    readonly credential?: Record<string, string>;
    readonly session?: string;
    readonly path?: string;
  } = {},
) =>
  HttpClientRequest.post(options.path ?? "/mcp").pipe(
    HttpClientRequest.setHeaders({
      accept: "application/json, text/event-stream",
      ...options.credential,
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
          message:
            data === undefined || data === "" ? null : (JSON.parse(data) as Record<string, any>),
        };
      }),
    ),
  );

/** An API key the workspace's owner made for an agent, holding `permissions`. */
const agentKey = (permissions: ReadonlyArray<string>) =>
  Effect.flatMap(openWorkspace(ws), (owner) => keyOf(owner, ws, permissions));

const ownerPermissions = ["post:read", "organization:update", "analytics:read", "audit-logs:read"];

const initialize = (credential?: Record<string, string>, path?: string) =>
  Effect.gen(function* () {
    const init = yield* rpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "test", version: "0.0.0" },
        },
      },
      {
        ...(credential === undefined ? {} : { credential }),
        ...(path === undefined ? {} : { path }),
      },
    );
    const session = init.session;
    yield* rpc(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      {
        ...(credential === undefined ? {} : { credential }),
        ...(session === undefined ? {} : { session }),
        ...(path === undefined ? {} : { path }),
      },
    );
    return { init, session };
  });

describe("the MCP endpoint", () => {
  it.live("lists both domains' tools, and answers a read and a command of each as the caller", () =>
    Effect.gen(function* () {
      const owner = yield* agentKey(ownerPermissions);
      const { init, session } = yield* initialize(owner);
      assert.strictEqual(init.status, 200);
      assert.strictEqual(init.message?.["result"]?.serverInfo?.name, "peal");
      const as = { credential: owner, ...(session === undefined ? {} : { session }) };

      const listed = yield* rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, as);
      const tools = listed.message?.["result"]?.tools;
      assert.isDefined(tools);
      const names = (tools as ReadonlyArray<{ name: string }>)
        .map((tool) => tool.name)
        .sort(byText);
      // Every tool peal-mcp lists, each model's over its own host.
      assert.deepStrictEqual(
        names,
        listing()
          .map((tool) => tool.name)
          .sort(byText),
      );
      assert.include(names, "publishing_SendPost_send");

      const chose = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "short-links_ChooseDefault_send",
            arguments: { input: { workspaceId: ws, byDefault: true } },
          },
        },
        as,
      );
      assert.notStrictEqual(chose.message?.["result"]?.isError, true);
      // The receipt carries the default now in force.
      assert.deepStrictEqual(chose.message?.["result"]?.structuredContent?.reply, {
        byDefault: true,
      });

      const read = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "short-links_Default_get", arguments: { key: ws } },
        },
        as,
      );
      assert.deepStrictEqual(read.message?.["result"]?.structuredContent, {
        value: { byDefault: true },
      });

      const report = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "short-links_List_ask", arguments: { input: {} } },
        },
        as,
      );
      assert.deepStrictEqual(report.message?.["result"]?.structuredContent?.entries, []);

      const auditLogs = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: { name: "audit-logs_List_ask", arguments: { input: {} } },
        },
        as,
      );
      assert.isArray(auditLogs.message?.["result"]?.structuredContent?.entries);

      const refused = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 7,
          method: "tools/call",
          params: { name: "audit-logs_List_ask", arguments: { input: {} } },
        },
        {
          credential: yield* keyOf(yield* openWorkspace("ws-reader"), "ws-reader", ["post:read"]),
          ...(session === undefined ? {} : { session }),
        },
      );
      assert.strictEqual(refused.message?.["result"]?.isError, true);
      assert.include(JSON.stringify(refused.message?.["result"]?.content), "MissingPermission");
    }).pipe(Effect.provide(served())),
  );

  it.live("a call without a credential is refused with the session's error", () =>
    Effect.gen(function* () {
      const { session } = yield* initialize();
      const call = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "short-links_Default_get", arguments: { key: ws } },
        },
        session === undefined ? {} : { session },
      );
      assert.strictEqual(call.message?.["result"]?.isError, true);
      assert.include(JSON.stringify(call.message?.["result"]?.content), "Unauthorized");
    }).pipe(Effect.provide(served())),
  );

  it.live("answers at the public address `/api/mcp` too, as at `/mcp`", () =>
    Effect.gen(function* () {
      const owner = yield* agentKey(ownerPermissions);
      const path = "/api/mcp";
      const { init, session } = yield* initialize(owner, path);
      assert.strictEqual(init.status, 200);
      assert.strictEqual(init.message?.["result"]?.serverInfo?.name, "peal");
      const listed = yield* rpc(
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        { credential: owner, path, ...(session === undefined ? {} : { session }) },
      );
      assert.strictEqual(listed.status, 200);
      const tools = listed.message?.["result"]?.tools;
      assert.isDefined(tools);
      const names = (tools as ReadonlyArray<{ name: string }>)
        .map((tool) => tool.name)
        .sort(byText);
      assert.deepStrictEqual(
        names,
        listing()
          .map((tool) => tool.name)
          .sort(byText),
      );
      // Counted as MCP: the answer says where the key stands.
      const counted = yield* HttpClientRequest.post(path).pipe(
        HttpClientRequest.setHeaders({
          accept: "application/json, text/event-stream",
          ...owner,
          ...(session === undefined ? {} : { "mcp-session-id": session }),
        }),
        HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
        HttpClient.execute,
      );
      assert.isDefined(counted.headers["ratelimit-limit"]);
    }).pipe(Effect.provide(served())),
  );
});
