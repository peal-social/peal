import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import {
  workflowsActivate,
  workflowsCreate,
  workflowsDuplicate,
  workflowsGet,
  workflowsGetVersion,
  workflowsList,
  workflowsListExecutionEvents,
  workflowsListExecutions,
  workflowsListVersions,
  workflowsPause,
  workflowsRemove,
  workflowsRestoreVersion,
  workflowsRunTest,
  workflowsTrigger,
  workflowsUpdate,
} from "@peal-social/sdk";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers?: Record<string, string>) =>
  (headers === undefined ? request : HttpClientRequest.setHeaders(request, headers)).pipe(
    HttpClient.execute,
    Effect.flatMap((response) =>
      response.status === 204
        ? Effect.succeed({ status: response.status, body: null as any })
        : Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const sampleGraph = (greeting: string) => ({
  trigger: { type: "inbound_message" as const, keywords: ["pricing"] },
  nodes: [
    { id: "n-trigger", type: "trigger" as const },
    {
      id: "n-var",
      type: "set_variable" as const,
      config: { variable: "planName", value: "Starter" },
    },
    {
      id: "n-msg",
      type: "send_message" as const,
      config: { text: `${greeting} ({{planName}})` },
    },
    { id: "n-end", type: "end" as const },
  ],
  edges: [
    { id: "e1", source: "n-trigger", target: "n-var" },
    { id: "e2", source: "n-var", target: "n-msg" },
    { id: "e3", source: "n-msg", target: "n-end" },
  ],
  cooldownHours: 2,
});

describe("public REST API /api/v1/workflows", () => {
  it.live(
    "supports graph validation, CRUD, active edit lock, versions/restore, duplicate, dry-run & API trigger with event timeline, unified surfacing, and SDK exports",
    () =>
      Effect.gen(function* () {
        for (const fn of [
          workflowsList,
          workflowsCreate,
          workflowsGet,
          workflowsUpdate,
          workflowsRemove,
          workflowsActivate,
          workflowsPause,
          workflowsDuplicate,
          workflowsListVersions,
          workflowsGetVersion,
          workflowsRestoreVersion,
          workflowsRunTest,
          workflowsTrigger,
          workflowsListExecutions,
          workflowsListExecutionEvents,
        ]) {
          assert.strictEqual(typeof fn, "function");
        }

        const workspaceId = WorkspaceId.make("ws-pub-workflows");
        const owner = yield* openWorkspace(workspaceId);
        const readOnly = yield* keyOf(owner, workspaceId, ["automations:read"]);
        const auth = yield* keyOf(owner, workspaceId, ["automations:read", "automations:manage"]);
        const headers = { ...auth, "peal-workspace": workspaceId };
        const readHeaders = { ...readOnly, "peal-workspace": workspaceId };

        // 1. Static graph validator rejects HUMAN_AGENT tag and unreachable nodes with 422
        const badGraph = yield* call(
          HttpClientRequest.post("/api/v1/workflows").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Invalid workflow",
              graph: {
                trigger: { type: "inbound_message" },
                nodes: [
                  { id: "n-trigger", type: "trigger" },
                  { id: "n-msg", type: "send_message", config: { text: "Hi", tag: "HUMAN_AGENT" } },
                ],
                edges: [{ id: "e1", source: "n-trigger", target: "n-msg" }],
              },
            }),
          ),
          headers,
        );
        assert.strictEqual(badGraph.status, 422);

        // 2. Create draft workflow (v1)
        const created = yield* call(
          HttpClientRequest.post("/api/v1/workflows").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Pricing concierge",
              graph: sampleGraph("Hello v1"),
            }),
          ),
          headers,
        );
        assert.strictEqual(created.status, 201);
        const workflowId: string = created.body.id;
        assert.strictEqual(created.body.status, "draft");
        assert.strictEqual(created.body.version, 1);

        // 3. Update while draft (v2) with If-Match
        const updated = yield* call(
          HttpClientRequest.patch(`/api/v1/workflows/${workflowId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Pricing concierge v2",
              graph: sampleGraph("Hello v2"),
            }),
          ),
          { ...headers, "if-match": '"1"' },
        );
        assert.strictEqual(updated.status, 200);
        assert.strictEqual(updated.body.version, 2);

        const stale = yield* call(
          HttpClientRequest.patch(`/api/v1/workflows/${workflowId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Stale edit",
              graph: sampleGraph("Stale"),
            }),
          ),
          { ...headers, "if-match": '"1"' },
        );
        assert.strictEqual(stale.status, 412);

        // 4. Activate & verify active edit lock (409) + unified surfacing
        const activated = yield* call(
          HttpClientRequest.post(`/api/v1/workflows/${workflowId}/activate`),
          headers,
        );
        assert.strictEqual(activated.status, 200);
        assert.strictEqual(activated.body.status, "active");

        const blockedEdit = yield* call(
          HttpClientRequest.patch(`/api/v1/workflows/${workflowId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Blocked while active",
              graph: sampleGraph("Blocked"),
            }),
          ),
          headers,
        );
        assert.strictEqual(blockedEdit.status, 409);

        yield* eventually(
          call(HttpClientRequest.get("/api/v1/workflows?status=active"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some((item: { id: string }) => item.id === workflowId),
        );

        const unified = yield* eventually(
          call(HttpClientRequest.get("/api/v1/automations?kind=workflow"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some(
              (item: { id: string; kind: string }) =>
                item.id === workflowId && item.kind === "workflow",
            ),
        );
        assert.strictEqual(unified.status, 200);

        // 5. Version history & restore (pause first, then restore v1 -> creates v3)
        const versionsRes = yield* call(
          HttpClientRequest.get(`/api/v1/workflows/${workflowId}/versions`),
          readHeaders,
        );
        assert.strictEqual(versionsRes.status, 200);
        assert.strictEqual(versionsRes.body.versions.length, 2);

        const v1Res = yield* call(
          HttpClientRequest.get(`/api/v1/workflows/${workflowId}/versions/1`),
          readHeaders,
        );
        assert.strictEqual(v1Res.status, 200);
        assert.strictEqual(v1Res.body.name, "Pricing concierge");

        const paused = yield* call(
          HttpClientRequest.post(`/api/v1/workflows/${workflowId}/pause`),
          headers,
        );
        assert.strictEqual(paused.status, 200);

        const restored = yield* call(
          HttpClientRequest.post(`/api/v1/workflows/${workflowId}/versions/1/restore`),
          headers,
        );
        assert.strictEqual(restored.status, 200);
        assert.strictEqual(restored.body.version, 3);
        assert.strictEqual(restored.body.name, "Pricing concierge");

        // 6. Duplicate workflow
        const duplicated = yield* call(
          HttpClientRequest.post(`/api/v1/workflows/${workflowId}/duplicate`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Pricing clone" }),
          ),
          headers,
        );
        assert.strictEqual(duplicated.status, 201);
        assert.strictEqual(duplicated.body.name, "Pricing clone");
        assert.strictEqual(duplicated.body.status, "draft");
        assert.strictEqual(duplicated.body.version, 1);

        // 7. Manual dry-run test execution (`POST /executions`) + timeline events
        const testExec = yield* call(
          HttpClientRequest.post(`/api/v1/workflows/${workflowId}/executions`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              contactId: "contact-demo",
              variables: { lastMessage: "pricing please" },
            }),
          ),
          headers,
        );
        assert.strictEqual(testExec.status, 201);
        assert.strictEqual(testExec.body.status, "completed");
        assert.strictEqual(testExec.body.testMode, true);
        const testExecId: string = testExec.body.id;

        const eventsRes = yield* call(
          HttpClientRequest.get(`/api/v1/workflows/${workflowId}/executions/${testExecId}/events`),
          readHeaders,
        );
        assert.strictEqual(eventsRes.status, 200);
        assert.isAtLeast(eventsRes.body.events.length, 3);

        // 8. Live API trigger (`POST /trigger`) + list executions
        const liveExec = yield* call(
          HttpClientRequest.post(`/api/v1/workflows/${workflowId}/trigger`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              contactId: "contact-live",
              variables: { source: "checkout" },
            }),
          ),
          headers,
        );
        assert.strictEqual(liveExec.status, 201);
        assert.strictEqual(liveExec.body.testMode, false);

        const execList = yield* call(
          HttpClientRequest.get(`/api/v1/workflows/${workflowId}/executions`),
          readHeaders,
        );
        assert.strictEqual(execList.status, 200);
        assert.strictEqual(execList.body.items.length, 2);

        // 9. Delete workflow
        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/workflows/${workflowId}`),
          headers,
        );
        assert.strictEqual(deleted.status, 204);

        const gone = yield* call(
          HttpClientRequest.get(`/api/v1/workflows/${workflowId}`),
          readHeaders,
        );
        assert.strictEqual(gone.status, 404);
      }).pipe(Effect.provide(served())),
  );
});
