import { createHash } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { Reader } from "peal-domain-analytics/Reader.external";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectLinkId } from "peal-domain-social-accounts/ConnectLink/ConnectLink.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { InboxGate } from "../../src/Inbox/GateLive.ts";
import { MemoryFiles } from "../../src/Media/MemoryBucket.ts";
import { origin } from "../accounts.ts";
import {
  account,
  blueskyOrigin,
  commentsOf,
  connectBoth,
  firstCallEnded,
  opened,
  post,
  publishTo,
  resultOf,
  served,
  waitFor,
} from "./flow-support.ts";
import { profileId as snapProfileId } from "./snapchatFake.ts";
import { png } from "./support.ts";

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
        yield* media.CreateUpload(
          {
            assetId,
            workspaceId,
            contentType: "image/png",
            byteSize: png.byteLength,
            fileName: "synthetic.png",
          },
          { headers, consistency: "strong" },
        );
        yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/png"), {
          bytes: png,
          contentType: "image/png",
        });
        yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
        yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");

        const finished = yield* publishTo(
          "both",
          workspaceId,
          headers,
          [blueskyId, mastodonId],
          [assetId],
        );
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
        const after = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) =>
            access?._tag === "Connected" &&
            before?._tag === "Connected" &&
            access.generation > before.generation,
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
        yield* http.next(
          blueskyOrigin,
          (request) => request.path.endsWith("refreshSession"),
          "unreachable",
        );
        // The gate answers unavailable; publishing tries again later, and the account is never marked.
        const down = yield* publishTo(
          "refused-down",
          workspaceId,
          headers,
          [blueskyId],
          [],
          firstCallEnded,
        );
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
          streamed: null,
          json: { identifier: account.handle, password: account.appPassword },
          bytes: new Uint8Array(),
        });
        pds.expire();
        const refused = yield* publishTo("refused-token", workspaceId, headers, [blueskyId], []);
        assert.strictEqual(resultOf(refused), "failed");
        const marked = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) => access?._tag === "Connected" && access.reconnectNeeded,
        );
        assert.isTrue(marked?._tag === "Connected" && marked.reconnectNeeded);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a connect link's sign-in is finished by the browser that started it, and another browser spends nothing",
    () => {
      const { instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("link-browser");
        const token = "synthetic-connect-link-token-browser";
        yield* (yield* SocialAccountsApi.Client)
          .CreateLink(
            {
              linkId: ConnectLinkId.make(createHash("sha256").update(token).digest("hex")),
              workspaceId,
              platforms: ["mastodon"],
              accountId: null,
              login: null,
              hours: 2,
              returnUrl: null,
              locale: null,
            },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const linkHeaders = { "x-connect-link-token": token, origin };
        const started = yield* HttpClient.execute(
          HttpClientRequest.post("/api/connect-links/start").pipe(
            HttpClientRequest.setHeaders(linkHeaders),
            HttpClientRequest.bodyJsonUnsafe({ platform: "mastodon", server: "mastodon.test" }),
          ),
        ).pipe(Effect.orDie);
        assert.strictEqual(started.status, 200);
        const nonce = /peal_connect_link=([^;]+)/u.exec(String(started.headers["set-cookie"]))?.[1];
        assert.isDefined(nonce);
        const url = ((yield* started.json.pipe(Effect.orDie)) as { readonly url: string }).url;
        const back = instance.approve(url);
        // Another browser, with the code: refused before the code is exchanged or the attempt spent.
        const stranger = yield* post(
          "/api/connect-links/complete",
          { ...linkHeaders, cookie: "peal_connect_link=synthetic-other-browser" },
          {
            platform: "mastodon",
            ...back,
          },
        );
        assert.notStrictEqual(stranger.status, 200);
        // The browser that started it still finishes it.
        const own = yield* post(
          "/api/connect-links/complete",
          { ...linkHeaders, cookie: `peal_connect_link=${nonce}` },
          {
            platform: "mastodon",
            ...back,
          },
        );
        assert.strictEqual(own.status, 200, JSON.stringify(own.json));
        assert.strictEqual((own.json["socialAccountIds"] as ReadonlyArray<string>).length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("the gate's renewal for the ports with their own adapter", () => {
  // The PDS issues access tokens that have run out by the time they are used (`isRunningOut`'s margin).
  it.live(
    "a metrics read on an account whose access token ran out renews it first",
    () => {
      const { pds, instance, layer } = served({ accessSeconds: 5 });
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("metrics");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        const before = yield* socialAccounts.Access.get(blueskyId);
        const sessions = pds.sessions();
        const read = yield* (yield* Reader).socialAccount({
          socialAccountId: blueskyId,
          workspaceId,
          platform: "bluesky",
        });
        assert.strictEqual(read.counters.followers, 12);
        // One renewal, made before the read: the token it was read with is the new one.
        assert.strictEqual(pds.sessions(), sessions + 1);
        const after = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) =>
            access?._tag === "Connected" &&
            before?._tag === "Connected" &&
            access.generation > before.generation,
        );
        assert.isFalse(after?._tag === "Connected" && after.reconnectNeeded);
      }).pipe(Effect.provide(Layer.merge(layer, RuntimeContext.phantom)));
    },
    60_000,
  );

  it.live(
    "a comment read on an account whose access token ran out renews it first",
    () => {
      const { pds, instance, layer } = served({ accessSeconds: 5 });
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("comments");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const sessions = pds.sessions();
        const read = yield* (yield* InboxGate).through(blueskyId, ({ adapter, secret }) =>
          commentsOf(adapter).read({
            secret,
            platformPostId: `at://${account.did}/app.bsky.feed.post/synthetic`,
          }),
        );
        // Read, not put off: the post is not there, which the PDS said.
        assert.strictEqual(read._tag, "Missing");
        assert.strictEqual(pds.sessions(), sessions + 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a comment read the platform refuses twice marks the account to reconnect",
    () => {
      const { pds, instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("comments-refused");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        const sessions = pds.sessions();
        pds.refuseTokens();
        const refused = yield* (yield* InboxGate)
          .through(blueskyId, ({ adapter, secret }) =>
            commentsOf(adapter).read({
              secret,
              platformPostId: `at://${account.did}/app.bsky.feed.post/synthetic`,
            }),
          )
          .pipe(Effect.flip);
        assert.strictEqual(refused.reason, "reconnectNeeded");
        // Refused, renewed once, refused again.
        assert.strictEqual(pds.sessions(), sessions + 1);
        const marked = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) => access?._tag === "Connected" && access.reconnectNeeded,
        );
        assert.isTrue(marked?._tag === "Connected" && marked.reconnectNeeded);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("TikTok and Snapchat through the routes", () => {
  /** Starts a sign-in on the platform's page, and comes back with the fake's code. */
  const connect = (platform: string, workspaceId: WorkspaceId, headers: Record<string, string>) =>
    Effect.gen(function* () {
      const started = yield* post(`/api/v1/social-accounts/connect/${platform}`, headers, {
        workspaceId,
      });
      assert.strictEqual(started.status, 200, JSON.stringify(started.json));
      const state = new URL(String(started.json["url"])).searchParams.get("state") ?? "";
      const back = yield* post(`/api/v1/social-accounts/connect/${platform}/callback`, headers, {
        state,
        code: "synthetic-code",
      });
      assert.strictEqual(back.status, 200, JSON.stringify(back.json));
      const [id] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
      if (id === undefined) return assert.fail("an account connected");
      yield* waitFor(
        (yield* SocialAccountsInternalApi.Client).Access.get(id),
        (access) => access?._tag === "Connected",
      );

      return id;
    });

  it.live(
    "a TikTok creator and a Snapchat profile connect; the composer reads the creator through the gate, a refused token renewed",
    () => {
      const { tiktok, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("video");
        const tiktokId = yield* connect("tiktok", workspaceId, headers);
        const snapId = yield* connect("snapchat", workspaceId, headers);
        const snap = yield* (yield* SocialAccountsInternalApi.Client).Access.get(snapId);
        assert.strictEqual(snap?._tag, "Connected");
        assert.isString(snapProfileId);

        // The composer's read: publishing's `Lookup`, through the gate.
        const publishing = yield* PublishingApi.Client;
        const creator = yield* publishing.Lookup(
          { socialAccountId: tiktokId, ask: { _tag: "TikTokCreator" } },
          { headers },
        );
        assert.strictEqual(creator._tag, "TikTokCreator");
        assert.strictEqual(creator._tag === "TikTokCreator" ? creator.posting._tag : null, "Ready");
        assert.isFalse(creator._tag === "TikTokCreator" && creator.takesPhotos);

        // TikTok no longer takes the token: the gate renews it once, and the read goes through.
        tiktok.revoke();
        const again = yield* publishing.Lookup(
          { socialAccountId: tiktokId, ask: { _tag: "TikTokCreator" } },
          { headers },
        );
        assert.strictEqual(again._tag, "TikTokCreator");

        // Another platform's account is refused before any call; someone without a session reads nothing.
        const elsewhere = yield* publishing
          .Lookup({ socialAccountId: snapId, ask: { _tag: "TikTokCreator" } }, { headers })
          .pipe(Effect.flip);
        assert.strictEqual(elsewhere._tag, "LookupFailed");
        const stranger = yield* publishing
          .Lookup(
            { socialAccountId: tiktokId, ask: { _tag: "TikTokCreator" } },
            { headers: { origin } },
          )
          .pipe(Effect.flip);
        assert.notStrictEqual(stranger._tag, "LookupFailed");
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("X through the routes", () => {
  it.live(
    "an X account connects with PKCE through the routes, and a post goes out once through the gate",
    () => {
      const { x, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("x");
        const started = yield* post("/api/v1/social-accounts/connect/x", headers, { workspaceId });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const back = yield* post(
          "/api/v1/social-accounts/connect/x/callback",
          headers,
          x.approve(String(started.json["url"])),
        );
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [xId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (xId === undefined) return assert.fail("an account connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(xId),
          (access) => access?._tag === "Connected",
        );
        const finished = yield* publishTo("x", workspaceId, headers, [xId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(x.posts().length, 1);
        assert.strictEqual(x.tokensIssued(), 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("YouTube through the routes", () => {
  it.live(
    "a channel connects on Google's page through the routes; a metrics read after its access token ran out renews it first",
    () => {
      const { google, layer } = served({ accessSeconds: 5 });
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("youtube");
        const started = yield* post("/api/v1/social-accounts/connect/youtube", headers, {
          workspaceId,
        });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const back = yield* post(
          "/api/v1/social-accounts/connect/youtube/callback",
          headers,
          google.approve(String(started.json["url"])),
        );
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [channelId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (channelId === undefined) return assert.fail("a channel connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(channelId),
          (access) => access?._tag === "Connected",
        );
        const read = yield* (yield* Reader).socialAccount({
          socialAccountId: channelId,
          workspaceId,
          platform: "youtube",
        });
        assert.strictEqual(read.counters.followers, 1200);
        // The code traded once, then one renewal before the read.
        assert.deepStrictEqual(google.tokenRequests(), ["authorization_code", "refresh_token"]);
      }).pipe(Effect.provide(Layer.merge(layer, RuntimeContext.phantom)));
    },
    60_000,
  );
});

describe("Threads through the routes", () => {
  it.live(
    "a Threads account connects on its page through the routes, and a post goes out once through the gate, its container published once",
    () => {
      const { threadsApi, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("threads");
        const started = yield* post("/api/v1/social-accounts/connect/threads", headers, {
          workspaceId,
        });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const state = new URL(String(started.json["url"])).searchParams.get("state") ?? "";
        const back = yield* post("/api/v1/social-accounts/connect/threads/callback", headers, {
          state,
          code: threadsApi.approve(),
        });
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [threadsId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (threadsId === undefined) return assert.fail("an account connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(threadsId),
          (access) => access?._tag === "Connected",
        );
        const finished = yield* publishTo("threads", workspaceId, headers, [threadsId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(threadsApi.store.media.length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});
