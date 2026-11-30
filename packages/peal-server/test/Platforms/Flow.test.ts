import * as Domain from "@alchemy.run/domain";
import { Memory } from "@alchemy.run/better-auth/Memory";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { AuthRoutes } from "../../src/Auth/Routes.ts";
import { MemoryFiles } from "../../src/Media/MemoryBucket.ts";
import { MemoryStores, hostPeal } from "../../src/PealLive.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { RealPlatforms } from "../../src/Platforms/Adapters.ts";
import { ConnectFlowLive } from "../../src/Platforms/Connect/ConnectFlow.ts";
import { ConnectRoutes } from "../../src/Platforms/Connect/ConnectRoutes.ts";
import { MemorySignInStore } from "../../src/Platforms/Connect/SignInStore.ts";
import { fillMediaFiles, MediaFilesSlot, MemoryBytes } from "../../src/Platforms/MediaFiles.ts";
import { MemoryMastodonApps } from "../../src/Platforms/Mastodon/MastodonApps.ts";
import { browser, origin, secretOf, signUp } from "../accounts.ts";
import { fakeBluesky, fakeHttp, fakeMastodon } from "./fakeServers.ts";
import { png } from "./support.ts";

// A person connects a Bluesky account (an app password) and a Mastodon
// account (the instance's page and back) through the connect routes, then
// schedules a post with an image to both: the real adapters send it to
// the fake servers through the gate, once each. Then the gate's renewal:
// a token the platform refused is renewed and the call made again; a
// renewal refused marks the account to reconnect; an outage marks nothing.

const blueskyOrigin = "https://pds.bluesky.test";
const mastodonOrigin = "https://mastodon.test";
const account = { did: "did:plc:synthetic-flow", handle: "flow.bsky.test", appPassword: "synthetic-app-password" };

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    PUBLIC_URL: origin,
    BLUESKY_SERVICE: blueskyOrigin,
  }),
);

/** The models in memory, the real Bluesky and Mastodon adapters over the fakes, and the connect routes. */
const served = () => {
  const pds = fakeBluesky(blueskyOrigin, account);
  const instance = fakeMastodon(mastodonOrigin);
  const http = fakeHttp({ [blueskyOrigin]: pds.handler, [mastodonOrigin]: instance.handler });
  const base = outsideInMemory();
  const files = MediaFilesSlot.pipe(Layer.provide(MemoryBytes), Layer.provide(base));
  const real = RealPlatforms.pipe(Layer.provide(Layer.mergeAll(files, MemoryMastodonApps, http.layer)), Layer.provide(settings), Layer.orDie);
  // The real adapters take the registry's place; the rest is the in-memory outside.
  const outside = Layer.mergeAll(base, files, real);
  const host = hostPeal(Domain.InMemory, MemoryStores, AuthLive(Memory(), { secret: inMemorySecret }), outside);
  const flow = ConnectFlowLive.pipe(Layer.provide(Layer.mergeAll(MemorySignInStore, host.clients, outside)));
  const routes = HttpRouter.serve(Layer.mergeAll(AuthRoutes, ConnectRoutes)).pipe(
    Layer.provide(Layer.mergeAll(flow, real, host.clients)),
  );
  const layer = Layer.mergeAll(routes, fillMediaFiles.pipe(Layer.provide(Layer.mergeAll(files, host.clients)))).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, outside)),
    Layer.provide(settings),
    Layer.orDie,
  );
  return { pds, instance, http, layer };
};

const post = (path: string, headers: Record<string, string>, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(HttpClientRequest.setHeaders(headers), HttpClientRequest.bodyJsonUnsafe(body)),
  ).pipe(
    Effect.flatMap((response) => Effect.map(response.json, (json) => ({ status: response.status, json: json as Record<string, unknown> }))),
    Effect.orDie,
  );

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 400 }),
    Effect.filterOrFail(done, (last) => new Error(`never came to pass: ${JSON.stringify(last)?.slice(0, 1500)}`)),
    Effect.orDie,
  );

/** A person, their workspace, and a key for connecting and posting. */
const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace({ workspaceId, name: "Synthetic workspace", slug: Slug.make(`platforms-${name}`) }, { headers: browser(owner), consistency: "strong" })
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, [
      "social-accounts:read",
      "social-accounts:connect",
      "media:read",
      "media:upload",
      "post:read",
      "post:create",
      "post:schedule",
      "post:update",
      "post:publish",
    ]);
    return { workspaceId, headers: { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin } };
  });

/** Connects both accounts through the routes; answers their ids once admitted. */
const connectBoth = (workspaceId: WorkspaceId, headers: Record<string, string>, instance: ReturnType<typeof fakeMastodon>) =>
  Effect.gen(function* () {
    const sky = yield* post("/api/v1/social-accounts/connect/bluesky/secret", headers, {
      workspaceId,
      identifier: account.handle,
      secret: account.appPassword,
    });
    assert.strictEqual(sky.status, 200, JSON.stringify(sky.json));
    const started = yield* post("/api/v1/social-accounts/connect/mastodon", headers, { workspaceId, server: "mastodon.test" });
    assert.strictEqual(started.status, 200, JSON.stringify(started.json));
    const back = instance.approve(String(started.json["url"]));
    const toot = yield* post("/api/v1/social-accounts/connect/mastodon/callback", headers, back);
    assert.strictEqual(toot.status, 200, JSON.stringify(toot.json));
    const [blueskyId] = sky.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
    const [mastodonId] = toot.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    for (const id of [blueskyId, mastodonId]) {
      if (id === undefined) return assert.fail("an account connected");
      yield* waitFor(socialAccounts.Access.get(id), (access) => access?._tag === "Connected");
    }
    return { blueskyId: blueskyId as SocialAccountId, mastodonId: mastodonId as SocialAccountId };
  });

/** Schedules a post to `targets` two seconds from now, and waits until it finished. */
const publishTo = (
  name: string,
  workspaceId: WorkspaceId,
  headers: Record<string, string>,
  targets: ReadonlyArray<SocialAccountId>,
  media: ReadonlyArray<MediaAssetId>,
  until: (state: unknown) => boolean = (state) =>
    (state as { readonly _tag: string; readonly status: { readonly _tag: string } } | null)?.status._tag === "Finished",
) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const postId = PostId.make(`post-${name}`);
    const at = DateTime.add(yield* DateTime.now, { seconds: 2 });
    yield* publishing.SendPost(
      {
        postId,
        workspaceId,
        content: { parts: [{ text: `Hello from a synthetic flow, ${name}`, media: [...media], delaySeconds: 0 }] },
        targets: targets.map((socialAccountId, index) => ({ targetId: PostTargetId.make(`target-${name}-${index}`), socialAccountId })),
        when: { _tag: "Instant", at, timeZone: TimeZone.make("Europe/Paris") },
        queueId: null,
        allowDuplicate: true,
      },
      { headers, consistency: "strong" },
    );
    return yield* waitFor(
      publishing.Details.get(postId, { headers }),
      (state) => state?._tag === "Created" && until(state),
    );
  });

/** The post's first call ended, one way or another. */
const firstCallEnded = (state: unknown) =>
  (state as { readonly targets: ReadonlyArray<{ readonly calls: ReadonlyArray<{ readonly outcome: unknown }> }> }).targets[0]?.calls[0]
    ?.outcome != null;

const resultOf = (state: unknown) => (state as { readonly status: { readonly result: string } }).status.result;

describe("connecting and publishing on the real adapters", () => {
  it.live(
    "a post with an image goes out once on Bluesky and once on Mastodon",
    () => {
      const { pds, instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("both");
        const { blueskyId, mastodonId } = yield* connectBoth(workspaceId, headers, instance);

        // An image, stored and ready.
        const media = yield* MediaApi.Client;
        const assetId = MediaAssetId.make("asset-platforms-flow");
        yield* media.CreateUpload({ assetId, workspaceId, contentType: "image/png", byteSize: png.byteLength, fileName: "synthetic.png" }, { headers });
        yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/png"), { bytes: png, contentType: "image/png" });
        yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
        yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");

        const finished = yield* publishTo("both", workspaceId, headers, [blueskyId, mastodonId], [assetId]);
        assert.strictEqual(resultOf(finished), "published");
        const posts = pds.records().filter((record) => record.collection === "app.bsky.feed.post");
        assert.strictEqual(posts.length, 1);
        assert.strictEqual(pds.blobs().length, 1);
        assert.strictEqual(instance.statuses().length, 1);
        assert.strictEqual(instance.statuses()[0]?.mediaIds.length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a token the platform refused is renewed in the gate and the call made again, once",
    () => {
      const { pds, instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("renewal");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        const before = yield* socialAccounts.Access.get(blueskyId);
        pds.expire();
        const finished = yield* publishTo("renewal", workspaceId, headers, [blueskyId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(pds.records().length, 1);
        assert.strictEqual(pds.sessions(), 2);
        // The renewal is recorded on the account: a newer token set is in force.
        const after = yield* waitFor(socialAccounts.Access.get(blueskyId), (access) =>
          access?._tag === "Connected" && before?._tag === "Connected" && access.generation > before.generation,
        );
        assert.isFalse(after?._tag === "Connected" && after.reconnectNeeded);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "an outage during the renewal marks nothing; a renewal the platform refuses asks for a reconnect",
    () => {
      const { pds, instance, http, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("refused");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;

        // The PDS refuses the token, and does not answer the renewal: the account is not at fault.
        pds.expire();
        yield* http.next(blueskyOrigin, (request) => request.path.endsWith("refreshSession"), "unreachable");
        // The gate answers unavailable; publishing tries again later, and the account is never marked.
        const down = yield* publishTo("refused-down", workspaceId, headers, [blueskyId], [], firstCallEnded);
        assert.include(JSON.stringify(down), "PlatformUnavailable");
        const still = yield* socialAccounts.Access.get(blueskyId);
        assert.isFalse(still?._tag === "Connected" && still.reconnectNeeded);

        // The refresh token is gone (a session revoked): the renewal is refused, and the account asks for a reconnect.
        // Spend the stored refresh token elsewhere, as a revoked session would leave it.
        pds.handler({
          method: "POST",
          path: "/xrpc/com.atproto.server.createSession",
          query: new URLSearchParams(),
          headers: {},
          text: "",
          json: { identifier: account.handle, password: account.appPassword },
          bytes: new Uint8Array(),
        });
        pds.expire();
        const refused = yield* publishTo("refused-token", workspaceId, headers, [blueskyId], []);
        assert.strictEqual(resultOf(refused), "failed");
        const marked = yield* waitFor(socialAccounts.Access.get(blueskyId), (access) => access?._tag === "Connected" && access.reconnectNeeded);
        assert.isTrue(marked?._tag === "Connected" && marked.reconnectNeeded);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});
