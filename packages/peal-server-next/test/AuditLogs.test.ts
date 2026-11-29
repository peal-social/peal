import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { type Actor, member } from "peal-domain-shared/Actor";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortLinksApi } from "peal-domain-shortlinks/ShortLinksApi.api";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import { rpcPaths, servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { headersFor } from "../src/Session.ts";
import { eventually, ports } from "./support.ts";

// Synthetic ids only. Each test a fresh server, in memory, on a random port.
const ws = WorkspaceId.make("ws-audit");
const owner = member(ws, ["post:read", "organization:update", "audit-logs:read"], "user-owner");
const viewer = member(ws, ["post:read"], "user-viewer");

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

/** A client's headers for `actor`, with a surface of its own choosing: the server must not believe it. */
const forged = (actor: Actor, requestId: string) => ({
  ...headersFor(actor),
  [surfaceHeader]: "internal",
  "x-request-id": requestId,
});

const json = (request: HttpClientRequest.HttpClientRequest) =>
  HttpClient.execute(request).pipe(
    Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body: body as any }))),
  );

/** The choice of the default, through the public API. */
const throughApi = (actor: Actor, requestId: string, byDefault: boolean) =>
  json(
    HttpClientRequest.put("/api/v1/links/settings").pipe(
      HttpClientRequest.setHeaders(forged(actor, requestId)),
      HttpClientRequest.bodyJsonUnsafe({ byDefault }),
    ),
  );

/** The same command through the Domain protocol, as `peal shortlinks` sends it. */
const throughRpc = (actor: Actor, requestId: string, byDefault: boolean) =>
  Effect.gen(function* () {
    const server = yield* HttpServer.HttpServer;
    const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
    const links = yield* ShortLinksApi.client.pipe(
      Effect.provide(Domain.protocolHttp(`http://127.0.0.1:${port}${rpcPaths.shortlinks}`).pipe(Layer.provide(FetchHttpClient.layer))),
    );
    return yield* links.ChooseShortLinkDefault({ workspaceId: ws, byDefault }, { headers: forged(actor, requestId) });
  }).pipe(Effect.scoped);

/** One JSON-RPC message to `/mcp`, its answer read whether it comes as JSON or as Server-Sent Events. */
const mcp = (body: object, headers: Record<string, string>) =>
  HttpClientRequest.post("/mcp").pipe(
    HttpClientRequest.setHeaders({ accept: "application/json, text/event-stream", ...headers }),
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
        return { session: response.headers["mcp-session-id"], message: data ? (JSON.parse(data) as any) : null };
      }),
    ),
  );

/** The same command through an MCP tool call, after the session's handshake. */
const throughMcp = (actor: Actor, requestId: string, byDefault: boolean) =>
  Effect.gen(function* () {
    const headers = forged(actor, requestId);
    const init = yield* mcp(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "0.0.0" } },
      },
      headers,
    );
    const session = init.session === undefined ? {} : { "mcp-session-id": init.session };
    yield* mcp({ jsonrpc: "2.0", method: "notifications/initialized" }, { ...headers, ...session });
    return yield* mcp(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "shortlinks_ChooseShortLinkDefault_send", arguments: { input: { workspaceId: ws, byDefault } } },
      },
      { ...headers, ...session },
    );
  });

const auditLogs = (count: number) =>
  eventually(
    json(HttpClientRequest.get("/api/v1/audit-logs").pipe(HttpClientRequest.setHeaders(headersFor(owner)))),
    ({ body }) => body?.items?.length === count,
  );

describe("the audit logs, recorded where commands reach the model", () => {
  it.live("one command through the public API, the CLI's protocol and MCP is three audit logs, one per surface", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* throughApi(owner, "req-synthetic-api", true)).status, 200);
      yield* throughRpc(owner, "req-synthetic-rpc", false);
      const tool = yield* throughMcp(owner, "req-synthetic-mcp", true);
      assert.strictEqual(tool.message?.result?.isError, false);

      const { status, body } = yield* auditLogs(3);
      assert.strictEqual(status, 200);
      const logs = (body.items as ReadonlyArray<Record<string, unknown>>).map(({ operation, outcome, surface, requestId, actor }) => ({
        operation,
        outcome,
        surface,
        requestId,
        actor,
      }));
      assert.sameDeepMembers(logs, [
        { operation: "shortlinks.ChooseShortLinkDefault", outcome: "succeeded", surface: "api", requestId: "req-synthetic-api", actor: { _tag: "user", userId: "user-owner" } },
        { operation: "shortlinks.ChooseShortLinkDefault", outcome: "succeeded", surface: "rpc", requestId: "req-synthetic-rpc", actor: { _tag: "user", userId: "user-owner" } },
        { operation: "shortlinks.ChooseShortLinkDefault", outcome: "succeeded", surface: "mcp", requestId: "req-synthetic-mcp", actor: { _tag: "user", userId: "user-owner" } },
      ]);
    }).pipe(Effect.provide(served())),
  );

  it.live("a refused command is recorded with its rejection; reads, and the recording itself, are not", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* throughApi(viewer, "req-synthetic-refused", true)).status, 403);
      // Reads, through each surface: none of them is recorded.
      yield* json(HttpClientRequest.get("/api/v1/links/status").pipe(HttpClientRequest.setHeaders(headersFor(owner))));
      yield* json(HttpClientRequest.get("/api/v1/links").pipe(HttpClientRequest.setHeaders(headersFor(owner))));
      // A second command, so the list is waited for until both are in.
      assert.strictEqual((yield* throughApi(owner, "req-synthetic-ok", true)).status, 200);
      const { body } = yield* auditLogs(2);
      const items = body.items as ReadonlyArray<Record<string, unknown>>;
      assert.deepStrictEqual(
        items.map(({ outcome, requestId }) => ({ outcome, requestId })),
        [
          { outcome: "succeeded", requestId: "req-synthetic-ok" },
          { outcome: "MissingPermission", requestId: "req-synthetic-refused" },
        ],
      );
      // Reading the audit logs was not recorded, nor was any RecordAuditLog.
      yield* Effect.sleep("200 millis");
      const again = yield* json(HttpClientRequest.get("/api/v1/audit-logs").pipe(HttpClientRequest.setHeaders(headersFor(owner))));
      assert.strictEqual(again.body.items.length, 2);
      assert.isTrue(items.every(({ operation }) => operation === "shortlinks.ChooseShortLinkDefault"));
    }).pipe(Effect.provide(served())),
  );
});
