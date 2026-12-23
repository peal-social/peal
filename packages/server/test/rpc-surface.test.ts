import { operationsOf } from "@alchemy.run/domain/ReadRpcs";
import { describe, expect, it } from "@effect/vitest";
import { PealApi, pealRpcExpose, SetByoXAppConfigured } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { startMemoryServer } from "./support/memory-server.ts";

const ws = "ws_rpc";
const served: ReadonlySet<string> = new Set(pealRpcExpose);
const everyCall = operationsOf(PealApi.serves).map((operation) => operation.rpc._tag);

const request = (tag: string, payload: Schema.JsonObject): Schema.JsonObject => ({
  _tag: "Request",
  headers: [],
  id: tag,
  payload,
  tag,
});

const startWithWorkspace = Effect.gen(function* () {
  const server = yield* startMemoryServer();
  yield* server.signIn("person", "usr_owner");
  yield* server.signIn("owner", "usr_owner", { id: ws, role: "owner" });
  const created = yield* server.send("person", "CreateWorkspace", {
    name: "RPC",
    ownerId: "usr_owner",
    slug: "rpc",
    timeZone: "UTC",
    workspaceId: ws,
  });
  expect(created.status).toBe(200);

  return server;
});

describe("/rpc", () => {
  it.live("serves none of the calls that are not listed, even to an owner", () =>
    Effect.gen(function* () {
      const server = yield* startWithWorkspace;
      const unlisted = everyCall.filter((call) => !served.has(call));
      expect(unlisted).toContain("RecordXPostUsage");
      expect(unlisted).toContain("SetByoXAppConfigured");
      expect(unlisted).toContain("GrantOAuthConsent");
      expect(unlisted).toContain("WorkspaceMembers.events");
      expect(unlisted).toContain("WorkspaceMembers.list");

      for (const call of unlisted) {
        const response = yield* server.rpc("owner", [request(call, { input: {}, key: ws })]);
        expect({ call, status: response.status }).toEqual({ call, status: 404 });
      }
    }).pipe(Effect.scoped),
  );

  it.live("refuses a batch that hides an unlisted call among listed ones", () =>
    Effect.gen(function* () {
      const server = yield* startWithWorkspace;
      const response = yield* server.rpc("owner", [
        request("RenameWorkspace", {
          input: { name: "Hidden", timeZone: "UTC", workspaceId: ws },
        }),
        request("WorkspaceMembers.list", { key: ws }),
      ]);

      expect(response.status).toBe(404);
      const view = yield* server.rpc("owner", [request("WorkspaceMembers.get", { key: ws })]);
      expect(view.text).toContain('"RPC"');
      expect(view.text).not.toContain("Hidden");
    }).pipe(Effect.scoped),
  );

  it.live("answers a listed read without any command id", () =>
    Effect.gen(function* () {
      const server = yield* startWithWorkspace;
      const view = yield* server.rpc("owner", [request("WorkspaceMembers.get", { key: ws })]);

      expect(view.status).toBe(200);
      expect(view.text).toContain("usr_owner");
      expect(view.text).not.toContain("commandId");
    }).pipe(Effect.scoped),
  );

  it.live("refuses a body it cannot read", () =>
    Effect.gen(function* () {
      const server = yield* startWithWorkspace;
      const response = yield* Effect.promise(() =>
        server.handler(
          new Request("https://api.peal.example/rpc", {
            body: "{not json",
            headers: { authorization: "Bearer owner" },
            method: "POST",
          }),
        ),
      );

      expect(response.status).toBe(400);
    }).pipe(Effect.scoped),
  );

  it.live("does not read a body over the limit because it asks for a WebSocket", () =>
    Effect.gen(function* () {
      const server = yield* startMemoryServer();
      const response = yield* Effect.promise(() =>
        server.handler(
          new Request("https://api.peal.example/rpc", {
            body: "1\n".repeat(1_100_000),
            headers: { connection: "Upgrade", upgrade: "websocket" },
            method: "POST",
          }),
        ),
      );

      expect(response.status).toBe(413);
    }).pipe(Effect.scoped),
  );

  it.live("refuses a live read named in the URL", () =>
    Effect.gen(function* () {
      const server = yield* startWithWorkspace;
      const read = JSON.stringify(request("WorkspaceMembers.events", { key: ws }));
      const response = yield* Effect.promise(() =>
        server.handler(
          new Request(`https://api.peal.example/rpc?read=${encodeURIComponent(read)}`, {
            body: "",
            headers: {
              authorization: "Bearer owner",
              connection: "Upgrade",
              upgrade: "WebSocket",
            },
            method: "POST",
          }),
        ),
      );
      const body = yield* Effect.promise(() => response.text());

      expect(response.status).toBe(400);
      expect(body).toContain("/rpc does not serve WebSocket connections");
    }).pipe(Effect.scoped),
  );

  it.live("leaves the server's own calls alone", () =>
    Effect.gen(function* () {
      const server = yield* startWithWorkspace;
      const headers = yield* server.auth.internalSystemHeaders("test");
      const receipt = yield* server.peal.SetByoXAppConfigured(
        new SetByoXAppConfigured({ configured: true, workspaceId: WorkspaceId.make(ws) }),
        { headers },
      );

      expect(receipt.version).toBeGreaterThan(0);
    }).pipe(Effect.scoped),
  );
});
