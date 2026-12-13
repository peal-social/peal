import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { providerHeader } from "peal-mcp/PealMcp";
import { rpcPaths, servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { browser, join, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// Synthetic ids only. Each test a fresh server, in memory, on a random port.
const ws = WorkspaceId.make("ws-audit");
/** The owner in their browser, and a viewer in theirs, signed in through Better Auth. */
const people = Effect.gen(function* () {
  const owner = yield* openWorkspace(ws);
  const viewer = yield* join(ws, "viewer", "viewer");

  return { owner, ownerId: owner.userId, as: browser(owner, ws), viewer: browser(viewer, ws) };
});

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

/** A client's credential, with a surface of its own choosing: the server must not believe it. */
const forged = (credential: Record<string, string>, requestId: string) => ({
  ...credential,
  [surfaceHeader]: "internal",
  "x-request-id": requestId,
});

const json = (request: HttpClientRequest.HttpClientRequest) =>
  HttpClient.execute(request).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

/** The choice of the default, through the public API. */
const throughApi = (actor: Record<string, string>, requestId: string, byDefault: boolean) =>
  json(
    HttpClientRequest.put("/api/v1/links/settings").pipe(
      HttpClientRequest.setHeaders(forged(actor, requestId)),
      HttpClientRequest.bodyJsonUnsafe({ byDefault }),
    ),
  );

/** The same command through the Domain protocol, as `peal short-links` sends it. */
const throughRpc = (actor: Record<string, string>, requestId: string, byDefault: boolean) =>
  Effect.gen(function* () {
    const server = yield* HttpServer.HttpServer;
    const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
    const links = yield* ShortLinksApi.client.pipe(
      Effect.provide(
        Domain.protocolHttp(`http://127.0.0.1:${port}${rpcPaths["short-links"]}`).pipe(
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
    );
    return yield* links.ChooseDefault(
      { workspaceId: ws, byDefault },
      { headers: forged(actor, requestId) },
    );
  }).pipe(Effect.scoped);

interface AuditLogItem {
  readonly action: string;
  readonly result: string;
  readonly reason: string | null;
  readonly surface: string;
  readonly requestId: string | null;
  readonly actor: { readonly type: string; readonly id: string };
  readonly targets: ReadonlyArray<{ readonly type: string; readonly id: string }>;
}

/** One JSON-RPC message to `/mcp`, its answer read whether it comes as JSON or as Server-Sent Events. */
const mcp = (body: Schema.JsonObject, headers: Record<string, string>) =>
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
        return {
          session: response.headers["mcp-session-id"],
          message: data ? (JSON.parse(data) as any) : null,
        };
      }),
    ),
  );

/** The same command through an MCP tool call, after the session's handshake. */
const throughMcp = (actor: Record<string, string>, requestId: string, byDefault: boolean) =>
  Effect.gen(function* () {
    const headers = { ...forged(actor, requestId), [providerHeader]: "full" };
    const init = yield* mcp(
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
      headers,
    );
    const session = init.session === undefined ? {} : { "mcp-session-id": init.session };
    yield* mcp({ jsonrpc: "2.0", method: "notifications/initialized" }, { ...headers, ...session });
    return yield* mcp(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "short-links_ChooseDefault_send",
          arguments: { input: { workspaceId: ws, byDefault } },
        },
      },
      { ...headers, ...session },
    );
  });

const auditLogs = (owner: Record<string, string>, count: number) =>
  eventually(
    json(HttpClientRequest.get("/api/v1/audit-logs").pipe(HttpClientRequest.setHeaders(owner))),
    ({ body }) => body?.items?.length === count,
  );

describe("the audit logs, recorded where commands reach the model", () => {
  it.live(
    "one command through the public API, the CLI's protocol and MCP is three audit logs, one per surface",
    () =>
      Effect.gen(function* () {
        // A script's key, as the command line and an agent present it.
        const { owner: person, as: owner } = yield* people;
        const key = yield* keyOf(person, ws, ["organization:update"]);
        assert.strictEqual((yield* throughApi(key, "req-synthetic-api", true)).status, 200);
        yield* throughRpc(key, "req-synthetic-rpc", false);
        const tool = yield* throughMcp(key, "req-synthetic-mcp", true);
        assert.strictEqual(tool.message?.result?.isError, false, JSON.stringify(tool));

        // The key's creation, by the owner in their browser, is the fourth.
        const { status, body } = yield* auditLogs(owner, 4);
        assert.strictEqual(status, 200);
        const items = body.items as ReadonlyArray<AuditLogItem>;
        assert.deepInclude(
          items.find(({ action }) => action === "access.createKey"),
          {
            result: "success",
            // The test issued it in process, through no entry route.
            surface: "internal",
            actor: { type: "user", id: person.userId },
          },
        );
        const chosen = items.filter(({ action }) => action === "shortLinks.chooseDefault");
        const keyId = chosen[0]?.actor.id ?? "";
        assert.match(keyId, /^key_/u);
        const logs = chosen.map(
          ({ action, result, reason, surface, requestId, actor, targets }) => ({
            action,
            result,
            reason,
            surface,
            requestId,
            actor,
            targets,
          }),
        );
        const entry = {
          action: "shortLinks.chooseDefault",
          result: "success",
          reason: null,
          actor: { type: "apiKey", id: keyId },
          targets: [{ type: "workspace", id: ws }],
        };
        assert.sameDeepMembers(logs, [
          { ...entry, surface: "api", requestId: "req-synthetic-api" },
          { ...entry, surface: "rpc", requestId: "req-synthetic-rpc" },
          { ...entry, surface: "mcp", requestId: "req-synthetic-mcp" },
        ]);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "a refused command is recorded with its rejection; reads, and the recording itself, are not",
    () =>
      Effect.gen(function* () {
        const { as: owner, viewer } = yield* people;
        assert.strictEqual((yield* throughApi(viewer, "req-synthetic-refused", true)).status, 403);
        // Reads, through each surface: none of them is recorded.
        yield* json(
          HttpClientRequest.get("/api/v1/links/status").pipe(HttpClientRequest.setHeaders(owner)),
        );
        yield* json(
          HttpClientRequest.get("/api/v1/links").pipe(HttpClientRequest.setHeaders(owner)),
        );
        // A second command, so the list is waited for until both are in.
        assert.strictEqual((yield* throughApi(owner, "req-synthetic-ok", true)).status, 200);
        const { body } = yield* auditLogs(owner, 2);
        const items = body.items as ReadonlyArray<AuditLogItem>;
        assert.deepStrictEqual(
          items.map(({ result, reason, requestId }) => ({ result, reason, requestId })),
          [
            { result: "success", reason: null, requestId: "req-synthetic-ok" },
            { result: "failure", reason: "MissingPermission", requestId: "req-synthetic-refused" },
          ],
        );
        // Reading the audit logs was not recorded, nor was any RecordEntry.
        yield* Effect.sleep("200 millis");
        const again = yield* json(
          HttpClientRequest.get("/api/v1/audit-logs").pipe(HttpClientRequest.setHeaders(owner)),
        );
        assert.strictEqual(again.body.items.length, 2);
        assert.isTrue(items.every(({ action }) => action === "shortLinks.chooseDefault"));
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "a client's request id is data only: two commands under one id are two entries, so no id hides a command",
    () =>
      Effect.gen(function* () {
        const { as: owner } = yield* people;
        assert.strictEqual((yield* throughApi(owner, "req-synthetic-reused", true)).status, 200);
        assert.strictEqual((yield* throughApi(owner, "req-synthetic-reused", false)).status, 200);
        const { body } = yield* auditLogs(owner, 2);
        const items = body.items as ReadonlyArray<{ requestId: string }>;
        assert.deepStrictEqual(
          items.map(({ requestId }) => requestId),
          ["req-synthetic-reused", "req-synthetic-reused"],
        );
      }).pipe(Effect.provide(served())),
  );

  it.live("a person's command in their browser is recorded under their user id", () =>
    Effect.gen(function* () {
      const { ownerId, as: owner } = yield* people;
      assert.strictEqual((yield* throughApi(owner, "req-synthetic-session", true)).status, 200);
      const { body } = yield* auditLogs(owner, 1);
      const [entry] = body.items as ReadonlyArray<{
        actor: { type: string; id: string };
        surface: string;
      }>;
      assert.deepStrictEqual(entry?.actor, { type: "user", id: ownerId });
      assert.strictEqual(entry?.surface, "api");
    }).pipe(Effect.provide(served())),
  );
});
