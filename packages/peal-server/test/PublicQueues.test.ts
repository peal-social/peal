import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// Public HTTP API tests for queue next-slot, preview, reshuffle, and workspace default queue.

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_queues",
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.tap((final) =>
      done(final)
        ? Effect.void
        : Effect.die(new Error(`condition never met: ${JSON.stringify(final)}`)),
    ),
  );

const setup = (tag: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(tag);
    const workspaceId = WorkspaceId.make(`ws-${tag}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic queues", slug: slugOf(tag) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const apiKey = yield* secretOf(owner, workspaceId, [
      "social-accounts:read",
      "social-accounts:connect",
      "post:read",
      "post:create",
      "post:update",
      "post:schedule",
      "post:delete",
    ]);
    const auth = {
      authorization: `Bearer ${apiKey}`,
      "peal-workspace": workspaceId,
    };
    const connected = yield* call(
      "POST",
      "/test/connect",
      { ...auth, origin },
      {
        workspaceId,
        platform: "mastodon",
        platformAccountId: `synthetic-${tag}`,
        handle: `@synthetic_${tag}`,
      },
    );
    assert.strictEqual(connected.status, 200, JSON.stringify(connected.body));
    const accountId: string = connected.body.socialAccountId;
    yield* until(
      call("GET", `/api/v1/social-accounts/${accountId}`, auth),
      (res) => res.status === 200 && res.body?.status === "active",
    );

    return { owner, workspaceId, auth, accountId };
  });

describe("public API queues (next-slot, preview, reshuffle, default queue)", () => {
  it.live(
    "previews next-slot without locking, previews free & occupied slots, and reshuffles",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, auth, accountId } = yield* setup("queues-preview");

        // Create a weekly queue (first queue automatically becomes the workspace default).
        const created = yield* call("POST", "/api/v1/queues", auth, {
          name: "Daily Mornings",
          week: [
            { day: "monday", time: "09:30" },
            { day: "wednesday", time: "09:30" },
            { day: "friday", time: "09:30" },
          ],
          timeZone: "Europe/Paris",
          socialAccountIds: [accountId],
        });
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        assert.strictEqual(created.body.isDefault, true);
        const queueId: string = created.body.id;

        // next-slot returns exact UTC instant + wall-clock date/time without locking.
        const firstNext = yield* call("GET", `/api/v1/queues/${queueId}/next-slot`, auth);
        assert.strictEqual(firstNext.status, 200, JSON.stringify(firstNext.body));
        assert.strictEqual(firstNext.body.queueId, queueId);
        assert.strictEqual(firstNext.body.timeZone, "Europe/Paris");
        assert.strictEqual(firstNext.body.time, "09:30");
        assert.match(firstNext.body.date, /^\d{4}-\d{2}-\d{2}$/u);

        // Calling next-slot again returns the exact same slot because it never locks.
        const secondNext = yield* call("GET", `/api/v1/queues/${queueId}/next-slot`, auth);
        assert.strictEqual(secondNext.status, 200);
        assert.strictEqual(secondNext.body.at, firstNext.body.at);

        // Preview returns 5 free slots and 0 occupied slots initially.
        const initialPreview = yield* call(
          "GET",
          `/api/v1/queues/${queueId}/preview?count=5`,
          auth,
        );
        assert.strictEqual(initialPreview.status, 200, JSON.stringify(initialPreview.body));
        assert.strictEqual(initialPreview.body.free.length, 5);
        assert.strictEqual(initialPreview.body.occupied.length, 0);
        assert.strictEqual(initialPreview.body.slots.length, 5);
        assert.strictEqual(initialPreview.body.free[0].at, firstNext.body.at);

        // Schedule a post using `{ type: "nextSlot" }` OMITTING `queueId` — resolves to default queue!
        const post1 = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "First queued post via default queue" }] },
          targets: [{ socialAccountId: accountId }],
          schedule: { type: "nextSlot" },
        });
        assert.strictEqual(post1.status, 200, JSON.stringify(post1.body));
        assert.strictEqual(post1.body.status, "scheduled");
        assert.strictEqual(post1.body.scheduledAt, firstNext.body.at);
        assert.strictEqual(post1.body.timeZone, "Europe/Paris");

        // Trying to double-book that exact slot via explicit `at` + `queueId` is rejected with 409 slot_taken.
        const doubleBook = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Competing post for locked slot" }] },
          targets: [{ socialAccountId: accountId }],
          schedule: { type: "at", at: firstNext.body.at, timeZone: "Europe/Paris", queueId },
        });
        assert.strictEqual(doubleBook.status, 409, JSON.stringify(doubleBook.body));
        assert.deepInclude(doubleBook.body, { code: "slot_taken" });

        // Now next-slot advances to the second slot, and preview shows 1 occupied + 4 free.
        const afterNext = yield* call("GET", `/api/v1/queues/${queueId}/next-slot`, auth);
        assert.strictEqual(afterNext.status, 200);
        assert.strictEqual(afterNext.body.at, initialPreview.body.free[1].at);

        const afterPreview = yield* call("GET", `/api/v1/queues/${queueId}/preview?count=4`, auth);
        assert.strictEqual(afterPreview.status, 200);
        assert.strictEqual(afterPreview.body.free.length, 4);
        assert.strictEqual(afterPreview.body.occupied.length, 1);
        assert.strictEqual(afterPreview.body.occupied[0].postId, post1.body.id);
        assert.strictEqual(afterPreview.body.occupied[0].status, "occupied");
        assert.strictEqual(afterPreview.body.slots.length, 5);
        assert.strictEqual(afterPreview.body.slots[0].status, "occupied");
        assert.strictEqual(afterPreview.body.slots[1].status, "free");

        // Schedule a second post at a later custom slot on the queue (30 days out), then reshuffle.
        const now = yield* DateTime.now;
        const farFuture = DateTime.formatIso(DateTime.add(now, { days: 30 }));
        const post2 = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Far future post to reshuffle" }] },
          targets: [{ socialAccountId: accountId }],
          schedule: { type: "at", at: farFuture, timeZone: "Europe/Paris", queueId },
        });
        assert.strictEqual(post2.status, 200, JSON.stringify(post2.body));

        // Reshuffle with a narrow key holding ONLY `post:schedule` (no `post:read`).
        const scheduleOnlyKey = yield* secretOf(owner, workspaceId, ["post:schedule"]);
        const reshuffled = yield* call("POST", `/api/v1/queues/${queueId}/reshuffle`, {
          authorization: `Bearer ${scheduleOnlyKey}`,
        });
        assert.strictEqual(reshuffled.status, 200, JSON.stringify(reshuffled.body));
        assert.strictEqual(reshuffled.body.moved, 1);
        assert.strictEqual(reshuffled.body.queue.id, queueId);
        assert.strictEqual(reshuffled.body.queue.isDefault, true);

        // Wait for the Reshuffling policy to move post2 onto the 2nd weekly slot.
        const movedPost2 = yield* until(
          call("GET", `/api/v1/posts/${post2.body.id}`, auth),
          (res) => res.body?.scheduledAt === initialPreview.body.free[1].at,
        );
        assert.strictEqual(movedPost2.body.scheduledAt, initialPreview.body.free[1].at);

        // Reshuffling a second time is idempotent and moves 0 posts.
        const again = yield* call("POST", `/api/v1/queues/${queueId}/reshuffle`, auth);
        assert.strictEqual(again.status, 200);
        assert.strictEqual(again.body.moved, 0);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "handles empty queues, default queue switching, and missing default queue",
    () =>
      Effect.gen(function* () {
        const { auth, accountId } = yield* setup("queues-default");

        // Scheduling `{ type: "nextSlot" }` with no queues at all returns 422 slot_needs_time.
        const noDefault = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Needs a default queue" }] },
          targets: [{ socialAccountId: accountId }],
          schedule: { type: "nextSlot" },
        });
        assert.strictEqual(noDefault.status, 422, JSON.stringify(noDefault.body));
        assert.deepInclude(noDefault.body, { code: "slot_needs_time" });

        // Empty queue returns 409 queue_has_no_room on next-slot and reshuffle, and empty free list on preview.
        const emptyQueue = yield* call("POST", "/api/v1/queues", auth, {
          name: "Empty Queue",
          week: [],
          timeZone: "UTC",
          socialAccountIds: [],
        });
        assert.strictEqual(emptyQueue.status, 200);
        assert.strictEqual(emptyQueue.body.isDefault, true);

        const nextEmpty = yield* call(
          "GET",
          `/api/v1/queues/${emptyQueue.body.id}/next-slot`,
          auth,
        );
        assert.strictEqual(nextEmpty.status, 409);
        assert.deepInclude(nextEmpty.body, { code: "queue_has_no_room", reason: "noSlots" });

        const previewEmpty = yield* call(
          "GET",
          `/api/v1/queues/${emptyQueue.body.id}/preview`,
          auth,
        );
        assert.strictEqual(previewEmpty.status, 200);
        assert.deepStrictEqual(previewEmpty.body.free, []);

        const reshuffleEmpty = yield* call(
          "POST",
          `/api/v1/queues/${emptyQueue.body.id}/reshuffle`,
          auth,
        );
        assert.strictEqual(reshuffleEmpty.status, 409);
        assert.deepInclude(reshuffleEmpty.body, { code: "queue_has_no_room", reason: "noSlots" });

        // Create a second queue explicitly marked `isDefault: true`.
        const secondQueue = yield* call("POST", "/api/v1/queues", auth, {
          name: "Afternoon UTC",
          week: [{ day: "tuesday", time: "15:00" }],
          timeZone: "UTC",
          socialAccountIds: [accountId],
          isDefault: true,
        });
        assert.strictEqual(secondQueue.status, 200);
        assert.strictEqual(secondQueue.body.isDefault, true);

        // Listing queues shows only secondQueue as default.
        const listed = yield* call("GET", "/api/v1/queues", auth);
        assert.strictEqual(listed.status, 200);
        const byId = new Map<string, any>(listed.body.items.map((q: any) => [q.id, q]));
        assert.strictEqual(byId.get(emptyQueue.body.id).isDefault, false);
        assert.strictEqual(byId.get(secondQueue.body.id).isDefault, true);

        // Validate + schedule a draft using `{ type: "nextSlot" }` omitting `queueId` hits secondQueue!
        const nextSecond = yield* call(
          "GET",
          `/api/v1/queues/${secondQueue.body.id}/next-slot`,
          auth,
        );
        assert.strictEqual(nextSecond.status, 200);

        const validated = yield* call("POST", "/api/v1/validate/post", auth, {
          content: { parts: [{ text: "Validating default nextSlot" }] },
          targets: [{ socialAccountId: accountId }],
          schedule: { type: "nextSlot" },
        });
        assert.strictEqual(validated.status, 200, JSON.stringify(validated.body));
        assert.strictEqual(validated.body.valid, true);
        assert.deepInclude(validated.body.queue, { status: "slot", at: nextSecond.body.at });

        const draft = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Draft scheduled to default queue" }] },
          targets: [{ socialAccountId: accountId }],
        });
        assert.strictEqual(draft.status, 200);
        const scheduled = yield* call("POST", `/api/v1/posts/${draft.body.id}/schedule`, auth, {
          schedule: { type: "nextSlot" },
        });
        assert.strictEqual(scheduled.status, 200, JSON.stringify(scheduled.body));
        assert.strictEqual(scheduled.body.scheduledAt, nextSecond.body.at);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
