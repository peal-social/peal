import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Key } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { PublishCall } from "../../src/Platforms/Adapter.ts";
import {
  type BlueskySettings,
  blueskyPlatform,
} from "../../src/Platforms/Bluesky/BlueskyAdapter.ts";
import { blueskyInbox } from "../../src/Platforms/Bluesky/BlueskyInbox.ts";
import { newKey } from "../../src/Platforms/Bluesky/Dpop.ts";
import {
  blueskyScope,
  clientIdOf,
  clientMetadataOf,
  jwksOf,
} from "../../src/Platforms/Bluesky/OAuth.ts";
import { metricsOf } from "../../src/Platforms/CountMetrics.ts";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import { fakeOAuthWorld, oauthWorld } from "./blueskyOAuthFake.ts";
import { fakeHttp } from "./fakeServers.ts";
import { callOf, image, png, socialAccountId, workspaceId } from "./support.ts";

// Bluesky with the AT Protocol's OAuth: a member's handle resolved to their
// PDS and its authorization server, a pushed request with PKCE and a DPoP
// proof signed by Peal's client key, the code exchanged for tokens bound to
// a key Peal holds for the session; then every call to the PDS carries a
// proof (the nonce the server asks for fetched once), reads go to the
// public AppView as no one, a video goes through the video service, the
// gates go with their post in one write, and a refresh token works once.

const clientKey = newKey();
const publicUrl = "https://app.peal.test";
const redirectUri = `${publicUrl}/connect/bluesky/callback`;
const video = MediaAssetId.make("asset-platforms-video");
const mp4 = new Uint8Array(4096).fill(7);

/** A PNG and an MP4, ready. */
const Files = Layer.succeed(MediaFiles, {
  hold: () => Effect.void,
  deliver: ({ assetId }) =>
    assetId === image || assetId === video
      ? Effect.succeed({
          assetId,
          contentType: assetId === image ? ("image/png" as const) : ("video/mp4" as const),
          kind: assetId === image ? ("image" as const) : ("video" as const),
          byteSize: assetId === image ? png.byteLength : mp4.byteLength,
          metadata: {
            width: 16,
            height: 9,
            durationMs: assetId === image ? null : 3000,
            codec: null,
            pages: null,
          },
          altText: null,
          fileName: `${assetId}.${assetId === image ? "png" : "mp4"}`,
          key: Key.make(`media/${workspaceId}/${assetId}`),
          download: {
            method: "GET" as const,
            url: "https://bucket.invalid/synthetic",
            headers: {},
            expiresAt: DateTime.makeUnsafe(0),
          },
        })
      : Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
  bytes: (file) => Effect.succeed(file.assetId === image ? png : mp4),
  slice: (file, { start, end }) =>
    Effect.succeed((file.assetId === image ? png : mp4).subarray(start, end)),
});

const settings: BlueskySettings = {
  entryway: new URL(oauthWorld.pds),
  appView: new URL(oauthWorld.appView),
  videoService: new URL(oauthWorld.video),
  videoPoll: "1 millis",
  oauth: {
    mode: { _tag: "confidential", keys: [{ kid: "synthetic-key-1", key: clientKey }] },
    publicUrl,
    defaultService: new URL(oauthWorld.pds),
    plcDirectory: new URL(oauthWorld.plc),
  },
};

const setUp = (options: { readonly accessSeconds?: number } = {}) =>
  Effect.gen(function* () {
    const world = fakeOAuthWorld({ clientKey: clientKey.publicJwk, ...options });
    const http = fakeHttp(world.servers);
    const layer = Layer.merge(http.layer, Files);
    const { adapter } = yield* blueskyPlatform(settings).pipe(Effect.provide(layer));
    const inbox = yield* blueskyInbox(settings).pipe(Effect.provide(layer));
    if (adapter.signIn._tag !== "Redirect")
      return yield* Effect.die("Bluesky with OAuth signs in on a page");
    const started = yield* adapter.signIn.start({
      state: "synthetic-state",
      redirectUri,
      server: `@${oauthWorld.handle}`,
    });
    const approved = world.approve(started.url);
    if (approved === null) return yield* Effect.die("the authorization server knows the request");
    const [reached] = yield* adapter.signIn.complete({
      code: approved.code,
      redirectUri,
      kept: started.kept,
      server: started.server,
      issuer: approved.iss,
    });
    if (reached === undefined) return yield* Effect.die("one account reached");

    return { world, http, adapter, inbox, reached, started, approved };
  });

/** The client's settings with these keys, the first one signing. */
const withKeys = (
  keys: ReadonlyArray<{ readonly kid: string; readonly key: ReturnType<typeof newKey> }>,
): BlueskySettings => {
  const oauth = settings.oauth;
  if (oauth === undefined) throw new Error("OAuth is set");
  return { ...settings, oauth: { ...oauth, mode: { _tag: "confidential", keys } } };
};

describe("Bluesky with OAuth", () => {
  it("publishes the client's metadata and public keys, never the private half", () => {
    const oauth = settings.oauth;
    if (oauth === undefined) return assert.fail("OAuth is set");
    const metadata = clientMetadataOf(oauth);
    assert.strictEqual(
      metadata.client_id,
      `${publicUrl}/api/channels/oauth/bluesky/client-metadata.json`,
    );
    assert.deepStrictEqual(metadata.redirect_uris, [redirectUri]);
    assert.strictEqual(metadata.token_endpoint_auth_method, "private_key_jwt");
    assert.isTrue(metadata.dpop_bound_access_tokens);
    const [key] = jwksOf(oauth.mode).keys;
    assert.strictEqual(key?.kid, "synthetic-key-1");
    assert.notProperty(key ?? {}, "d");
    assert.strictEqual(
      clientIdOf({ mode: { _tag: "loopback" }, publicUrl: "http://localhost:3000" }).startsWith(
        "http://localhost?",
      ),
      true,
    );
  });

  it.effect(
    "a handle signs in through its PDS's authorization server: PAR, PKCE, DPoP, a signed client assertion",
    () =>
      Effect.gen(function* () {
        const { world, reached, started, approved } = yield* setUp();
        assert.strictEqual(approved.state, "synthetic-state");
        assert.isTrue(started.url.startsWith(`${oauthWorld.auth}/oauth/authorize?`));
        const [asked] = world.asked();
        assert.strictEqual(asked?.get("scope"), blueskyScope);
        assert.strictEqual(asked?.get("code_challenge_method"), "S256");
        assert.strictEqual(asked?.get("login_hint"), oauthWorld.handle);
        assert.strictEqual(reached.platformAccountId, oauthWorld.did);
        assert.strictEqual(reached.handle, `@${oauthWorld.handle}`);
        assert.strictEqual(reached.displayName, "Synthetic OAuth Sky");
        assert.deepStrictEqual(reached.secret.account, {
          id: oauthWorld.did,
          server: oauthWorld.pds,
        });
        assert.strictEqual(reached.secret.dpop?.issuer, oauthWorld.auth);
        assert.strictEqual(reached.lifetime._tag, "Renewable");
        // The authorization server asked for a nonce once, then had it.
        assert.isTrue(world.proofs().some((proof) => proof.nonce === "auth-nonce-0"));
      }),
  );

  it.effect("a code exchanged by another key, or twice, is refused", () =>
    Effect.gen(function* () {
      const { adapter, started, approved } = yield* setUp();
      if (adapter.signIn._tag !== "Redirect") return;
      const again = yield* adapter.signIn
        .complete({
          code: approved.code,
          redirectUri,
          kept: started.kept,
          server: null,
          issuer: approved.iss,
        })
        .pipe(Effect.flip);
      assert.strictEqual(again._tag === "SignInRefused" ? again.reason : again._tag, "denied");
    }),
  );

  it.effect(
    "a way back that names another authorization server, or none, is refused before the code is exchanged",
    () =>
      Effect.gen(function* () {
        const world = fakeOAuthWorld({ clientKey: clientKey.publicJwk });
        const { adapter } = yield* blueskyPlatform(settings).pipe(
          Effect.provide(Layer.merge(fakeHttp(world.servers).layer, Files)),
        );
        if (adapter.signIn._tag !== "Redirect") return;
        const started = yield* adapter.signIn.start({
          state: "synthetic-state",
          redirectUri,
          server: `@${oauthWorld.handle}`,
        });
        const approved = world.approve(started.url);
        if (approved === null) return assert.fail("the authorization server knows the request");
        const request = {
          code: approved.code,
          redirectUri,
          kept: started.kept,
          server: started.server,
        };
        const other = yield* adapter.signIn
          .complete({ ...request, issuer: "https://auth.other.test" })
          .pipe(Effect.flip);
        assert.strictEqual(other._tag === "SignInRefused" ? other.reason : other._tag, "failed");
        const none = yield* adapter.signIn.complete({ ...request, issuer: null }).pipe(Effect.flip);
        assert.strictEqual(none._tag === "SignInRefused" ? none.reason : none._tag, "failed");
        // The code was never spent: the issuer the request went to finishes it.
        const [reached] = yield* adapter.signIn.complete({ ...request, issuer: approved.iss });
        assert.strictEqual(reached?.platformAccountId, oauthWorld.did);
      }),
  );

  it.effect(
    "rotating the client's keys keeps every session; a refusal of the client is not the token's",
    () =>
      Effect.gen(function* () {
        const newer = newKey();
        const world = fakeOAuthWorld({
          clientKey: clientKey.publicJwk,
          clientKeys: {
            "synthetic-key-1": clientKey.publicJwk,
            "synthetic-key-2": newer.publicJwk,
          },
        });
        const layer = Layer.merge(fakeHttp(world.servers).layer, Files);
        const { adapter } = yield* blueskyPlatform(settings).pipe(Effect.provide(layer));
        if (adapter.signIn._tag !== "Redirect") return;
        const started = yield* adapter.signIn.start({
          state: "synthetic-state",
          redirectUri,
          server: `@${oauthWorld.handle}`,
        });
        const approved = world.approve(started.url);
        if (approved === null) return assert.fail("the authorization server knows the request");
        const [reached] = yield* adapter.signIn.complete({
          code: approved.code,
          redirectUri,
          kept: started.kept,
          server: started.server,
          issuer: approved.iss,
        });
        if (reached === undefined) return assert.fail("one account reached");
        // The operator added a key, which signs new sign-ins first: the session renews under the key it began with.
        const rotated = (yield* blueskyPlatform(
          withKeys([
            { kid: "synthetic-key-2", key: newer },
            { kid: "synthetic-key-1", key: clientKey },
          ]),
        ).pipe(Effect.provide(layer))).adapter;
        const renewed = yield* rotated.renew!({ socialAccountId, secret: reached.secret });
        assert.notStrictEqual(renewed.secret.refreshToken, reached.secret.refreshToken);
        // The key the session began with is gone: the server refuses the client, which marks nothing.
        const without = (yield* blueskyPlatform(
          withKeys([{ kid: "synthetic-key-2", key: newer }]),
        ).pipe(Effect.provide(layer))).adapter;
        const refused = yield* without.renew!({ socialAccountId, secret: renewed.secret }).pipe(
          Effect.flip,
        );
        assert.strictEqual(refused._tag, "Unavailable");
      }),
  );

  it.effect("a handle that resolves to nothing is the member's to fix", () =>
    Effect.gen(function* () {
      const { adapter } = yield* setUp();
      if (adapter.signIn._tag !== "Redirect") return;
      const refused = yield* adapter.signIn
        .start({ state: "s", redirectUri, server: "not a handle" })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "SignInRefused" ? refused.reason : refused._tag,
        "invalidServer",
      );
    }),
  );

  it.effect(
    "a post with an image goes out under DPoP, every call with a proof for its token and the PDS's nonce",
    () =>
      Effect.gen(function* () {
        const { world, adapter, reached } = yield* setUp();
        world.rotateNonces();
        const call = yield* callOf(reached.secret, "oauth-1", {
          text: "Hello @friend.bsky.test and @nobody.bsky.test",
        });
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        const [post] = world.records();
        const value = post?.value as {
          embed?: { $type: string };
          facets?: ReadonlyArray<{ features: ReadonlyArray<{ $type: string; did?: string }> }>;
        };
        assert.strictEqual(value.embed?.$type, "app.bsky.embed.images");
        assert.strictEqual(world.blobs().length, 1);
        // The handle that resolved is a mention; the one that did not stays text.
        const mentions = (value.facets ?? [])
          .flatMap((facet) => facet.features)
          .filter((feature) => feature.$type.endsWith("#mention"));
        assert.deepStrictEqual(
          mentions.map((feature) => feature.did),
          ["did:plc:bbbbbbbbbbbbbbbbbbbbbbbb"],
        );
        assert.isTrue(
          world
            .proofs()
            .some(
              (proof) =>
                proof.htu === `${oauthWorld.pds}/xrpc/com.atproto.repo.createRecord` &&
                proof.nonce === "pds-nonce-1",
            ),
        );
      }),
  );

  it.live(
    "a video goes to the video service under the PDS's token, and the post waits for its job",
    () =>
      Effect.gen(function* () {
        const { world, adapter, reached } = yield* setUp();
        const call = yield* callOf(reached.secret, "oauth-video", {
          media: [{ assetId: video, altText: "A synthetic clip" }],
        });
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        const [sent] = world.videos();
        assert.strictEqual(sent?.did, oauthWorld.did);
        assert.strictEqual(sent?.name, `${video}.mp4`);
        // Streamed with its length, as the service's guide sends a file.
        assert.strictEqual(sent?.declaredLength, String(mp4.byteLength));
        const value = world.records()[0]?.value as {
          embed?: {
            $type: string;
            alt?: string;
            video?: { ref: { $link: string } };
            aspectRatio?: unknown;
          };
        };
        assert.strictEqual(value.embed?.$type, "app.bsky.embed.video");
        assert.strictEqual(value.embed?.alt, "A synthetic clip");
        assert.strictEqual(value.embed?.video?.ref.$link, "bafy-oauth-video-1");
        assert.deepStrictEqual(value.embed?.aspectRatio, { width: 16, height: 9 });
      }),
  );

  it.live(
    "a video the service processed before is answered with that job, whose blob the post embeds",
    () =>
      Effect.gen(function* () {
        const { world, adapter, reached } = yield* setUp();
        const firstCall = yield* callOf(reached.secret, "oauth-video-1", {
          media: [{ assetId: video, altText: "" }],
        });
        const first = yield* adapter.publish(firstCall);
        assert.strictEqual(first._tag, "Live");
        const secondCall = yield* callOf(reached.secret, "oauth-video-2", {
          media: [{ assetId: video, altText: "" }],
        });
        const second = yield* adapter.publish(secondCall);
        assert.strictEqual(second._tag, "Live");
        assert.strictEqual(world.uploads(), 2);
        assert.strictEqual(world.videos().length, 1);
        const value = world.records()[1]?.value as {
          embed?: { video?: { ref: { $link: string } } };
        };
        assert.strictEqual(value.embed?.video?.ref.$link, "bafy-oauth-video-1");
      }),
  );

  it.effect("a video with another file is refused before anything is sent", () =>
    Effect.gen(function* () {
      const { world, adapter, reached } = yield* setUp();
      const call = yield* callOf(reached.secret, "oauth-mixed", {
        media: [
          { assetId: video, altText: "" },
          { assetId: image, altText: "" },
        ],
      });
      const refused = yield* adapter.publish(call).pipe(Effect.flip);
      assert.deepStrictEqual(
        refused._tag === "MediaRefused" ? refused.code : refused._tag,
        "videoWithOtherMedia",
      );
      assert.strictEqual(world.videos().length, 0);
    }),
  );

  it.effect(
    "who may reply and quoting go with the post in one write, under its key; a later part gets no threadgate",
    () =>
      Effect.gen(function* () {
        const { world, adapter, reached } = yield* setUp();
        const options = {
          platform: "bluesky",
          replies: "limited",
          replyFollowers: true,
          replyMentioned: true,
          disableQuotes: true,
        } as PublishCall["options"];
        const firstCall = yield* callOf(reached.secret, "oauth-gated", { media: [], options });
        const first = yield* adapter.publish(firstCall);
        assert.strictEqual(first._tag, "Live");
        const uri = first._tag === "Live" ? first.platformPostId : "";
        const rkey = uri.slice(uri.lastIndexOf("/") + 1);
        const threadgate = world
          .records()
          .find((each) => each.collection === "app.bsky.feed.threadgate");
        const postgate = world
          .records()
          .find((each) => each.collection === "app.bsky.feed.postgate");
        assert.strictEqual(threadgate?.rkey, rkey);
        assert.strictEqual(postgate?.rkey, rkey);
        assert.isDefined(threadgate);
        assert.deepStrictEqual(
          (threadgate.value as { allow: ReadonlyArray<{ $type: string }> }).allow.map(
            (rule) => rule.$type,
          ),
          ["app.bsky.feed.threadgate#mentionRule", "app.bsky.feed.threadgate#followerRule"],
        );
        const replyCall = yield* callOf(reached.secret, "oauth-gated-2", {
          media: [],
          options,
          replyTo: { parent: uri, root: uri },
        });
        yield* adapter.publish(replyCall);
        assert.strictEqual(
          world.records().filter((each) => each.collection === "app.bsky.feed.threadgate").length,
          1,
        );
        assert.strictEqual(
          world.records().filter((each) => each.collection === "app.bsky.feed.postgate").length,
          2,
        );
      }),
  );

  it.effect(
    "an answer lost after the gated post was made is found by its key; the post is never doubled",
    () =>
      Effect.gen(function* () {
        const { world, http, adapter, reached } = yield* setUp();
        const options = { platform: "bluesky", replies: "nobody" } as PublishCall["options"];
        const call = yield* callOf(reached.secret, "oauth-lost", { media: [], options });
        yield* http.next(
          oauthWorld.pds,
          (request) =>
            request.path.endsWith("applyWrites") && request.headers["dpop"] !== undefined,
          "loseAnswer",
        );
        const outcome = yield* adapter.publish(call);
        assert.deepStrictEqual(outcome, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
        assert.strictEqual(
          world.records().filter((each) => each.collection === "app.bsky.feed.post").length,
          1,
        );
      }),
  );

  it.effect(
    "an access token that ran out is refused as the token's; the refresh token works once, under the session's key",
    () =>
      Effect.gen(function* () {
        const { world, adapter, reached } = yield* setUp();
        world.expire();
        const expiredCall = yield* callOf(reached.secret, "oauth-expired", { media: [] });
        const refused = yield* adapter.publish(expiredCall).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
        const renewed = yield* adapter.renew!({ socialAccountId, secret: reached.secret });
        assert.notStrictEqual(renewed.secret.accessToken, reached.secret.accessToken);
        assert.notStrictEqual(renewed.secret.refreshToken, reached.secret.refreshToken);
        assert.strictEqual(renewed.secret.dpop?.key, reached.secret.dpop?.key);
        const renewedCall = yield* callOf(renewed.secret, "oauth-renewed", { media: [] });
        const renewedOutcome = yield* adapter.publish(renewedCall);
        assert.strictEqual(renewedOutcome._tag, "Live");
        const again = yield* adapter.renew!({ socialAccountId, secret: reached.secret }).pipe(
          Effect.flip,
        );
        assert.strictEqual(again._tag, "TokenRefused");
      }),
  );

  it.effect(
    "the inbox reads a post's replies from the AppView, answers one once, and finds a lost answer by its key",
    () =>
      Effect.gen(function* () {
        const { world, http, adapter, inbox, reached } = yield* setUp();
        const publishCall = yield* callOf(reached.secret, "oauth-inbox", { media: [] });
        const live = yield* adapter.publish(publishCall);
        const uri = live._tag === "Live" ? live.platformPostId : "";
        const comment = world.replyTo(uri, "A synthetic question");
        const read = yield* inbox.comments.read({ secret: reached.secret, platformPostId: uri });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.strictEqual(read.comments[0]?.text, "A synthetic question");
        assert.strictEqual(read.comments[0]?.author?.handle, "@reader.bsky.test");
        assert.isNull(read.comments[0]?.parentId);
        const call = {
          secret: reached.secret,
          platformCommentId: comment,
          text: "A synthetic answer",
          idempotencyKey: "reply-1",
          startedAt: yield* DateTime.now,
        };
        yield* http.next(
          oauthWorld.pds,
          (request) =>
            request.path.endsWith("createRecord") && request.headers["dpop"] !== undefined,
          "loseAnswer",
        );
        const replyOutcome = yield* inbox.comments.reply(call);
        assert.deepStrictEqual(replyOutcome, {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        const found = yield* inbox.comments.findReply(call);
        assert.strictEqual(found._tag, "Sent");
        const answers = world
          .records()
          .filter(
            (each) =>
              (each.value["reply"] as { parent?: { uri?: string } } | undefined)?.parent?.uri ===
              comment,
          );
        assert.strictEqual(answers.length, 1);
        const answer = answers[0];
        assert.isDefined(answer);
        assert.deepStrictEqual((answer.value["reply"] as { root: { uri: string } }).root.uri, uri);
        // The account's own answer is its own, not a comment to answer.
        const reread = yield* inbox.comments.read({ secret: reached.secret, platformPostId: uri });
        assert.isTrue(
          reread._tag === "Read" && reread.comments.some((each) => each.fromSocialAccount),
        );
        const missing = yield* inbox.comments.read({
          secret: reached.secret,
          platformPostId: `${uri}-gone`,
        });
        assert.deepStrictEqual(missing, { _tag: "Missing" });
        // Bluesky's chat is not read: its adapter has no messages, which the inbox refuses before any call.
        assert.isFalse("messages" in inbox);
      }),
  );

  it.effect(
    "the inbox hides a reply in its post's thread gate, and shows it again; asking twice changes nothing more",
    () =>
      Effect.gen(function* () {
        const { world, adapter, inbox, reached } = yield* setUp();
        const publishCall = yield* callOf(reached.secret, "oauth-hide", { media: [] });
        const live = yield* adapter.publish(publishCall);
        const uri = live._tag === "Live" ? live.platformPostId : "";
        const comment = world.replyTo(uri, "A synthetic heckle");
        const gateOf = () =>
          world
            .records()
            .find(
              (each) =>
                each.collection === "app.bsky.feed.threadgate" &&
                each.rkey === uri.slice(uri.lastIndexOf("/") + 1),
            );
        const call = { secret: reached.secret, platformCommentId: comment };
        yield* inbox.moderate({ ...call, action: "hide" });
        assert.deepStrictEqual(gateOf()?.value["hiddenReplies"], [comment]);
        assert.strictEqual(gateOf()?.value["post"], uri);
        yield* inbox.moderate({ ...call, action: "hide" });
        assert.deepStrictEqual(gateOf()?.value["hiddenReplies"], [comment]);
        yield* inbox.moderate({ ...call, action: "unhide" });
        assert.deepStrictEqual(gateOf()?.value["hiddenReplies"], []);
        // Nobody deletes another account's record; a comment gone is gone.
        assert.strictEqual(
          (yield* inbox.moderate({ ...call, action: "delete" }).pipe(Effect.flip)).reason,
          "refused",
        );
        const gone = yield* inbox
          .moderate({ ...call, platformCommentId: `${comment}-gone`, action: "hide" })
          .pipe(Effect.flip);
        assert.strictEqual(gone.reason, "commentGone");
      }),
  );

  it.effect("a reply to a comment no longer shown is refused, nothing sent", () =>
    Effect.gen(function* () {
      const { world, inbox, reached } = yield* setUp();
      const refused = yield* inbox.comments
        .reply({
          secret: reached.secret,
          platformCommentId: "at://did:plc:cccccccccccccccccccccccc/app.bsky.feed.post/gone",
          text: "x",
          idempotencyKey: "k",
          startedAt: yield* DateTime.now,
        })
        .pipe(Effect.flip);
      assert.strictEqual(refused.reason, "commentGone");
      assert.strictEqual(world.records().length, 0);
    }),
  );

  it.effect("metrics read a post's counts and the account's from the AppView", () =>
    Effect.gen(function* () {
      const { adapter, reached } = yield* setUp();
      const publishCall = yield* callOf(reached.secret, "oauth-metrics", { media: [] });
      const live = yield* adapter.publish(publishCall);
      const reader = metricsOf(adapter);
      if (reader === undefined) return assert.fail("Bluesky reads metrics");
      const call = { socialAccountId, secret: reached.secret, scopes: [] };
      const post = yield* reader.post({
        ...call,
        platformPostId: live._tag === "Live" ? live.platformPostId : "",
      });
      assert.deepStrictEqual(post, {
        _tag: "Counted",
        metrics: {
          likes: 3,
          comments: 0,
          shares: 1,
          quotes: 0,
          impressions: null,
          clicks: null,
          reach: null,
          saves: null,
          views: null,
        },
      });
      const accountMetrics = yield* reader.socialAccount(call);
      assert.deepStrictEqual(accountMetrics, {
        counters: { followers: 21, following: 4, posts: 1 },
        days: [],
      });
    }),
  );
});
