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
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { FakeReceivers } from "../src/Outbound/FakeReceivers.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// End-to-end public HTTP API tests for per-target staggered scheduling,
// PUT /api/v1/posts/{postId} schedule updates & queue detachment, and
// webhook delivery (`post.scheduled`, `post.finished`).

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
          STRIPE_SECRET_KEY: "sk_test_synthetic_staggered",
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

const setup = (tag: string, platforms: ReadonlyArray<string> = ["mastodon", "bluesky"]) =>
  Effect.gen(function* () {
    const owner = yield* signUp(tag);
    const workspaceId = WorkspaceId.make(`ws-${tag}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic staggered", slug: slugOf(tag) },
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
      "post:publish",
      "webhooks:read",
      "webhooks:manage",
    ]);
    const auth = {
      authorization: `Bearer ${apiKey}`,
      "peal-workspace": workspaceId,
    };

    const accountIds: Array<string> = [];
    for (const [index, platform] of platforms.entries()) {
      const connected = yield* call(
        "POST",
        "/test/connect",
        { ...auth, origin },
        {
          workspaceId,
          platform,
          platformAccountId: `synthetic-${tag}-${index}`,
          handle: `@synthetic_${tag}_${index}`,
        },
      );
      assert.strictEqual(connected.status, 200, JSON.stringify(connected.body));
      const accountId: string = connected.body.socialAccountId;
      const socialAccounts = yield* SocialAccountsInternalApi.Client;
      yield* until(
        socialAccounts.Access.get(SocialAccountId.make(accountId)),
        (state) => state?._tag === "Connected",
      );
      accountIds.push(accountId);
    }

    return { owner, workspaceId, auth, accountIds };
  });

describe("public API staggered scheduling & PUT schedule ergonomics", () => {
  it.live(
    "fires staggered targets on independent timers and emits post.scheduled once and post.finished once when all settle",
    () =>
      Effect.gen(function* () {
        const { auth, accountIds } = yield* setup("staggered-webhooks");
        const [acc1, acc2] = accountIds as [string, string];

        // Register a webhook endpoint listening to post.scheduled and post.finished.
        const hook = yield* call("POST", "/api/v1/webhooks", auth, {
          url: "https://receiver.fake.invalid/staggered",
          eventTypes: ["post.scheduled", "post.finished"],
        });
        assert.strictEqual(hook.status, 200, JSON.stringify(hook.body));

        const now = yield* DateTime.now;
        const firstAt = DateTime.formatIso(DateTime.add(now, { seconds: 1 }));
        const secondAt = DateTime.formatIso(DateTime.add(now, { seconds: 3 }));

        const created = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Staggered cross-platform release" }] },
          targets: [
            { socialAccountId: acc1 },
            {
              socialAccountId: acc2,
              schedule: { type: "at", at: secondAt, timeZone: "Europe/Paris" },
            },
          ],
          schedule: { type: "at", at: firstAt, timeZone: "UTC" },
        });
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        assert.strictEqual(created.body.status, "scheduled");
        assert.strictEqual(created.body.scheduledAt, firstAt);
        assert.strictEqual(created.body.targets[0].scheduledAt, firstAt);
        assert.strictEqual(created.body.targets[0].timeZone, "UTC");
        assert.strictEqual(created.body.targets[1].scheduledAt, secondAt);
        assert.strictEqual(created.body.targets[1].timeZone, "Europe/Paris");
        const postId: string = created.body.id;

        // Wait until target 1 has published while target 2 is still pending, polling the domain view to avoid burning the public API rate limit.
        const publishing = yield* PublishingApi.Client;
        const mid = yield* until(
          publishing.Details.get(PostId.make(postId), { headers: auth }),
          (state) => state?._tag === "Created" && state.targets[0]?.status._tag === "Published",
        );
        assert.strictEqual(mid?._tag, "Created");
        if (mid?._tag === "Created") {
          assert.strictEqual(mid.targets[0]?.status._tag, "Published");
        }

        yield* until(
          publishing.Details.get(PostId.make(postId), { headers: auth }),
          (state) => state?._tag === "Created" && state.status._tag === "Finished",
        );

        const finished = yield* call("GET", `/api/v1/posts/${postId}`, auth);
        assert.strictEqual(finished.status, 200, JSON.stringify(finished.body));
        assert.strictEqual(finished.body.status, "finished");
        assert.strictEqual(finished.body.result, "published");
        assert.strictEqual(finished.body.targets[0].status, "published");
        assert.strictEqual(finished.body.targets[1].status, "published");

        // Verify webhooks: post.scheduled delivered once and post.finished delivered once with both targets.
        const receivers = yield* FakeReceivers;
        const events = yield* until(
          receivers.received.pipe(
            Effect.map((list) =>
              list.filter((req) => req.path === "/staggered").map((req) => JSON.parse(req.body)),
            ),
          ),
          (list) =>
            list.some((e: any) => e.type === "post.scheduled" && e.data?.postId === postId) &&
            list.some((e: any) => e.type === "post.finished" && e.data?.postId === postId),
        );
        const scheduledEvents = events.filter(
          (e: any) => e.type === "post.scheduled" && e.data?.postId === postId,
        );
        const finishedEvents = events.filter(
          (e: any) => e.type === "post.finished" && e.data?.postId === postId,
        );
        assert.strictEqual(scheduledEvents.length, 1);
        assert.strictEqual(finishedEvents.length, 1);
        assert.strictEqual(finishedEvents[0].data.outcome, "published");
        assert.strictEqual(finishedEvents[0].data.targets.length, 2);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "supports PUT /api/v1/posts/{postId} for editing scheduled posts, updating schedules, detaching from a queue, and unscheduling",
    () =>
      Effect.gen(function* () {
        const { auth, accountIds } = yield* setup("staggered-put");
        const [acc1, acc2] = accountIds as [string, string];

        // Create a queue and schedule a post onto its next slot.
        const queue = yield* call("POST", "/api/v1/queues", auth, {
          name: "Weekly",
          week: [{ day: "monday", time: "10:00" }],
          timeZone: "Europe/Paris",
          socialAccountIds: [acc1],
        });
        assert.strictEqual(queue.status, 200);
        const queueId: string = queue.body.id;

        const nextSlotBefore = yield* call("GET", `/api/v1/queues/${queueId}/next-slot`, auth);
        assert.strictEqual(nextSlotBefore.status, 200);

        const created = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Queued post" }] },
          targets: [{ socialAccountId: acc1 }],
          schedule: { type: "nextSlot", queueId },
        });
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        const postId: string = created.body.id;

        // Queue slot is now occupied.
        const nextSlotOccupied = yield* call("GET", `/api/v1/queues/${queueId}/next-slot`, auth);
        assert.notStrictEqual(nextSlotOccupied.body.at, nextSlotBefore.body.at);

        // 1. Edit content on the scheduled post WITHOUT specifying schedule -> keeps current schedule.
        const editedInPlace = yield* call("PUT", `/api/v1/posts/${postId}`, auth, {
          content: { parts: [{ text: "Updated text keeping queue slot" }] },
          targets: [{ socialAccountId: acc1 }],
        });
        assert.strictEqual(editedInPlace.status, 200, JSON.stringify(editedInPlace.body));
        assert.strictEqual(editedInPlace.body.status, "scheduled");
        assert.strictEqual(editedInPlace.body.scheduledAt, nextSlotBefore.body.at);
        assert.strictEqual(
          editedInPlace.body.content.parts[0].text,
          "Updated text keeping queue slot",
        );

        // 2. Detach from the queue via `queueId: null` and add a staggered wall-clock target override!
        const now = yield* DateTime.now;
        const futureAt = DateTime.formatIso(DateTime.add(now, { days: 5 }));
        const detached = yield* call("PUT", `/api/v1/posts/${postId}`, auth, {
          content: { parts: [{ text: "Detached with staggered DST wallClock target" }] },
          targets: [
            { socialAccountId: acc1 },
            {
              socialAccountId: acc2,
              schedule: {
                type: "wallClock",
                date: "2027-03-28",
                time: "02:30",
                timeZone: "Europe/Paris",
              },
            },
          ],
          schedule: { type: "at", at: futureAt, timeZone: "UTC", queueId: null },
        });
        assert.strictEqual(detached.status, 200, JSON.stringify(detached.body));
        assert.strictEqual(detached.body.status, "scheduled");
        assert.strictEqual(detached.body.scheduledAt, futureAt);
        // 2027-03-28 is Europe/Paris spring-forward: 02:30 does not exist -> 03:00 CEST = 01:00 UTC!
        assert.strictEqual(detached.body.targets[1].scheduledAt, "2027-03-28T01:00:00.000Z");
        assert.strictEqual(detached.body.targets[1].timeZone, "Europe/Paris");

        // The queue's original slot is freed immediately once Release policy runs!
        const nextSlotFreed = yield* until(
          call("GET", `/api/v1/queues/${queueId}/next-slot`, auth),
          (res) => res.body?.at === nextSlotBefore.body.at,
        );
        assert.strictEqual(nextSlotFreed.body.at, nextSlotBefore.body.at);

        // 3. Pass `schedule: null` to unschedule back to draft while editing.
        const unscheduled = yield* call("PUT", `/api/v1/posts/${postId}`, auth, {
          content: { parts: [{ text: "Back to draft via PUT" }] },
          targets: [{ socialAccountId: acc1 }],
          schedule: null,
        });
        assert.strictEqual(unscheduled.status, 200, JSON.stringify(unscheduled.body));
        assert.strictEqual(unscheduled.body.status, "draft");
        assert.isNull(unscheduled.body.scheduledAt);
        assert.strictEqual(unscheduled.body.content.parts[0].text, "Back to draft via PUT");
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
