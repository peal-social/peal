import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { listing, providerHeader, serverVersion } from "peal-mcp/PealMcp";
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

interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id?: number;
  readonly method: string;
  readonly params?: Schema.JsonObject;
}

interface McpToolSummary {
  readonly name: string;
  readonly title?: string;
}

interface McpResult {
  readonly serverInfo?: { readonly name?: string; readonly version?: string };
  readonly protocolVersion?: string;
  readonly tools?: ReadonlyArray<McpToolSummary>;
  readonly isError?: boolean;
  readonly content?: Schema.Json;
  readonly structuredContent?: {
    readonly workspaceId?: string;
    readonly reply?: Schema.Json;
    readonly value?: Schema.Json;
    readonly entries?: ReadonlyArray<Schema.Json>;
  };
  readonly _meta?: {
    readonly "website.effect/toolError"?: { readonly kind?: string };
  };
}

interface McpMessage {
  readonly _tag?: string;
  readonly result?: McpResult;
  readonly error?: Schema.Json;
}

/** One JSON-RPC message to `/mcp` (or `path`), its answer read whether it comes as JSON or as Server-Sent Events. */
const rpc = (
  body: JsonRpcRequest,
  options: {
    readonly credential?: Record<string, string>;
    readonly headers?: Record<string, string>;
    readonly session?: string;
    readonly path?: string;
  } = {},
) =>
  HttpClientRequest.post(options.path ?? "/mcp").pipe(
    HttpClientRequest.setHeaders({
      accept: "application/json, text/event-stream",
      ...options.credential,
      ...options.headers,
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
          headers: response.headers,
          session: response.headers["mcp-session-id"],
          message: data === undefined || data === "" ? null : (JSON.parse(data) as McpMessage),
        };
      }),
    ),
  );

/** An API key the workspace's owner made for an agent, holding `permissions`. */
const agentKey = (permissions: ReadonlyArray<string>) =>
  Effect.flatMap(openWorkspace(ws), (owner) => keyOf(owner, ws, permissions));

const ownerPermissions = [
  "post:read",
  "social-accounts:read",
  "organization:update",
  "analytics:read",
  "audit-logs:read",
];

const initialize = (
  credential?: Record<string, string>,
  options: {
    readonly path?: string;
    readonly protocolVersion?: string;
    readonly clientName?: string;
    readonly headers?: Record<string, string>;
  } = {},
) =>
  Effect.gen(function* () {
    const protocolVersion = options.protocolVersion ?? "2025-11-25";
    const init = yield* rpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo: { name: options.clientName ?? "test", version: "0.0.0" },
        },
      },
      {
        ...(credential === undefined ? {} : { credential }),
        ...(options.headers === undefined ? {} : { headers: options.headers }),
        ...(options.path === undefined ? {} : { path: options.path }),
      },
    );
    const session = init.session;
    if (init.status === 200) {
      yield* rpc(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        {
          ...(credential === undefined ? {} : { credential }),
          ...(options.headers === undefined ? {} : { headers: options.headers }),
          ...(session === undefined ? {} : { session }),
          ...(options.path === undefined ? {} : { path: options.path }),
        },
      );
    }

    return { init, session };
  });

describe("the MCP endpoint", () => {
  it.live(
    "lists the full safe catalog when provider=full, and answers reads and commands as the caller",
    () =>
      Effect.gen(function* () {
        const owner = yield* agentKey(ownerPermissions);
        const fullHeaders = { [providerHeader]: "full" };
        const { init, session } = yield* initialize(owner, { headers: fullHeaders });
        assert.strictEqual(init.status, 200);
        assert.strictEqual(init.message?.["result"]?.serverInfo?.name, "peal");
        assert.strictEqual(init.message?.["result"]?.serverInfo?.version, serverVersion);
        const as = {
          credential: owner,
          headers: fullHeaders,
          ...(session === undefined ? {} : { session }),
        };

        const listed = yield* rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, as);
        const tools = listed.message?.["result"]?.tools;
        assert.isDefined(tools);
        const names = (tools as ReadonlyArray<{ name: string }>)
          .map((tool) => tool.name)
          .sort(byText);
        assert.deepStrictEqual(
          names,
          listing("full")
            .map((tool) => tool.name)
            .sort(byText),
        );
        assert.include(names, "publishing_SendPost_send");
        assert.include(names, "workspace_Current_get");

        const current = yield* rpc(
          {
            jsonrpc: "2.0",
            id: 20,
            method: "tools/call",
            params: { name: "workspace_Current_get", arguments: {} },
          },
          as,
        );
        assert.notStrictEqual(current.message?.["result"]?.isError, true);
        assert.strictEqual(current.message?.["result"]?.structuredContent?.workspaceId, ws);

        // Workspace-bound views work with `{}` (omitting `key`).
        const roster = yield* rpc(
          {
            jsonrpc: "2.0",
            id: 21,
            method: "tools/call",
            params: { name: "social-accounts_Roster_get", arguments: {} },
          },
          as,
        );
        assert.notStrictEqual(roster.message?.["result"]?.isError, true);

        const chose = yield* rpc(
          {
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: {
              name: "short-links_ChooseDefault_send",
              arguments: { input: { byDefault: true } },
            },
          },
          as,
        );
        assert.notStrictEqual(chose.message?.["result"]?.isError, true);
        assert.deepStrictEqual(chose.message?.["result"]?.structuredContent?.reply, {
          byDefault: true,
        });

        const read = yield* rpc(
          {
            jsonrpc: "2.0",
            id: 4,
            method: "tools/call",
            params: { name: "short-links_Default_get", arguments: {} },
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

        const reader = yield* openWorkspace("ws-reader");
        const readerKey = yield* keyOf(reader, "ws-reader", ["post:read"]);
        const refused = yield* rpc(
          {
            jsonrpc: "2.0",
            id: 7,
            method: "tools/call",
            params: { name: "audit-logs_List_ask", arguments: { input: {} } },
          },
          {
            credential: readerKey,
            headers: fullHeaders,
            ...(session === undefined ? {} : { session }),
          },
        );
        assert.strictEqual(refused.message?.["result"]?.isError, true);
        assert.include(JSON.stringify(refused.message?.["result"]?.content), "MissingPermission");
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "returns HTTP 401 with RFC 9728 WWW-Authenticate resource_metadata when unauthenticated",
    () =>
      Effect.gen(function* () {
        const direct = yield* rpc(
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: { name: "claude", version: "1.0.0" },
            },
          },
          { path: "/api/mcp" },
        );
        assert.strictEqual(direct.status, 401);
        const challenge = direct.headers["www-authenticate"] ?? "";
        assert.include(challenge, "Bearer");
        assert.include(
          challenge,
          'resource_metadata="http://localhost:8787/.well-known/oauth-protected-resource/api/mcp"',
        );
        assert.include(challenge, "offline_access");

        const internal = yield* rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
        assert.strictEqual(internal.status, 401);
        assert.include(
          internal.headers["www-authenticate"] ?? "",
          'resource_metadata="http://localhost:8787/.well-known/oauth-protected-resource/mcp"',
        );

        // An invalid Bearer token includes `error="invalid_token"` per RFC 6750 / RFC 9728.
        const badToken = yield* rpc(
          { jsonrpc: "2.0", id: 1, method: "tools/list" },
          { path: "/api/mcp", credential: { authorization: "Bearer peal_invalid_token" } },
        );
        assert.strictEqual(badToken.status, 401);
        assert.include(badToken.headers["www-authenticate"] ?? "", 'error="invalid_token"');

        // A valid API key naming a mismatched workspace returns 404 (not 401 OAuth loop).
        const owner = yield* agentKey(ownerPermissions);
        const wrongWorkspace = yield* rpc(
          { jsonrpc: "2.0", id: 1, method: "tools/list" },
          {
            path: "/api/mcp",
            credential: owner,
            headers: { "peal-workspace": "ws-does-not-exist" },
          },
        );
        assert.strictEqual(wrongWorkspace.status, 404);
        assert.strictEqual(wrongWorkspace.message?.["_tag"], "WorkspaceNotFound");
      }).pipe(Effect.provide(served())),
  );

  it.live("maps malformed tool arguments via InvalidParams without leaking AiError internals", () =>
    Effect.gen(function* () {
      const owner = yield* agentKey(["post:create", "post:read"]);
      const { init, session } = yield* initialize(owner, { path: "/api/mcp" });
      assert.strictEqual(init.status, 200);
      const invalid = yield* rpc(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "publishing_CreatePost_send", arguments: { input: {} } },
        },
        {
          credential: owner,
          path: "/api/mcp",
          ...(session === undefined ? {} : { session }),
        },
      );
      assert.strictEqual(invalid.message?.["result"]?.isError, true);
      assert.strictEqual(
        invalid.message?.["result"]?._meta?.["website.effect/toolError"]?.kind,
        "invalidInput",
      );
      const serialized = JSON.stringify(invalid.message);
      assert.include(serialized, "postId");
      assert.notInclude(serialized, "AiError");
      assert.notInclude(serialized, "ToolParameterValidationError");
    }).pipe(Effect.provide(served())),
  );

  it.live(
    "hides non-core and regulated tools per provider via McpServer.visibility on both list and call",
    () =>
      Effect.gen(function* () {
        const owner = yield* agentKey(ownerPermissions);
        const { init, session } = yield* initialize(owner, {
          path: "/api/mcp",
          clientName: "Claude Desktop",
        });
        assert.strictEqual(init.status, 200);
        const as = {
          credential: owner,
          path: "/api/mcp",
          ...(session === undefined ? {} : { session }),
        };

        const listed = yield* rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, as);
        const tools = listed.message?.["result"]?.tools as ReadonlyArray<{
          name: string;
          title?: string;
        }>;
        assert.isAtMost(tools.length, 40);
        const names = tools.map((tool) => tool.name).sort(byText);
        assert.deepStrictEqual(
          names,
          listing("claude")
            .map((tool) => tool.name)
            .sort(byText),
        );
        for (const tool of tools) {
          assert.isString(tool.title, `${tool.name} must carry title on wire`);
        }

        // A hidden tool cannot be invoked directly by Claude either.
        const blocked = yield* rpc(
          {
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "audit-logs_List_ask", arguments: { input: {} } },
          },
          as,
        );
        assert.isDefined(blocked.message?.["error"]);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "negotiates MCP protocol revisions 2025-11-25, 2025-06-18, and 2025-03-26 and supports session termination",
    () =>
      Effect.gen(function* () {
        const owner = yield* agentKey(ownerPermissions);
        for (const version of ["2025-11-25", "2025-06-18", "2025-03-26"] as const) {
          const { init, session } = yield* initialize(owner, {
            path: "/api/mcp",
            protocolVersion: version,
          });
          assert.strictEqual(init.status, 200, version);
          assert.strictEqual(init.message?.["result"]?.protocolVersion, version);
          if (session !== undefined) {
            const closed = yield* HttpClientRequest.delete("/api/mcp").pipe(
              HttpClientRequest.setHeaders({
                ...owner,
                "mcp-session-id": session,
                "mcp-protocol-version": version,
              }),
              HttpClient.execute,
            );
            assert.strictEqual(closed.status, 204);
          }
        }
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "answers at the public address `/api/mcp` too, as at `/mcp`, with rate-limit headers",
    () =>
      Effect.gen(function* () {
        const owner = yield* agentKey(ownerPermissions);
        const path = "/api/mcp";
        const { init, session } = yield* initialize(owner, { path });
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
          listing("default")
            .map((tool) => tool.name)
            .sort(byText),
        );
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
