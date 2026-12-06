import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import {
  automationsApproveRequest,
  automationsCreateTemplate,
  automationsGetApproval,
  automationsGetTemplate,
  automationsInstallTemplate,
  automationsListApprovals,
  automationsListTemplates,
  automationsRejectRequest,
  automationsRemoveTemplate,
  automationsUpdateTemplate,
} from "@peal-social/sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationsEventBridge } from "../src/Automations/EventBridge.ts";
import { servePeal } from "../src/Http.ts";
import { type Email, Mailer } from "../src/Mail/Mailer.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

const served = (sentMail?: Array<Email>) => {
  const mailer =
    sentMail === undefined
      ? undefined
      : Layer.succeed(
          Mailer,
          Mailer.of({
            send: (email) =>
              Effect.sync(() => {
                sentMail.push(email);
              }),
          }),
        );
  const host = pealInMemory(mailer === undefined ? {} : { mailer });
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

describe("public REST API /api/v1/automations/{id}/approvals & /api/v1/automations/templates", () => {
  it.live(
    "supports human-in-the-loop approval.request approve/reject, built-in & custom template CRUD, multi-target install 201/207, and SDK exports",
    () =>
      Effect.gen(function* () {
        for (const fn of [
          automationsListApprovals,
          automationsGetApproval,
          automationsApproveRequest,
          automationsRejectRequest,
          automationsListTemplates,
          automationsCreateTemplate,
          automationsGetTemplate,
          automationsUpdateTemplate,
          automationsRemoveTemplate,
          automationsInstallTemplate,
        ]) {
          assert.strictEqual(typeof fn, "function");
        }

        const workspaceId = WorkspaceId.make("ws-pub-appr-tpl");
        const owner = yield* openWorkspace(workspaceId);
        const readOnly = yield* keyOf(owner, workspaceId, ["automations:read"]);
        const auth = yield* keyOf(owner, workspaceId, [
          "automations:read",
          "automations:manage",
          "automations:approve",
        ]);
        const headers = { ...auth, "peal-workspace": workspaceId };
        const readHeaders = { ...readOnly, "peal-workspace": workspaceId };

        // 1. Create active automation with an `approval.request` step followed by `notify.send`
        const createdAuto = yield* call(
          HttpClientRequest.post("/api/v1/automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Approval-gated alert",
              kind: "event",
              activate: true,
              trigger: { type: "event", event: "post.failed" },
              steps: [
                {
                  type: "approval.request",
                  title: "Approve alert for {{post.id}}",
                  summary: "Post failed on {{post.platform}}",
                  expiresIn: "24h",
                },
                {
                  type: "notify.send",
                  channel: "email",
                  target: "ops@example.com",
                  message: "Escalated {{post.id}}",
                },
              ],
            }),
          ),
          headers,
        );
        assert.strictEqual(createdAuto.status, 201);
        const automationId: string = createdAuto.body.id;

        yield* eventually(
          call(HttpClientRequest.get("/api/v1/automations?status=active"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some((item: { id: string }) => item.id === automationId),
        );

        // 2. Dispatch two events via AutomationsEventBridge -> opens two pending approval requests
        const bridge = yield* AutomationsEventBridge;
        const now = yield* DateTime.now;
        yield* bridge.dispatch({
          eventId: "evt-pub-appr-1",
          workspaceId,
          type: "post.failed",
          occurredAt: now,
          resourceId: "post-1",
          facts: { post: { id: "post-1", platform: "instagram" } },
        });
        yield* bridge.dispatch({
          eventId: "evt-pub-appr-2",
          workspaceId,
          type: "post.failed",
          occurredAt: now,
          resourceId: "post-2",
          facts: { post: { id: "post-2", platform: "linkedin" } },
        });

        const approvalsRes = yield* eventually(
          call(
            HttpClientRequest.get(`/api/v1/automations/${automationId}/approvals?status=pending`),
            readHeaders,
          ),
          (res) => res.status === 200 && res.body.items.length === 2,
        );
        const appr1Id: string = approvalsRes.body.items[0].id;
        const appr2Id: string = approvalsRes.body.items[1].id;

        // Get single approval
        const gotAppr = yield* call(
          HttpClientRequest.get(`/api/v1/automations/${automationId}/approvals/${appr1Id}`),
          readHeaders,
        );
        assert.strictEqual(gotAppr.status, 200);
        assert.strictEqual(gotAppr.body.status, "pending");

        // Approve #1 -> 200, then double-approve -> 409
        const approved = yield* call(
          HttpClientRequest.post(
            `/api/v1/automations/${automationId}/approvals/${appr1Id}/approve`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ note: "Ship it" })),
          headers,
        );
        assert.strictEqual(approved.status, 200);
        assert.strictEqual(approved.body.status, "approved");

        const doubleApprove = yield* call(
          HttpClientRequest.post(
            `/api/v1/automations/${automationId}/approvals/${appr1Id}/approve`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({})),
          headers,
        );
        assert.strictEqual(doubleApprove.status, 409);

        // Reject #2 -> 200
        const rejected = yield* call(
          HttpClientRequest.post(
            `/api/v1/automations/${automationId}/approvals/${appr2Id}/reject`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ reason: "Not needed" })),
          headers,
        );
        assert.strictEqual(rejected.status, 200);
        assert.strictEqual(rejected.body.status, "rejected");

        // 3. Built-in templates listed & immutable (409 on PATCH/DELETE)
        const listTpl = yield* call(
          HttpClientRequest.get("/api/v1/automations/templates"),
          readHeaders,
        );
        assert.strictEqual(listTpl.status, 200);
        assert.isAtLeast(listTpl.body.items.length, 6);

        const editBuiltIn = yield* call(
          HttpClientRequest.patch(
            "/api/v1/automations/templates/tpl_builtin_failed_post_alert",
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ name: "Cannot change" })),
          headers,
        );
        assert.strictEqual(editBuiltIn.status, 409);

        // 4. Multi-target install of built-in template: all valid -> 201 Created
        const install201 = yield* call(
          HttpClientRequest.post(
            "/api/v1/automations/templates/tpl_builtin_failed_post_alert/install",
          ).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              targets: [
                {
                  name: "Ops alert A",
                  activate: true,
                  overrides: { targetEmail: "ops-a@example.com" },
                },
                {
                  name: "Ops alert B",
                  activate: false,
                  overrides: { targetEmail: "ops-b@example.com" },
                },
              ],
            }),
          ),
          headers,
        );
        assert.strictEqual(install201.status, 201);
        assert.strictEqual(install201.body.outcome, "created");
        assert.strictEqual(install201.body.succeededCount, 2);
        assert.strictEqual(install201.body.failedCount, 0);

        // 5. Custom template CRUD + partial multi-target install -> 207 Multi-Status
        const createdTpl = yield* call(
          HttpClientRequest.post("/api/v1/automations/templates").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Webhook failure forwarder",
              category: "alerts",
              kind: "event",
              tags: ["webhook"],
              spec: {
                name: "Forward failed post",
                kind: "event",
                trigger: { type: "event", event: "post.failed" },
                steps: [{ type: "webhook.call", url: "{{webhookUrl}}" }],
              },
            }),
          ),
          headers,
        );
        assert.strictEqual(createdTpl.status, 201);
        const tplId: string = createdTpl.body.id;

        const patchedTpl = yield* call(
          HttpClientRequest.patch(`/api/v1/automations/templates/${tplId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Webhook forwarder v2" }),
          ),
          headers,
        );
        assert.strictEqual(patchedTpl.status, 200);
        assert.strictEqual(patchedTpl.body.name, "Webhook forwarder v2");

        // Target 0 uses valid HTTPS URL, Target 1 uses invalid HTTP URL -> 207 Multi-Status!
        const install207 = yield* call(
          HttpClientRequest.post(`/api/v1/automations/templates/${tplId}/install`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              targets: [
                {
                  name: "Good target",
                  overrides: { webhookUrl: "https://hooks.example.com/ok" },
                },
                {
                  name: "Bad HTTP target",
                  overrides: { webhookUrl: "http://insecure.example.com/nope" },
                },
              ],
            }),
          ),
          headers,
        );
        assert.strictEqual(install207.status, 207);
        assert.strictEqual(install207.body.outcome, "partial");
        assert.strictEqual(install207.body.succeededCount, 1);
        assert.strictEqual(install207.body.failedCount, 1);
        assert.strictEqual(install207.body.results[0].ok, true);
        assert.strictEqual(install207.body.results[1].ok, false);

        // Delete custom template
        const deletedTpl = yield* call(
          HttpClientRequest.delete(`/api/v1/automations/templates/${tplId}`),
          headers,
        );
        assert.strictEqual(deletedTpl.status, 204);

        const goneTpl = yield* call(
          HttpClientRequest.get(`/api/v1/automations/templates/${tplId}`),
          readHeaders,
        );
        assert.strictEqual(goneTpl.status, 404);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "replaying POST /approve with the same Idempotency-Key executes remainingSteps at most once",
    () => {
      const sentMail: Array<Email> = [];
      return Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-pub-appr-idem");
        const owner = yield* openWorkspace(workspaceId);
        const readOnly = yield* keyOf(owner, workspaceId, ["automations:read"]);
        const auth = yield* keyOf(owner, workspaceId, [
          "automations:read",
          "automations:manage",
          "automations:approve",
        ]);
        const headers = { ...auth, "peal-workspace": workspaceId };
        const readHeaders = { ...readOnly, "peal-workspace": workspaceId };

        const createdAuto = yield* call(
          HttpClientRequest.post("/api/v1/automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Idempotent approval alert",
              kind: "event",
              activate: true,
              trigger: { type: "event", event: "post.failed" },
              steps: [
                {
                  type: "approval.request",
                  title: "Approve alert for {{post.id}}",
                  expiresIn: "24h",
                },
                {
                  type: "notify.send",
                  channel: "email",
                  target: "ops-idem@example.com",
                  message: "Escalated {{post.id}}",
                },
              ],
            }),
          ),
          headers,
        );
        assert.strictEqual(createdAuto.status, 201);
        const automationId: string = createdAuto.body.id;

        yield* eventually(
          call(HttpClientRequest.get("/api/v1/automations?status=active"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some((item: { id: string }) => item.id === automationId),
        );

        const bridge = yield* AutomationsEventBridge;
        const now = yield* DateTime.now;
        yield* bridge.dispatch({
          eventId: "evt-pub-appr-idem-1",
          workspaceId,
          type: "post.failed",
          occurredAt: now,
          resourceId: "post-idem-1",
          facts: { post: { id: "post-idem-1", platform: "instagram" } },
        });

        const approvalsRes = yield* eventually(
          call(
            HttpClientRequest.get(`/api/v1/automations/${automationId}/approvals?status=pending`),
            readHeaders,
          ),
          (res) => res.status === 200 && res.body.items.length === 1,
        );
        const approvalId: string = approvalsRes.body.items[0].id;

        const idemHeaders = { ...headers, "idempotency-key": "approve-retry-key-1" };
        const first = yield* call(
          HttpClientRequest.post(
            `/api/v1/automations/${automationId}/approvals/${approvalId}/approve`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ note: "Ship it once" })),
          idemHeaders,
        );
        assert.strictEqual(first.status, 200);
        assert.strictEqual(first.body.status, "approved");

        const replay = yield* call(
          HttpClientRequest.post(
            `/api/v1/automations/${automationId}/approvals/${approvalId}/approve`,
          ).pipe(HttpClientRequest.bodyJsonUnsafe({ note: "Ship it once" })),
          idemHeaders,
        );
        assert.strictEqual(replay.status, 200);
        assert.strictEqual(replay.body.status, "approved");

        const alertEmails = sentMail.filter((m) => m.to === "ops-idem@example.com");
        assert.strictEqual(alertEmails.length, 1);
      }).pipe(Effect.provide(served(sentMail)));
    },
  );
});
