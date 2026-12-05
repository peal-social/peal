import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import {
  automationsActions,
  automationsActivate,
  automationsCatalog,
  automationsCreate,
  automationsGet,
  automationsGetRun,
  automationsList,
  automationsListChecks,
  automationsListRuns,
  automationsPause,
  automationsPreview,
  automationsPreviewSpec,
  automationsRemove,
  automationsTest,
  automationsTestSample,
  automationsUpdate,
} from "@peal-social/sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationsEventBridge } from "../src/Automations/EventBridge.ts";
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

describe("public REST API /api/v1/automations", () => {
  it.live(
    "supports catalog, CRUD with If-Match concurrency, lifecycle, preview/test, event dispatch, and SDK exports",
    () =>
      Effect.gen(function* () {
        // Confirm generated SDK exports every automations operation.
        for (const fn of [
          automationsCatalog,
          automationsList,
          automationsCreate,
          automationsGet,
          automationsUpdate,
          automationsRemove,
          automationsActivate,
          automationsPause,
          automationsListRuns,
          automationsGetRun,
          automationsListChecks,
          automationsActions,
          automationsTestSample,
          automationsTest,
          automationsPreviewSpec,
          automationsPreview,
        ]) {
          assert.strictEqual(typeof fn, "function");
        }

        const workspaceId = WorkspaceId.make("ws-pub-automations");
        const owner = yield* openWorkspace(workspaceId);
        const readOnlyAuth = yield* keyOf(owner, workspaceId, ["automations:read"]);
        const auth = yield* keyOf(owner, workspaceId, ["automations:read", "automations:manage"]);
        const headers = { ...auth, "peal-workspace": workspaceId };
        const readHeaders = { ...readOnlyAuth, "peal-workspace": workspaceId };

        // 1. Catalog endpoint
        const catalogRes = yield* call(
          HttpClientRequest.get("/api/v1/automations/catalog"),
          readHeaders,
        );
        assert.strictEqual(catalogRes.status, 200);
        assert.isTrue(catalogRes.body.triggers.length >= 2);
        assert.isTrue(catalogRes.body.steps.length >= 3);

        // 2. Preview an unsaved spec
        const eventSpec = {
          name: "Alert on failed post",
          kind: "event" as const,
          trigger: {
            type: "event" as const,
            event: "post.failed" as const,
            filter: [{ fact: "post.platform", operator: "eq" as const, value: "instagram" }],
          },
          cooldownSeconds: 3600,
          steps: [
            {
              type: "notify.send" as const,
              channel: "email" as const,
              target: "ops@example.com",
              title: "Post failed",
              message: "Post {{post.id}} failed on {{post.platform}}",
            },
          ],
        };

        const previewUnsaved = yield* call(
          HttpClientRequest.post("/api/v1/automations/preview").pipe(
            HttpClientRequest.bodyJsonUnsafe({ spec: eventSpec }),
          ),
          readHeaders,
        );
        assert.strictEqual(previewUnsaved.status, 200);
        assert.strictEqual(previewUnsaved.body.matched, true);
        assert.strictEqual(previewUnsaved.body.plannedSteps.length, 1);

        // 3. Read-only key cannot create (403)
        const forbiddenCreate = yield* call(
          HttpClientRequest.post("/api/v1/automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({ ...eventSpec, activate: true }),
          ),
          readHeaders,
        );
        assert.strictEqual(forbiddenCreate.status, 403);

        // 4. Create an active event automation
        const created = yield* call(
          HttpClientRequest.post("/api/v1/automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({ ...eventSpec, activate: true }),
          ),
          headers,
        );
        assert.strictEqual(created.status, 201);
        const automationId: string = created.body.id;
        assert.strictEqual(created.body.status, "active");
        assert.strictEqual(created.body.version, 1);

        // 5. Get & List (wait for AutomationLedger projection flush)
        const fetched = yield* call(
          HttpClientRequest.get(`/api/v1/automations/${automationId}`),
          readHeaders,
        );
        assert.strictEqual(fetched.status, 200);
        assert.strictEqual(fetched.body.id, automationId);

        const listed = yield* eventually(
          call(HttpClientRequest.get("/api/v1/automations?kind=event&status=active"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some((item: { id: string }) => item.id === automationId),
        );
        assert.strictEqual(listed.status, 200);

        // 6. Optimistic concurrency via If-Match
        const patchedOk = yield* call(
          HttpClientRequest.patch(`/api/v1/automations/${automationId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              ...eventSpec,
              name: "Alert on failed post (v2)",
            }),
          ),
          { ...headers, "if-match": '"1"' },
        );
        assert.strictEqual(patchedOk.status, 200);
        assert.strictEqual(patchedOk.body.version, 2);

        const patchedStale = yield* call(
          HttpClientRequest.patch(`/api/v1/automations/${automationId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              ...eventSpec,
              name: "Should conflict",
            }),
          ),
          { ...headers, "if-match": '"1"' },
        );
        assert.strictEqual(patchedStale.status, 412);

        // 7. Test sample, test run, and saved preview
        const sampleRes = yield* call(
          HttpClientRequest.get(`/api/v1/automations/${automationId}/test/sample`),
          readHeaders,
        );
        assert.strictEqual(sampleRes.status, 200);
        assert.strictEqual(sampleRes.body.triggerType, "post.failed");

        const testRes = yield* call(
          HttpClientRequest.post(`/api/v1/automations/${automationId}/test`).pipe(
            HttpClientRequest.bodyJsonUnsafe({}),
          ),
          readHeaders,
        );
        assert.strictEqual(testRes.status, 200);
        assert.strictEqual(testRes.body.matched, true);

        const previewSaved = yield* call(
          HttpClientRequest.post(`/api/v1/automations/${automationId}/preview`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              sample: { post: { id: "post_custom", platform: "linkedin" } },
            }),
          ),
          readHeaders,
        );
        assert.strictEqual(previewSaved.status, 200);
        assert.strictEqual(previewSaved.body.matched, false);

        // 8. Dispatch an announcement event via bridge -> runs & actions recorded, redelivery deduped
        const bridge = yield* AutomationsEventBridge;
        const eventPayload = {
          workspaceId,
          type: "post.failed" as const,
          eventId: "evt-pub-1",
          resourceId: "post_live_1",
          occurredAt: DateTime.makeUnsafe("2026-12-05T12:00:00Z"),
          facts: {
            post: { id: "post_live_1", platform: "instagram" },
            error: { reason: "token_expired" },
          },
        };
        yield* bridge.dispatch(eventPayload);
        // Redeliver identical eventId -> must not create duplicate run
        yield* bridge.dispatch(eventPayload);

        const runsRes = yield* call(
          HttpClientRequest.get(`/api/v1/automations/${automationId}/runs`),
          readHeaders,
        );
        assert.strictEqual(runsRes.status, 200);
        assert.strictEqual(runsRes.body.items.length, 1);
        const runId: string = runsRes.body.items[0].id;
        assert.strictEqual(runsRes.body.items[0].status, "succeeded");

        const runDetail = yield* call(
          HttpClientRequest.get(`/api/v1/automations/${automationId}/runs/${runId}`),
          readHeaders,
        );
        assert.strictEqual(runDetail.status, 200);
        assert.strictEqual(runDetail.body.id, runId);

        const actionsRes = yield* call(
          HttpClientRequest.get(`/api/v1/automations/actions?automationId=${automationId}`),
          readHeaders,
        );
        assert.strictEqual(actionsRes.status, 200);
        assert.strictEqual(actionsRes.body.items.length, 1);
        assert.strictEqual(actionsRes.body.items[0].stepType, "notify.send");

        // 9. Pause & reactivate
        const paused = yield* call(
          HttpClientRequest.post(`/api/v1/automations/${automationId}/pause`),
          headers,
        );
        assert.strictEqual(paused.status, 200);
        assert.strictEqual(paused.body.status, "paused");

        const reactivated = yield* call(
          HttpClientRequest.post(`/api/v1/automations/${automationId}/activate`),
          headers,
        );
        assert.strictEqual(reactivated.status, 200);
        assert.strictEqual(reactivated.body.status, "active");

        // 10. Create scheduled post-check automation & check endpoint
        const scheduledCreated = yield* call(
          HttpClientRequest.post("/api/v1/automations").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Boost viral posts",
              kind: "schedule",
              trigger: {
                type: "schedule",
                every: "1h",
                subjects: { each: "post", publishedWithin: "48h" },
                filter: [{ fact: "metrics.likes", operator: "gte", value: 100 }],
              },
              maxChangesPerDay: 3,
              steps: [
                {
                  type: "ads.boost_post",
                  adAccountId: "ad_acct_1",
                  budgetAmount: 2500,
                  budgetKind: "daily",
                  currency: "USD",
                  durationDays: 3,
                },
              ],
              activate: true,
            }),
          ),
          headers,
        );
        assert.strictEqual(scheduledCreated.status, 201);
        const scheduledId: string = scheduledCreated.body.id;

        const checksRes = yield* call(
          HttpClientRequest.get(`/api/v1/automations/${scheduledId}/checks`),
          readHeaders,
        );
        assert.strictEqual(checksRes.status, 200);
        assert.isTrue(Array.isArray(checksRes.body.items));

        // 11. Delete & verify 404
        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/automations/${automationId}`),
          headers,
        );
        assert.strictEqual(deleted.status, 204);

        const afterDelete = yield* call(
          HttpClientRequest.get(`/api/v1/automations/${automationId}`),
          readHeaders,
        );
        assert.strictEqual(afterDelete.status, 404);
      }).pipe(Effect.provide(served())),
  );
});
