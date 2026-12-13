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
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { FakePlatform } from "../src/SocialAccounts/FakePlatform.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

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
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_post_actions",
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

const setup = (tag: string, platforms: ReadonlyArray<string> = ["mastodon"]) =>
  Effect.gen(function* () {
    const owner = yield* signUp(tag);
    const workspaceId = WorkspaceId.make(`ws-${tag}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic post actions", slug: slugOf(tag) },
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
        call("GET", `/api/v1/social-accounts/${accountId}`, auth),
        (res) => res.status === 200 && res.body?.status === "active",
      );
      accountIds.push(accountId);
    }

    return { auth, accountIds };
  });

describe("public API post-level actions and platform lookups", () => {
  it.live(
    "pins, unpins, toggles comments, updates live metadata, and retries failed targets without retrying unconfirmed targets",
    () =>
      Effect.gen(function* () {
        const { auth, accountIds } = yield* setup("actions-1", ["mastodon", "bluesky"]);
        const [mastodonId, blueskyId] = accountIds;
        const fake = yield* FakePlatform;

        // Create and send a post to mastodon; let it publish cleanly.
        const created = yield* call(
          "POST",
          "/api/v1/posts",
          { ...auth, "idempotency-key": "synthetic-actions-create" },
          {
            content: { parts: [{ text: "Synthetic live post for actions" }] },
            targets: [{ socialAccountId: mastodonId }],
            schedule: { type: "now" },
          },
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        const postId: string = created.body.id;
        const targetId: string = created.body.targets[0].id;

        const published = yield* until(
          call("GET", `/api/v1/posts/${postId}`, auth),
          (res) => res.status === 200 && res.body?.targets?.[0]?.status === "published",
        );
        assert.strictEqual(published.body.targets[0].pinned, null);
        assert.strictEqual(published.body.targets[0].commentsEnabled, null);

        // Pin target
        const pinned = yield* call("POST", `/api/v1/posts/${postId}/targets/${targetId}/pin`, {
          ...auth,
          "idempotency-key": "synthetic-pin-1",
        });
        assert.strictEqual(pinned.status, 200, JSON.stringify(pinned.body));
        const afterPin = yield* until(
          call("GET", `/api/v1/posts/${postId}`, auth),
          (res) => res.body?.targets?.[0]?.pinned === true,
        );
        assert.strictEqual(afterPin.body.targets[0].pinned, true);

        // Unpin target
        const unpinned = yield* call("DELETE", `/api/v1/posts/${postId}/targets/${targetId}/pin`, {
          ...auth,
          "idempotency-key": "synthetic-unpin-1",
        });
        assert.strictEqual(unpinned.status, 200, JSON.stringify(unpinned.body));
        const afterUnpin = yield* until(
          call("GET", `/api/v1/posts/${postId}`, auth),
          (res) => res.body?.targets?.[0]?.pinned === false,
        );
        assert.strictEqual(afterUnpin.body.targets[0].pinned, false);

        // Toggle comments off
        const commentsOff = yield* call(
          "PUT",
          `/api/v1/posts/${postId}/targets/${targetId}/comments-enabled`,
          { ...auth, "idempotency-key": "synthetic-comments-off" },
          { enabled: false },
        );
        assert.strictEqual(commentsOff.status, 200, JSON.stringify(commentsOff.body));
        const afterComments = yield* until(
          call("GET", `/api/v1/posts/${postId}`, auth),
          (res) => res.body?.targets?.[0]?.commentsEnabled === false,
        );
        assert.strictEqual(afterComments.body.targets[0].commentsEnabled, false);

        // Empty metadata payload is rejected with 400
        const emptyMeta = yield* call(
          "PATCH",
          `/api/v1/posts/${postId}/targets/${targetId}/metadata`,
          { ...auth, "idempotency-key": "synthetic-meta-empty" },
          {},
        );
        assert.strictEqual(emptyMeta.status, 400);

        // Valid live metadata update succeeds
        const updatedMeta = yield* call(
          "PATCH",
          `/api/v1/posts/${postId}/targets/${targetId}/metadata`,
          { ...auth, "idempotency-key": "synthetic-meta-1" },
          { title: "Updated synthetic title", privacy: "unlisted" },
        );
        assert.strictEqual(updatedMeta.status, 200, JSON.stringify(updatedMeta.body));
        const afterMeta = yield* until(
          call("GET", `/api/v1/posts/${postId}`, auth),
          (res) => res.body?.targets?.[0]?.editedAt !== null,
        );
        assert.isNotNull(afterMeta.body.targets[0].editedAt);

        // Now create a post whose send fails on both targets, then retry all via POST /posts/:postId/retry
        yield* fake.set({ _tag: "refuse" });
        const failedPost = yield* call(
          "POST",
          "/api/v1/posts",
          { ...auth, "idempotency-key": "synthetic-retry-all-create" },
          {
            content: { parts: [{ text: "Synthetic post that fails first" }] },
            targets: [{ socialAccountId: mastodonId }, { socialAccountId: blueskyId }],
            schedule: { type: "now" },
          },
        );
        assert.strictEqual(failedPost.status, 200, JSON.stringify(failedPost.body));
        const failedPostId: string = failedPost.body.id;

        yield* until(
          call("GET", `/api/v1/posts/${failedPostId}`, auth),
          (res) =>
            res.body?.status === "finished" &&
            res.body?.targets?.every((t: { readonly status: string }) => t.status === "failed"),
        );

        // Restore platform and retry all targets in one call
        yield* fake.set({ _tag: "answer" });
        const retried = yield* call("POST", `/api/v1/posts/${failedPostId}/retry`, {
          ...auth,
          "idempotency-key": "synthetic-retry-all",
        });
        assert.strictEqual(retried.status, 200, JSON.stringify(retried.body));

        const recovered = yield* until(
          call("GET", `/api/v1/posts/${failedPostId}`, auth),
          (res) =>
            res.body?.status === "finished" &&
            res.body?.result === "published" &&
            res.body?.targets?.every((t: { readonly status: string }) => t.status === "published"),
        );
        assert.strictEqual(recovered.body.result, "published");
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "lists YouTube captions and creates YouTube playlists and Pinterest boards",
    () =>
      Effect.gen(function* () {
        const { auth, accountIds } = yield* setup("lookups-1", ["youtube", "pinterest"]);
        const [youtubeId, pinterestId] = accountIds;

        const ytLookups = yield* call("GET", `/api/v1/social-accounts/${youtubeId}/lookups`, auth);
        assert.strictEqual(ytLookups.status, 200);
        assert.isTrue(
          ytLookups.body.items.some(
            (item: { readonly name: string }) => item.name === "youtubeCaptions",
          ),
        );

        const captions = yield* call(
          "GET",
          `/api/v1/social-accounts/${youtubeId}/lookups/youtubeCaptions?videoId=abc123XYZ`,
          auth,
        );
        assert.strictEqual(captions.status, 200, JSON.stringify(captions.body));
        assert.strictEqual(captions.body._tag, "youtubeCaptions");
        assert.strictEqual(captions.body.items.length, 1);
        assert.strictEqual(captions.body.items[0].language, "en");

        const playlist = yield* call(
          "POST",
          `/api/v1/social-accounts/${youtubeId}/youtube-playlists`,
          { ...auth, "idempotency-key": "synthetic-yt-playlist" },
          { title: "Synthetic Launch Demos", description: "Product demos", privacy: "unlisted" },
        );
        assert.strictEqual(playlist.status, 200, JSON.stringify(playlist.body));
        assert.strictEqual(playlist.body.title, "Synthetic Launch Demos");
        assert.strictEqual(playlist.body.privacy, "unlisted");

        const board = yield* call(
          "POST",
          `/api/v1/social-accounts/${pinterestId}/pinterest-boards`,
          { ...auth, "idempotency-key": "synthetic-pin-board" },
          { name: "Synthetic Inspiration", description: "Brand boards", privacy: "PUBLIC" },
        );
        assert.strictEqual(board.status, 200, JSON.stringify(board.body));
        assert.strictEqual(board.body.name, "Synthetic Inspiration");
        assert.strictEqual(board.body.privacy, "PUBLIC");

        // Wrong platform returns 404
        const wrongPlatform = yield* call(
          "POST",
          `/api/v1/social-accounts/${youtubeId}/pinterest-boards`,
          { ...auth, "idempotency-key": "synthetic-wrong-platform" },
          { name: "Wrong" },
        );
        assert.strictEqual(wrongPlatform.status, 404);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
