import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// End-to-end public HTTP API tests for `/api/v1/recycling` and inline
// `POST /api/v1/posts` recycling, including YouTube/TikTok exclusions.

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
          STRIPE_SECRET_KEY: "sk_test_synthetic_recycling",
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
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 200 }),
    Effect.tap((final) =>
      done(final)
        ? Effect.void
        : Effect.die(new Error(`condition never met: ${JSON.stringify(final)}`)),
    ),
  );

const setup = (tag: string, platforms: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const owner = yield* signUp(tag);
    const workspaceId = WorkspaceId.make(`ws-${tag}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic recycling", slug: slugOf(tag) },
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
    ]);
    const auth = {
      authorization: `Bearer ${apiKey}`,
      "peal-workspace": workspaceId,
    };

    const socialAccounts = yield* SocialAccountsInternalApi.Client;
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
      yield* until(
        socialAccounts.Access.get(SocialAccountId.make(accountId)),
        (state) => state?._tag === "Connected",
      );
      accountIds.push(accountId);
    }

    return { owner, workspaceId, auth, accountIds };
  });

describe("public API evergreen recycling", () => {
  it.live(
    "creates, lists, updates, pauses, resumes, and stops a recycling rule via /api/v1/recycling",
    () =>
      Effect.gen(function* () {
        const { auth, accountIds } = yield* setup("recycle-crud", ["mastodon"]);
        const [accId] = accountIds as [string];

        // Schedule a source post in Europe/Paris before DST transition.
        const post = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Evergreen synthetic tip" }] },
          targets: [{ socialAccountId: accId }],
          schedule: {
            type: "wallClock",
            date: "2027-03-27",
            time: "09:00",
            timeZone: "Europe/Paris",
          },
        });
        assert.strictEqual(post.status, 200, JSON.stringify(post.body));
        const postId: string = post.body.id;

        // Start recycling every 1 week with 2 variants.
        const created = yield* call(
          "POST",
          "/api/v1/recycling",
          { ...auth, "idempotency-key": "recycle-create-1" },
          {
            postId,
            interval: { count: 1, unit: "weeks" },
            ending: { count: 6 },
            variants: [{ text: "Variant A for evergreen tip" }],
          },
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        const ruleId: string = created.body.id;
        assert.strictEqual(created.body.sourcePostId, postId);
        assert.strictEqual(created.body.status, "active");
        assert.strictEqual(created.body.timeZone, "Europe/Paris");
        // 2027-03-27 is CET (+01:00 -> 08:00Z); 1 week later 2027-04-03 is CEST (+02:00 -> 07:00Z).
        assert.strictEqual(created.body.anchorAt, "2027-03-27T08:00:00.000Z");
        assert.strictEqual(created.body.nextDueAt, "2027-04-03T07:00:00.000Z");
        assert.strictEqual(created.body.ending.count, 6);
        assert.strictEqual(created.body.variants.length, 1);

        // List active rules & get by id.
        const listed = yield* call("GET", "/api/v1/recycling", auth);
        assert.strictEqual(listed.status, 200);
        assert.strictEqual(listed.body.items.length, 1);
        assert.strictEqual(listed.body.items[0].id, ruleId);

        const fetched = yield* call("GET", `/api/v1/recycling/${ruleId}`, auth);
        assert.strictEqual(fetched.status, 200);
        assert.strictEqual(fetched.body.id, ruleId);

        // Update ending and variants.
        const updated = yield* call("PUT", `/api/v1/recycling/${ruleId}`, auth, {
          ending: { count: 10, until: "2027-12-31" },
          variants: [
            { text: "Variant A updated" },
            { text: "Variant B added", overrides: [{ socialAccountId: accId, text: "Custom B" }] },
          ],
        });
        assert.strictEqual(updated.status, 200, JSON.stringify(updated.body));
        assert.strictEqual(updated.body.ending.count, 10);
        assert.strictEqual(updated.body.ending.until, "2027-12-31");
        assert.strictEqual(updated.body.variants.length, 2);

        // Pause -> status is paused -> filter status=paused finds it.
        const paused = yield* call("POST", `/api/v1/recycling/${ruleId}/pause`, auth);
        assert.strictEqual(paused.status, 200, JSON.stringify(paused.body));
        assert.strictEqual(paused.body.status, "paused");
        assert.isNotNull(paused.body.pausedAt);

        const onlyPaused = yield* call("GET", "/api/v1/recycling?status=paused", auth);
        assert.strictEqual(onlyPaused.status, 200);
        assert.strictEqual(onlyPaused.body.items.length, 1);

        // Resume -> active again.
        const resumed = yield* call("POST", `/api/v1/recycling/${ruleId}/resume`, auth, {});
        assert.strictEqual(resumed.status, 200, JSON.stringify(resumed.body));
        assert.strictEqual(resumed.body.status, "active");

        // Stop -> ended with endReason: stopped.
        const stopped = yield* call("POST", `/api/v1/recycling/${ruleId}/stop`, auth);
        assert.strictEqual(stopped.status, 200, JSON.stringify(stopped.body));
        assert.strictEqual(stopped.body.status, "ended");
        assert.strictEqual(stopped.body.endReason, "stopped");
        assert.isNull(stopped.body.nextDueAt);

        // Ended rules are excluded from default list, included in status=ended & status=all.
        const endedList = yield* until(
          call("GET", "/api/v1/recycling?status=ended", auth),
          (res) => res.status === 200 && res.body?.items?.length === 1,
        );
        assert.strictEqual(endedList.body.items[0].id, ruleId);

        const activeList = yield* call("GET", "/api/v1/recycling", auth);
        assert.strictEqual(activeList.status, 200);
        assert.strictEqual(activeList.body.items.length, 0);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "enforces platform exclusions (YouTube and TikTok) and supports inline recycling on POST /api/v1/posts",
    () =>
      Effect.gen(function* () {
        const { auth, accountIds } = yield* setup("recycle-exclusions", ["mastodon", "youtube"]);
        const [mastodonId, youtubeId] = accountIds as [string, string];

        // Draft post cannot be recycled.
        const draft = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Draft only" }] },
          targets: [{ socialAccountId: mastodonId }],
        });
        assert.strictEqual(draft.status, 200);
        const recycleDraft = yield* call("POST", "/api/v1/recycling", auth, {
          postId: draft.body.id,
          interval: { count: 7, unit: "days" },
        });
        assert.strictEqual(recycleDraft.status, 409);
        assert.strictEqual(recycleDraft.body.code, "post_not_recyclable");
        assert.strictEqual(recycleDraft.body.reason, "draft");

        // Inline recycling on POST /api/v1/posts with YouTube rejects 422 BEFORE creating any post.
        const inlineRefusedYt = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Inline excluded test" }] },
          targets: [{ socialAccountId: youtubeId }],
          schedule: { type: "at", at: "2027-08-01T10:00:00Z", timeZone: "UTC" },
          recycling: { interval: { count: 1, unit: "weeks" } },
        });
        assert.strictEqual(inlineRefusedYt.status, 422, JSON.stringify(inlineRefusedYt.body));
        assert.strictEqual(inlineRefusedYt.body.code, "recycling_platform_not_supported");
        assert.deepStrictEqual(inlineRefusedYt.body.platforms, ["youtube"]);

        // Second workspace with TikTok confirms TikTok exclusion too.
        const tiktokSetup = yield* setup("recycle-tiktok", ["tiktok"]);
        const [tiktokId] = tiktokSetup.accountIds as [string];
        const inlineRefusedTt = yield* call("POST", "/api/v1/posts", tiktokSetup.auth, {
          content: { parts: [{ text: "Inline TikTok excluded test" }] },
          targets: [{ socialAccountId: tiktokId }],
          schedule: { type: "at", at: "2027-08-01T10:00:00Z", timeZone: "UTC" },
          recycling: { interval: { count: 1, unit: "weeks" } },
        });
        assert.strictEqual(inlineRefusedTt.status, 422, JSON.stringify(inlineRefusedTt.body));
        assert.strictEqual(inlineRefusedTt.body.code, "recycling_platform_not_supported");
        assert.deepStrictEqual(inlineRefusedTt.body.platforms, ["tiktok"]);

        // Inline recycling on POST /api/v1/posts without schedule returns 409 post_not_recyclable.
        const inlineDraftRefused = yield* call("POST", "/api/v1/posts", auth, {
          content: { parts: [{ text: "Inline draft refused" }] },
          targets: [{ socialAccountId: mastodonId }],
          recycling: { interval: { count: 1, unit: "weeks" } },
        });
        assert.strictEqual(inlineDraftRefused.status, 409, JSON.stringify(inlineDraftRefused.body));
        assert.strictEqual(inlineDraftRefused.body.code, "post_not_recyclable");

        // Inline recycling on POST /api/v1/posts with Mastodon schedules the post and returns recyclingRuleId.
        const inlineOk = yield* call(
          "POST",
          "/api/v1/posts",
          { ...auth, "idempotency-key": "inline-recycle-ok" },
          {
            content: { parts: [{ text: "Inline evergreen post" }] },
            targets: [{ socialAccountId: mastodonId }],
            schedule: { type: "at", at: "2027-08-01T10:00:00Z", timeZone: "UTC" },
            recycling: {
              interval: { count: 2, unit: "weeks" },
              ending: { count: 4 },
              variants: [{ text: "Inline evergreen variant" }],
            },
          },
        );
        assert.strictEqual(inlineOk.status, 200, JSON.stringify(inlineOk.body));
        assert.strictEqual(inlineOk.body.status, "scheduled");
        assert.isString(inlineOk.body.recyclingRuleId);

        const rule = yield* call("GET", `/api/v1/recycling/${inlineOk.body.recyclingRuleId}`, auth);
        assert.strictEqual(rule.status, 200, JSON.stringify(rule.body));
        assert.strictEqual(rule.body.sourcePostId, inlineOk.body.id);
        assert.strictEqual(rule.body.interval.count, 2);
        assert.strictEqual(rule.body.interval.unit, "weeks");
        assert.strictEqual(rule.body.ending.count, 4);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
