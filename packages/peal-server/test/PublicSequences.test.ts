import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import {
  sequencesActivate,
  sequencesCreate,
  sequencesEnroll,
  sequencesGet,
  sequencesList,
  sequencesListEnrollments,
  sequencesPause,
  sequencesRemove,
  sequencesUnenroll,
  sequencesUpdate,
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

describe("public REST API /api/v1/sequences", () => {
  it.live(
    "supports full CRUD, If-Match concurrency, HUMAN_AGENT 422, activate/pause, enroll/unenroll, unified /api/v1/automations?kind=sequence surfacing, and SDK exports",
    () =>
      Effect.gen(function* () {
        for (const fn of [
          sequencesList,
          sequencesCreate,
          sequencesGet,
          sequencesUpdate,
          sequencesRemove,
          sequencesActivate,
          sequencesPause,
          sequencesEnroll,
          sequencesUnenroll,
          sequencesListEnrollments,
        ]) {
          assert.strictEqual(typeof fn, "function");
        }

        const workspaceId = WorkspaceId.make("ws-pub-sequences");
        const owner = yield* openWorkspace(workspaceId);
        const readOnly = yield* keyOf(owner, workspaceId, ["automations:read"]);
        const auth = yield* keyOf(owner, workspaceId, ["automations:read", "automations:manage"]);
        const headers = { ...auth, "peal-workspace": workspaceId };
        const readHeaders = { ...readOnly, "peal-workspace": workspaceId };

        // 1. Reject HUMAN_AGENT tag with 422
        const badSeq = yield* call(
          HttpClientRequest.post("/api/v1/sequences").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Bad tag sequence",
              steps: [{ after: "0m", text: "Hello", tag: "HUMAN_AGENT" }],
            }),
          ),
          headers,
        );
        assert.strictEqual(badSeq.status, 422);

        // 2. Create draft sequence with DM + WhatsApp template steps
        const spec = {
          name: "Welcome drip",
          stopOn: ["reply" as const],
          steps: [
            { after: "0m", channel: "dm" as const, text: "Welcome to our community!" },
            {
              after: "1d",
              channel: "whatsapp_template" as const,
              template: { name: "onboarding_day1", language: "en_US", parameters: ["Guide"] },
            },
          ],
        };
        const created = yield* call(
          HttpClientRequest.post("/api/v1/sequences").pipe(HttpClientRequest.bodyJsonUnsafe(spec)),
          headers,
        );
        assert.strictEqual(created.status, 201);
        const sequenceId: string = created.body.id;
        assert.strictEqual(created.body.status, "draft");
        assert.strictEqual(created.body.version, 1);

        // 3. Cannot enroll while draft (409 SequenceNotActive)
        const enrollDraft = yield* call(
          HttpClientRequest.post(`/api/v1/sequences/${sequenceId}/enroll`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ contactId: "contact-1" }),
          ),
          headers,
        );
        assert.strictEqual(enrollDraft.status, 409);

        // 4. Activate & verify surfaced in both /api/v1/sequences and /api/v1/automations?kind=sequence
        const activated = yield* call(
          HttpClientRequest.post(`/api/v1/sequences/${sequenceId}/activate`),
          headers,
        );
        assert.strictEqual(activated.status, 200);
        assert.strictEqual(activated.body.status, "active");
        assert.strictEqual(activated.body.version, 2);

        yield* eventually(
          call(HttpClientRequest.get("/api/v1/sequences?status=active"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some((item: { id: string }) => item.id === sequenceId),
        );

        const unified = yield* eventually(
          call(HttpClientRequest.get("/api/v1/automations?kind=sequence"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some(
              (item: { id: string; kind: string }) =>
                item.id === sequenceId && item.kind === "sequence",
            ),
        );
        assert.strictEqual(unified.status, 200);

        // 5. Optimistic concurrency via If-Match
        const patched = yield* call(
          HttpClientRequest.patch(`/api/v1/sequences/${sequenceId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ ...spec, name: "Welcome drip v3" }),
          ),
          { ...headers, "if-match": '"2"' },
        );
        assert.strictEqual(patched.status, 200);
        assert.strictEqual(patched.body.version, 3);

        const stalePatch = yield* call(
          HttpClientRequest.patch(`/api/v1/sequences/${sequenceId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ ...spec, name: "Stale" }),
          ),
          { ...headers, "if-match": '"2"' },
        );
        assert.strictEqual(stalePatch.status, 412);

        // 6. Enroll contact & list enrollments
        const enrolled = yield* call(
          HttpClientRequest.post(`/api/v1/sequences/${sequenceId}/enroll`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              contactId: "contact-1",
              platform: "whatsapp",
              conversationId: "conv-1",
            }),
          ),
          headers,
        );
        assert.strictEqual(enrolled.status, 201);
        assert.strictEqual(enrolled.body.status, "active");
        assert.strictEqual(enrolled.body.contactId, "contact-1");

        const enrollmentsRes = yield* call(
          HttpClientRequest.get(`/api/v1/sequences/${sequenceId}/enrollments?status=active`),
          readHeaders,
        );
        assert.strictEqual(enrollmentsRes.status, 200);
        assert.strictEqual(enrollmentsRes.body.items.length, 1);

        // 7. Unenroll contact
        const unenrolled = yield* call(
          HttpClientRequest.delete(`/api/v1/sequences/${sequenceId}/enroll/contact-1`),
          headers,
        );
        assert.strictEqual(unenrolled.status, 204);

        const afterUnenroll = yield* call(
          HttpClientRequest.get(`/api/v1/sequences/${sequenceId}/enrollments?status=stopped`),
          readHeaders,
        );
        assert.strictEqual(afterUnenroll.status, 200);
        assert.strictEqual(afterUnenroll.body.items.length, 1);
        assert.strictEqual(afterUnenroll.body.items[0].stopReason, "manual_unenroll");

        // 8. Pause & Delete
        const paused = yield* call(
          HttpClientRequest.post(`/api/v1/sequences/${sequenceId}/pause`),
          headers,
        );
        assert.strictEqual(paused.status, 200);
        assert.strictEqual(paused.body.status, "paused");

        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/sequences/${sequenceId}`),
          headers,
        );
        assert.strictEqual(deleted.status, 204);

        const gone = yield* call(
          HttpClientRequest.get(`/api/v1/sequences/${sequenceId}`),
          readHeaders,
        );
        assert.strictEqual(gone.status, 404);
      }).pipe(Effect.provide(served())),
  );
});
