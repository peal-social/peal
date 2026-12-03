import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { instagramAdapter } from "../../src/Platforms/Instagram/InstagramAdapter.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeInstagram } from "./instagramFake.ts";
import { fakeFacebook, hosts } from "./metaFake.ts";
import { app, jpeg, jpegToo, MetaFiles, quick, video } from "./metaSupport.ts";
import { callOf, scripted, socialAccountId } from "./support.ts";

// The Instagram adapter against fakes of both ways in: Instagram Login
// (the account's own renewable token on Instagram's host, no proof) and
// Facebook Login through a Page (the Page's token on Facebook's host, with
// the proof). A post is a container processed, then published once; a
// lost publish is settled by the container's status, never doubled.

const redirectUri = "https://app.peal.test/connect/instagram/callback";

const setUp = (
  way: "instagramLogin" | "facebookLogin",
  options: { readonly processingReads?: number; readonly quotaFull?: boolean } = {},
) =>
  Effect.gen(function* () {
    const facebook = fakeFacebook();
    const instagram = fakeInstagram(facebook.graphHandler, {
      ...options,
      pageToken: facebook.pageToken,
      accountId: facebook.instagramId,
    });
    const instagramGraph = scripted(
      instagram.handlers[hosts.instagramGraph] ?? (() => ({ status: 404 })),
    );
    const http = fakeHttp({
      ...facebook.handlers,
      ...instagram.handlers,
      [hosts.instagramGraph]: instagramGraph.handler,
      [hosts.facebookGraph]: instagram.facebookGraph,
    });
    const adapter = yield* instagramAdapter({
      instagramApp: app,
      metaApp: app,
      hosts,
      comments: true,
      messages: true,
      polling: quick,
    }).pipe(Effect.provide(Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes)));
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Instagram signs in on a page");
    const started = yield* signIn.start({
      state: "synthetic-state",
      redirectUri,
      server: null,
      login: way,
    });
    const code = way === "instagramLogin" ? instagram.approve() : facebook.approve();
    const [account] = yield* signIn.complete({
      code,
      redirectUri,
      kept: started.kept,
      server: null,
      login: way,
    });
    if (account === undefined) return yield* Effect.die("one account reached");
    const store = way === "instagramLogin" ? instagram.login : instagram.page;
    return {
      facebook,
      instagram,
      instagramGraph,
      store,
      http,
      adapter,
      signIn,
      started,
      account,
      grant: { socialAccountId, secret: account.secret },
    };
  });

describe("Instagram", () => {
  it.effect(
    "Instagram Login reaches the professional account with a token renewed with itself",
    () =>
      Effect.gen(function* () {
        const { started, account, instagram, adapter } = yield* setUp("instagramLogin");
        assert.strictEqual(new URL(started.url).origin, hosts.instagramAuthorize);
        assert.strictEqual(started.server, "instagramLogin");
        assert.strictEqual(account.platformAccountId, instagram.loginUserId);
        assert.deepStrictEqual(account.secret.account, {
          id: instagram.loginUserId,
          server: "instagramLogin",
        });
        assert.strictEqual(account.lifetime._tag, "Renewable");
        const renewed = yield* adapter.renew!({ socialAccountId, secret: account.secret });
        assert.notStrictEqual(renewed.secret.accessToken, account.secret.accessToken);
        const again = yield* adapter.renew!({ socialAccountId, secret: account.secret }).pipe(
          Effect.flip,
        );
        assert.strictEqual(again._tag, "TokenRefused");
      }),
  );

  it.effect(
    "a renewal Meta refuses for a rate limit, an outage or a permission keeps the token; only its refusal of the token is the token's",
    () =>
      Effect.gen(function* () {
        const { account, adapter, instagramGraph } = yield* setUp("instagramLogin");
        const renewal = (request: { readonly path: string }) =>
          request.path === "/refresh_access_token";
        instagramGraph.answerNext(
          renewal,
          { status: 400, body: { error: { code: 4 } } },
          { status: 403, body: { error: { code: 17 } } },
          { status: 400, body: { error: { code: 2, is_transient: true } } },
          { status: 403, body: { error: { code: 200 } } },
          { status: 400, body: { error: { code: 190 } } },
        );
        const tags: Array<string> = [];
        for (let attempt = 0; attempt < 5; attempt += 1) {
          tags.push(
            (yield* adapter.renew!({ socialAccountId, secret: account.secret }).pipe(Effect.flip))
              ._tag,
          );
        }
        assert.deepStrictEqual(tags, [
          "Unavailable",
          "Unavailable",
          "Unavailable",
          "Unavailable",
          "TokenRefused",
        ]);
      }),
  );

  it.effect(
    "Facebook Login reaches the account a Page links, with the Page's lasting token, never renewed",
    () =>
      Effect.gen(function* () {
        const { account, facebook, adapter } = yield* setUp("facebookLogin");
        assert.strictEqual(account.platformAccountId, facebook.instagramId);
        assert.strictEqual(account.handle, "@syntheticgram");
        assert.deepStrictEqual(account.secret.account, {
          id: facebook.instagramId,
          server: "facebookLogin",
        });
        assert.deepStrictEqual(account.lifetime, { _tag: "Lasting" });
        const refused = yield* adapter.renew!({ socialAccountId, secret: account.secret }).pipe(
          Effect.flip,
        );
        assert.strictEqual(refused._tag, "TokenRefused");
      }),
  );

  it.effect("a code exchanged twice is refused", () =>
    Effect.gen(function* () {
      const { signIn, started } = yield* setUp("instagramLogin");
      const refused = yield* signIn
        .complete({
          code: "synthetic-ig-code-1#_",
          redirectUri,
          kept: started.kept,
          server: null,
          login: "instagramLogin",
        })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "SignInRefused");
    }),
  );

  for (const way of ["instagramLogin", "facebookLogin"] as const) {
    it.effect(
      `${way}: an image goes out once its container is processed, with its caption and alt text`,
      () =>
        Effect.gen(function* () {
          const { store, adapter, account } = yield* setUp(way, { processingReads: 2 });
          const outcome = yield* adapter.publish(
            yield* callOf(account.secret, `key-image-${way}`, {
              media: [{ assetId: jpeg, altText: "A synthetic pixel" }],
            }),
          );
          assert.strictEqual(outcome._tag, "Live");
          assert.include(
            outcome._tag === "Live" ? (outcome.permalink ?? "") : "",
            "instagram.test/p/",
          );
          const [container] = [...store.containers.values()];
          assert.strictEqual(container?.params["alt_text"], "A synthetic pixel");
          assert.strictEqual(store.media.length, 1);
        }),
    );
  }

  it.effect(
    "a carousel's items are made first, then its own container; a reel takes its options",
    () =>
      Effect.gen(function* () {
        const { store, adapter, account } = yield* setUp("instagramLogin");
        yield* adapter.publish(
          yield* callOf(account.secret, "key-carousel", {
            media: [
              { assetId: jpeg, altText: "" },
              { assetId: jpegToo, altText: "" },
              { assetId: video, altText: "" },
            ],
          }),
        );
        const containers = [...store.containers.values()];
        assert.strictEqual(
          containers.filter((each) => each.params["is_carousel_item"] === true).length,
          3,
        );
        assert.strictEqual(containers.at(-1)?.params["media_type"], "CAROUSEL");
        yield* adapter.publish(
          yield* callOf(account.secret, "key-reel", {
            media: [{ assetId: video, altText: "" }],
            options: {
              platform: "instagram",
              shareToFeed: true,
              trialReel: "manual",
              thumbOffsetMs: 1500,
            },
          }),
        );
        const reel = [...store.containers.values()].at(-1)?.params;
        assert.strictEqual(reel?.["media_type"], "REELS");
        assert.strictEqual(reel?.["thumb_offset"], "1500");
        assert.deepStrictEqual(reel?.["trial_params"], { graduation_strategy: "MANUAL" });
      }),
  );

  it.effect("a full publishing quota refuses before any container is made", () =>
    Effect.gen(function* () {
      const { store, adapter, account } = yield* setUp("instagramLogin", { quotaFull: true });
      const refused = yield* adapter
        .publish(
          yield* callOf(account.secret, "key-quota", { media: [{ assetId: jpeg, altText: "" }] }),
        )
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "RateLimited");
      assert.strictEqual(store.containers.size, 0);
    }),
  );

  it.effect("a post without media is refused before anything is sent", () =>
    Effect.gen(function* () {
      const { adapter, account } = yield* setUp("instagramLogin");
      const refused = yield* adapter
        .publish(yield* callOf(account.secret, "key-empty", { media: [] }))
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "ContentRefused");
    }),
  );

  it.effect(
    "a publish whose answer was lost is settled by its container's status: live, never published twice",
    () =>
      Effect.gen(function* () {
        const { store, http, adapter, account } = yield* setUp("facebookLogin");
        const call = yield* callOf(account.secret, "key-lost", {
          media: [{ assetId: jpeg, altText: "" }],
        });
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith("/media_publish"),
          "loseAnswer",
        );
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        assert.strictEqual(
          outcome._tag === "Live" ? outcome.platformPostId : "",
          store.media[0]?.id,
        );
        assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
        assert.strictEqual(store.media.length, 1);
      }),
  );

  it.effect(
    "a post whose answer was lost and that no lookup finds is unknown, never live under its container's id",
    () =>
      Effect.gen(function* () {
        const { http, adapter, account } = yield* setUp("facebookLogin");
        const call = yield* callOf(account.secret, "key-lost-unfound", {
          media: [{ assetId: jpeg, altText: "" }],
        });
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith("/media_publish"),
          "loseAnswer",
        );
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.method === "GET" && request.path.endsWith("/media"),
          "unreachable",
        );
        assert.deepStrictEqual(yield* adapter.publish(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
      }),
  );

  it.effect(
    "a story whose publish answer was lost is unknown, for a person to confirm: no listing finds a story",
    () =>
      Effect.gen(function* () {
        const { http, adapter, account } = yield* setUp("facebookLogin");
        const call = yield* callOf(account.secret, "key-story-lost", {
          media: [{ assetId: jpeg, altText: "" }],
          options: { platform: "instagram", format: "story" },
        });
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith("/media_publish"),
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* adapter.publish(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.deepStrictEqual(yield* adapter.resume(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
      }),
  );

  it.effect(
    "a publish that never reached Meta is published on resume, once: the container was only finished",
    () =>
      Effect.gen(function* () {
        const { store, http, adapter, account } = yield* setUp("instagramLogin");
        const call = yield* callOf(account.secret, "key-unreached", {
          media: [{ assetId: jpeg, altText: "" }],
        });
        yield* http.next(
          hosts.instagramGraph,
          (request) => request.path.endsWith("/media_publish"),
          "unreachable",
        );
        yield* http.next(
          hosts.instagramGraph,
          (request) => request.path.endsWith("/media_publish"),
          "unreachable",
        );
        assert.deepStrictEqual(yield* adapter.publish(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual(store.media.length, 0);
        assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
        assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
        assert.strictEqual(store.media.length, 1);
      }),
  );

  it.effect("a refused token is the token's", () =>
    Effect.gen(function* () {
      const { instagram, adapter, account } = yield* setUp("instagramLogin");
      instagram.refuseTokens();
      const refused = yield* adapter
        .publish(
          yield* callOf(account.secret, "key-refused", { media: [{ assetId: jpeg, altText: "" }] }),
        )
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect(
    "a post is deleted, one already gone says so; the first comment is found again by its text",
    () =>
      Effect.gen(function* () {
        const { store, http, adapter, account, grant } = yield* setUp("instagramLogin");
        const live = yield* adapter.publish(
          yield* callOf(account.secret, "key-delete", { media: [{ assetId: jpeg, altText: "" }] }),
        );
        const platformPostId = live._tag === "Live" ? live.platformPostId : "";
        const reply = {
          grant,
          platformPostId,
          kind: "comment" as const,
          text: "A synthetic first comment",
          idempotencyKey: "key-first",
          startedAt: (yield* callOf(account.secret, "x")).startedAt,
        };
        yield* http.next(
          hosts.instagramGraph,
          (request) => request.path.endsWith("/comments") && request.method === "POST",
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* adapter.reply!(reply), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual((yield* adapter.findReply!(reply))._tag, "Live");
        assert.strictEqual(store.comments.length, 1);
        assert.deepStrictEqual(yield* adapter.remove!({ grant, platformPostId, resumed: false }), {
          alreadyGone: false,
        });
        assert.deepStrictEqual(yield* adapter.remove!({ grant, platformPostId, resumed: true }), {
          alreadyGone: true,
        });
      }),
  );
});
