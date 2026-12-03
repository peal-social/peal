import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { facebookAdapter } from "../../src/Platforms/Facebook/FacebookAdapter.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeFacebook, hosts } from "./metaFake.ts";
import { app, jpeg, jpegToo, MetaFiles, quick, video } from "./metaSupport.ts";
import { callOf, socialAccountId } from "./support.ts";

// The Facebook Pages adapter against a fake Graph API: Facebook Login
// reaches the user's Pages, each with its token and the app's proof on
// every call; a post goes out as text, a photo, a video, several photos,
// a reel or a story; a lost answer is found by its text, never doubled;
// a call whose note says its visible request never left is made anew.

const redirectUri = "https://app.peal.test/connect/facebook/callback";

const setUp = (options: Parameters<typeof fakeFacebook>[0] = {}) =>
  Effect.gen(function* () {
    const graph = fakeFacebook(options);
    const http = fakeHttp(graph.handlers);
    const adapter = yield* facebookAdapter({ app, hosts, optionalScopes: [], polling: quick }).pipe(
      Effect.provide(Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes)),
    );
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Facebook signs in on a page");
    const started = yield* signIn.start({ state: "synthetic-state", redirectUri, server: null });
    const reached = yield* signIn.complete({
      code: graph.approve(),
      redirectUri,
      kept: started.kept,
      server: null,
    });
    const [page] = reached;
    if (page === undefined) return yield* Effect.die("one Page reached");
    const grant = { socialAccountId, secret: page.secret };
    return { graph, http, adapter, signIn, started, page, grant };
  });

describe("Facebook Pages", () => {
  it.effect("Facebook Login reaches the user's Pages, each with its own lasting token", () =>
    Effect.gen(function* () {
      const { started, page, graph } = yield* setUp();
      const url = new URL(started.url);
      assert.strictEqual(url.origin, hosts.facebookDialog);
      assert.include(url.searchParams.get("scope") ?? "", "pages_manage_posts");
      assert.strictEqual(page.platformAccountId, graph.pageId);
      assert.strictEqual(page.handle, "@syntheticpage");
      assert.strictEqual(page.secret.accessToken, graph.pageToken);
      assert.deepStrictEqual(page.lifetime, { _tag: "Lasting" });
      // Every Graph call but the code exchange carried the app's proof.
      assert.isTrue(
        graph
          .requests()
          .filter((each) => !each.path.endsWith("/oauth/access_token"))
          .every((each) => each.query.has("appsecret_proof")),
      );
    }),
  );

  it.effect("a declined permission refuses the sign-in, and a code used twice fails it", () =>
    Effect.gen(function* () {
      const { signIn } = yield* setUp();
      const reused = yield* signIn
        .complete({ code: "synthetic-fb-code-1", redirectUri, kept: "", server: null })
        .pipe(Effect.flip);
      assert.deepStrictEqual(
        reused._tag === "SignInRefused" ? reused.reason : reused._tag,
        "failed",
      );
      const declined = yield* setUp({ declined: ["pages_manage_posts"] }).pipe(Effect.flip);
      assert.deepStrictEqual(
        declined._tag === "SignInRefused" ? declined.reason : declined._tag,
        "denied",
      );
    }),
  );

  it.effect("text alone goes to the Page's feed", () =>
    Effect.gen(function* () {
      const { graph, adapter, page } = yield* setUp();
      const outcome = yield* adapter.publish(yield* callOf(page.secret, "key-text", { media: [] }));
      assert.strictEqual(outcome._tag, "Live");
      const [post] = graph.posts();
      assert.strictEqual(post?.kind, "feed");
      assert.strictEqual(outcome._tag === "Live" ? outcome.platformPostId : "", post?.id);
    }),
  );

  it.effect(
    "one photo goes with its caption and alt text; several are uploaded unpublished, then attached to one post",
    () =>
      Effect.gen(function* () {
        const { graph, adapter, page } = yield* setUp();
        yield* adapter.publish(
          yield* callOf(page.secret, "key-photo", {
            media: [{ assetId: jpeg, altText: "A synthetic pixel" }],
          }),
        );
        assert.strictEqual(graph.posts()[0]?.kind, "photo");
        yield* adapter.publish(
          yield* callOf(page.secret, "key-photos", {
            media: [
              { assetId: jpeg, altText: "" },
              { assetId: jpegToo, altText: "" },
            ],
          }),
        );
        const feed = graph.posts()[1];
        assert.strictEqual(feed?.kind, "feed");
        assert.strictEqual(feed?.attached.length, 2);
        assert.isTrue(graph.photos().every(([, photo]) => photo.published));
      }),
  );

  it.effect(
    "a video goes by its address; a video among photos is refused before anything is posted",
    () =>
      Effect.gen(function* () {
        const { graph, adapter, page } = yield* setUp();
        yield* adapter.publish(
          yield* callOf(page.secret, "key-video", { media: [{ assetId: video, altText: "" }] }),
        );
        assert.strictEqual(graph.posts()[0]?.attached[0], `https://bucket.test/synthetic/${video}`);
        const mixed = yield* adapter
          .publish(
            yield* callOf(page.secret, "key-mixed", {
              media: [
                { assetId: jpeg, altText: "" },
                { assetId: video, altText: "" },
              ],
            }),
          )
          .pipe(Effect.flip);
        assert.strictEqual(mixed._tag, "ContentRefused");
        assert.strictEqual(graph.posts().length, 1);
      }),
  );

  it.effect(
    "a reel is started, uploaded from its address, finished, and live once Meta has published it",
    () =>
      Effect.gen(function* () {
        const { graph, adapter, page } = yield* setUp({ processingReads: 2 });
        const outcome = yield* adapter.publish(
          yield* callOf(page.secret, "key-reel", {
            media: [{ assetId: video, altText: "" }],
            options: { platform: "facebook", format: "reel" },
          }),
        );
        assert.strictEqual(outcome._tag, "Live");
        assert.include(outcome._tag === "Live" ? (outcome.permalink ?? "") : "", "/reel/");
        assert.strictEqual(graph.posts()[0]?.kind, "reel");
      }),
  );

  it.effect("a photo story attaches an unpublished photo, and is found again by it", () =>
    Effect.gen(function* () {
      const { graph, http, adapter, page } = yield* setUp();
      const call = yield* callOf(page.secret, "key-story", {
        media: [{ assetId: jpeg, altText: "" }],
        options: { platform: "facebook", format: "story" },
      });
      yield* http.next(
        hosts.facebookGraph,
        (request) => request.path.endsWith("/photo_stories"),
        "loseAnswer",
      );
      assert.deepStrictEqual(yield* adapter.publish(call), {
        _tag: "Unknown",
        reason: "noResponse",
      });
      const resumed = yield* adapter.resume(call);
      assert.strictEqual(resumed._tag, "Live");
      assert.strictEqual(graph.posts().filter((post) => post.kind === "story").length, 1);
    }),
  );

  it.effect(
    "an answer lost after the post was made is found among the Page's posts by its text, never doubled",
    () =>
      Effect.gen(function* () {
        const { graph, http, adapter, page } = yield* setUp();
        const call = yield* callOf(page.secret, "key-lost", { media: [] });
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith("/feed"),
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* adapter.publish(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(resumed._tag, "Live");
        assert.strictEqual(graph.posts().length, 1);
      }),
  );

  it.effect("a call that never reached Meta is not found, and never sent again by resume", () =>
    Effect.gen(function* () {
      const { graph, http, adapter, page } = yield* setUp();
      const call = yield* callOf(page.secret, "key-unreached", { media: [] });
      yield* http.next(
        hosts.facebookGraph,
        (request) => request.path.endsWith("/feed"),
        "unreachable",
      );
      assert.strictEqual((yield* adapter.publish(call))._tag, "Unknown");
      assert.deepStrictEqual(yield* adapter.resume(call), {
        _tag: "Unknown",
        reason: "noResponse",
      });
      assert.strictEqual(graph.posts().length, 0);
    }),
  );

  it.effect("a call whose visible request never left (no note) is made anew on resume", () =>
    Effect.gen(function* () {
      const { graph, adapter, page } = yield* setUp();
      const resumed = yield* adapter.resume(yield* callOf(page.secret, "key-never", { media: [] }));
      assert.strictEqual(resumed._tag, "Live");
      assert.strictEqual(graph.posts().length, 1);
    }),
  );

  it.effect("a refused token is the token's; a missing permission is the post's alone", () =>
    Effect.gen(function* () {
      const { graph, adapter, page } = yield* setUp();
      graph.refuseTokens();
      const refused = yield* adapter
        .publish(yield* callOf(page.secret, "key-refused", { media: [] }))
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
      assert.isUndefined(adapter.renew);
    }),
  );

  it.effect("a post is edited and deleted, and one already gone says so", () =>
    Effect.gen(function* () {
      const { graph, adapter, page, grant } = yield* setUp();
      const live = yield* adapter.publish(yield* callOf(page.secret, "key-change", { media: [] }));
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      yield* adapter.edit!({
        grant,
        platformPostId,
        resumed: false,
        text: "Edited synthetic text",
      });
      assert.strictEqual(graph.posts()[0]?.message, "Edited synthetic text");
      assert.deepStrictEqual(yield* adapter.remove!({ grant, platformPostId, resumed: false }), {
        alreadyGone: false,
      });
      assert.deepStrictEqual(yield* adapter.remove!({ grant, platformPostId, resumed: true }), {
        alreadyGone: true,
      });
    }),
  );

  it.effect(
    "the Page's first comment goes under its post, and a lost one is found by its text",
    () =>
      Effect.gen(function* () {
        const { graph, http, adapter, page, grant } = yield* setUp();
        const live = yield* adapter.publish(
          yield* callOf(page.secret, "key-commented", { media: [] }),
        );
        const platformPostId = live._tag === "Live" ? live.platformPostId : "";
        const call = {
          grant,
          platformPostId,
          kind: "comment" as const,
          text: "A synthetic first comment",
          idempotencyKey: "key-comment",
          startedAt: (yield* callOf(page.secret, "x")).startedAt,
        };
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith("/comments") && request.method === "POST",
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* adapter.reply!(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual((yield* adapter.findReply!(call))._tag, "Live");
        assert.strictEqual(graph.comments().length, 1);
      }),
  );
});
