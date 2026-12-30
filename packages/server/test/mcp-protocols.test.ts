import { ConsistencyTimeout } from "@alchemy.run/domain/View";
import { assert, describe, it } from "@effect/vitest";
import { pealMcpExpose } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { formatMcpErrorHint, withErrorHints } from "../src/mcp/McpErrorHints.ts";
import { startMemoryServer } from "./support/memory-server.ts";

const workspaceId = "ws_mcp_protocols";
const publisher = "publisher_key";
const reader = "reader_key";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const AnswerSchema = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.optionalKey(Schema.Struct({ code: Schema.Finite, message: Schema.String })),
    result: Schema.optionalKey(
      Schema.Struct({
        content: Schema.optionalKey(Schema.Array(Schema.Struct({ text: Schema.String }))),
        isError: Schema.optionalKey(Schema.Boolean),
        protocolVersion: Schema.optionalKey(Schema.String),
        tools: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              annotations: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
              name: Schema.String,
            }),
          ),
        ),
      }),
    ),
  }),
);

const ErrorTextSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const startMcpServer = Effect.gen(function* () {
  const server = yield* startMemoryServer();
  yield* server.signIn("owner_person", "usr_owner");
  yield* server.createWorkspace("owner_person", {
    id: workspaceId,
    name: "mcp-protocols",
    ownerId: "usr_owner",
  });
  yield* server.auth.registerApiKey({
    apiKeyId: ApiKeyId.make("key_publisher"),
    revoked: false,
    role: "editor",
    scopes: ["workspace:read", "workspace:write", "workspace:publish"],
    secret: publisher,
    userId: UserId.make("usr_agent"),
    workspaceId: WorkspaceId.make(workspaceId),
  });
  yield* server.auth.registerApiKey({
    apiKeyId: ApiKeyId.make("key_reader"),
    revoked: false,
    role: "editor",
    scopes: ["workspace:read"],
    secret: reader,
    userId: UserId.make("usr_agent"),
    workspaceId: WorkspaceId.make(workspaceId),
  });

  const post = (message: Schema.Json, headers: Readonly<Record<string, string>>, token: string) =>
    Effect.promise(async () => {
      const response = await server.handler(
        new Request("https://api.peal.example/api/mcp", {
          body: encodeJson(message),
          headers: {
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            ...headers,
          },
          method: "POST",
        }),
      );

      return { headers: response.headers, status: response.status, text: await response.text() };
    });

  const connect = (protocolVersion: string, token = publisher) =>
    Effect.gen(function* () {
      const started = yield* post(
        {
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
            protocolVersion,
          },
        },
        {},
        token,
      );
      assert.strictEqual(started.status, 200);
      const negotiated =
        Schema.decodeSync(AnswerSchema)(started.text).result?.protocolVersion ?? "none";
      const headers = {
        "mcp-protocol-version": negotiated,
        "mcp-session-id": started.headers.get("mcp-session-id") ?? "",
      };
      yield* post({ jsonrpc: "2.0", method: "notifications/initialized" }, headers, token);

      const send = (message: Schema.Json) => post(message, headers, token);
      const listTools = Effect.gen(function* () {
        const listed = yield* send({ id: 2, jsonrpc: "2.0", method: "tools/list", params: {} });
        assert.strictEqual(listed.status, 200);

        return Schema.decodeSync(AnswerSchema)(listed.text).result?.tools ?? [];
      });
      const callTool = (name: string, input: Schema.Json) =>
        Effect.gen(function* () {
          const called = yield* send({
            id: 3,
            jsonrpc: "2.0",
            method: "tools/call",
            params: { arguments: input, name },
          });

          return Schema.decodeSync(AnswerSchema)(called.text).result;
        });
      /** The one text an error holds, as the agent reads it. */
      const failTool = (name: string, input: Schema.Json) =>
        Effect.gen(function* () {
          const result = yield* callTool(name, input);
          assert.strictEqual(result?.isError, true);

          return Schema.decodeSync(ErrorTextSchema)(result?.content?.[0]?.text ?? "");
        });

      return { callTool, failTool, listTools, negotiated, send };
    });

  return { connect };
});

const postInput = (postId: string, platform: string) => ({
  input: {
    idempotencyKey: postId,
    parts: [{ mediaIds: [], text: "Winter menu is out" }],
    postId,
    targets: [{ platform, socialAccountId: "soc_1", targetId: `tgt_${postId}` }],
    workspaceId,
  },
});

describe("MCP protocol versions", () => {
  for (const version of ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]) {
    it.live(`a client that speaks ${version} keeps it for the whole session`, () =>
      Effect.gen(function* () {
        const { connect } = yield* startMcpServer;
        const client = yield* connect(version);
        const tools = yield* client.listTools;

        assert.strictEqual(client.negotiated, version);
        assert.strictEqual(tools.length, pealMcpExpose.length);
      }).pipe(Effect.scoped),
    );
  }

  it.live("a client that asks for a version Peal doesn't know is offered 2025-11-25", () =>
    Effect.gen(function* () {
      const { connect } = yield* startMcpServer;
      const client = yield* connect("2099-01-01");

      assert.strictEqual(client.negotiated, "2025-11-25");
    }).pipe(Effect.scoped),
  );

  it.live("2024-11-05 omits tool annotations while 2025-03-26 includes them", () =>
    Effect.gen(function* () {
      const { connect } = yield* startMcpServer;
      const legacyClient = yield* connect("2024-11-05");
      const legacyTools = yield* legacyClient.listTools;
      const modernClient = yield* connect("2025-03-26");
      const modernTools = yield* modernClient.listTools;

      assert.strictEqual(
        legacyTools.every((tool) => tool.annotations === undefined),
        true,
      );
      assert.strictEqual(
        modernTools.every((tool) => tool.annotations !== undefined),
        true,
      );
    }).pipe(Effect.scoped),
  );

  it.live("one request can't carry several calls past the request limits", () =>
    Effect.gen(function* () {
      const { connect } = yield* startMcpServer;
      const client = yield* connect("2025-03-26");
      const batch = yield* client.send([
        { id: 2, jsonrpc: "2.0", method: "tools/list" },
        { id: 3, jsonrpc: "2.0", method: "tools/list" },
      ]);

      assert.strictEqual(batch.status, 400);
    }).pipe(Effect.scoped),
  );
});

describe("MCP tool annotations", () => {
  it.live("tell reads, additions and the one destructive command apart", () =>
    Effect.gen(function* () {
      const { connect } = yield* startMcpServer;
      const client = yield* connect("2025-11-25");
      const tools = yield* client.listTools;
      const read = {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
        readOnlyHint: true,
      };
      const write = { ...read, readOnlyHint: false };
      const exceptions = new Map([
        ["CancelPost", { ...write, destructiveHint: true }],
        ["SchedulePost", { ...write, openWorldHint: true }],
      ]);

      assert.deepStrictEqual(
        Object.fromEntries(tools.map(({ annotations, name }) => [name, annotations])),
        Object.fromEntries(
          pealMcpExpose.map((tool) =>
            tool.endsWith(".get")
              ? [`Peal_${tool.replace(".get", "_get")}`, read]
              : [`Peal_${tool}_send`, exceptions.get(tool) ?? write],
          ),
        ),
      );
    }).pipe(Effect.scoped),
  );
});

describe("MCP error hints", () => {
  it.live("say what to do next, beside the failure's own fields", () =>
    Effect.gen(function* () {
      const { connect } = yield* startMcpServer;
      const agent = yield* connect("2025-06-18");
      const readOnlyAgent = yield* connect("2025-06-18", reader);
      const draft = postInput("post_menu", "youtube");
      const created = yield* agent.callTool("Peal_CreatePost_send", draft);
      assert.strictEqual(created?.isError, false);

      const refused = yield* readOnlyAgent.failTool(
        "Peal_CreatePost_send",
        postInput("post_other", "linkedin"),
      );
      const repeated = yield* agent.failTool("Peal_CreatePost_send", draft);
      const unapproved = yield* agent.failTool("Peal_SchedulePost_send", {
        input: {
          postId: "post_menu",
          scheduledAt: "2030-01-01T09:00:00.000Z",
          timeZone: "UTC",
          workspaceId,
        },
      });
      const unread = yield* agent.failTool("Peal_WorkspaceAds_get", { key: workspaceId });

      assert.deepStrictEqual(refused, {
        _tag: "Forbidden",
        reason: "Token lacks required API/MCP scope.",
        ...formatMcpErrorHint("FORBIDDEN_SCOPE", "Token lacks required API/MCP scope."),
      });
      assert.strictEqual(repeated["_tag"], "PostAlreadyExists");
      assert.strictEqual(repeated["code"], "CONFLICT");
      assert.strictEqual(repeated["retryable"], false);
      assert.match(String(repeated["hint"]), /the first call worked/u);
      assert.strictEqual(unapproved["_tag"], "HumanSessionRequired");
      assert.strictEqual(unapproved["code"], "HUMAN_SESSION_REQUIRED");
      assert.strictEqual(unapproved["retryable"], false);
      assert.match(String(unapproved["hint"]), /schedule a YouTube post.*Ask a person/u);
      assert.strictEqual(unread["code"], "FORBIDDEN_SCOPE");
    }).pipe(Effect.scoped),
  );

  it("mark only what may work later as worth trying again", () => {
    assert.isTrue(formatMcpErrorHint("RATE_LIMITED", "Too many requests.").retryable);
    assert.match(formatMcpErrorHint("RATE_LIMITED", "Too many requests.").hint, /Retry-After/u);
    assert.isTrue(formatMcpErrorHint("UPSTREAM_UNAVAILABLE", "No answer.").retryable);
    assert.isFalse(formatMcpErrorHint("HUMAN_SESSION_REQUIRED", "Not for agents.").retryable);
  });

  it("don't ask for a saved change again when only the lists are behind", () => {
    const behind = new ConsistencyTimeout({
      key: workspaceId,
      stream: "Post/post_menu",
      version: 1,
      view: "WorkspacePosts",
    });
    const hintOf = (kind: "Command" | "Read") =>
      Schema.decodeUnknownSync(Schema.Struct({ hint: Schema.String, retryable: Schema.Boolean }))(
        Schema.encodeSync(withErrorHints(ConsistencyTimeout, kind))(behind),
      );

    assert.isTrue(hintOf("Read").retryable);
    assert.isFalse(hintOf("Command").retryable);
    assert.match(hintOf("Command").hint, /don't send the change again/u);
  });
});
