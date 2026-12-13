import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { facebookAdapter } from "../../src/Platforms/Facebook/FacebookAdapter.ts";
import { instagramAdapter } from "../../src/Platforms/Instagram/InstagramAdapter.ts";
import { metaMetrics } from "../../src/Platforms/Meta/MetaMetrics.ts";
import { threadsAdapter } from "../../src/Platforms/Threads/ThreadsAdapter.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeInstagram } from "./instagramFake.ts";
import { fakeFacebook, hosts } from "./metaFake.ts";
import { app, jpeg, MetaFiles, quick, video } from "./metaSupport.ts";
import { callOf, socialAccountId } from "./support.ts";
import { fakeThreads } from "./threadsFake.ts";

// The metrics readers of Facebook Pages, Instagram and Threads against the
// fakes: a post's counts and insights, an account's counters and the days
// its platform dated, a post gone missing, and Meta's refusal of the token
// answered as the token's, which only the gate acts on.

const redirectUri = "https://app.peal.test/cb";

const setUp = Effect.gen(function* () {
  const facebook = fakeFacebook();
  const instagram = fakeInstagram(facebook.graphHandler, {
    pageToken: facebook.pageToken,
    accountId: facebook.instagramId,
  });
  const threadsApi = fakeThreads();
  const http = fakeHttp({
    ...facebook.handlers,
    ...instagram.handlers,
    [hosts.facebookGraph]: instagram.facebookGraph,
    [hosts.threadsGraph]: threadsApi.handler,
  });
  const layer = Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes);
  const readers = yield* metaMetrics({ meta: app, hosts }).pipe(Effect.provide(layer));
  const fb = yield* facebookAdapter({ app, hosts, optionalScopes: [], polling: quick }).pipe(
    Effect.provide(layer),
  );
  const ig = yield* instagramAdapter({
    instagramApp: app,
    metaApp: app,
    hosts,
    comments: false,
    messages: false,
    polling: quick,
  }).pipe(Effect.provide(layer));
  const th = yield* threadsAdapter({ app, hosts, optionalScopes: [], polling: quick }).pipe(
    Effect.provide(layer),
  );
  if (
    fb.signIn._tag !== "Redirect" ||
    ig.signIn._tag !== "Redirect" ||
    th.signIn._tag !== "Redirect"
  )
    return yield* Effect.die("pages");
  const [page] = yield* fb.signIn.complete({
    code: facebook.approve(),
    redirectUri,
    kept: "",
    server: null,
  });
  const started = yield* ig.signIn.start({
    state: "s",
    redirectUri,
    server: null,
    login: "instagramLogin",
  });
  const [gram] = yield* ig.signIn.complete({
    code: instagram.approve(),
    redirectUri,
    kept: started.kept,
    server: null,
    login: "instagramLogin",
  });
  const [thread] = yield* th.signIn.complete({
    code: threadsApi.approve(),
    redirectUri,
    kept: "",
    server: null,
  });
  if (page === undefined || gram === undefined || thread === undefined)
    return yield* Effect.die("accounts");
  const liveOf = (outcome: { readonly _tag: string; readonly platformPostId?: string }) =>
    outcome.platformPostId ?? "";
  const fbCall = yield* callOf(page.secret, "fb", { media: [] });
  const fbPublished = yield* fb.publish(fbCall);
  const fbPost = liveOf(fbPublished);
  const fbVideoCall = yield* callOf(page.secret, "fb-video", {
    media: [{ assetId: video, altText: "" }],
  });
  const fbVideoPublished = yield* fb.publish(fbVideoCall);
  const fbVideoPost = liveOf(fbVideoPublished);
  const igCall = yield* callOf(gram.secret, "ig", { media: [{ assetId: jpeg, altText: "" }] });
  const igPublished = yield* ig.publish(igCall);
  const igPost = liveOf(igPublished);
  const thCall = yield* callOf(thread.secret, "th", { media: [] });
  const thPublished = yield* th.publish(thCall);
  const thPost = liveOf(thPublished);

  const read = (secret: typeof page.secret) => ({ socialAccountId, secret, scopes: [] });
  return {
    facebook,
    readers,
    page: read(page.secret),
    gram: read(gram.secret),
    thread: read(thread.secret),
    fbPost,
    fbVideoPost,
    igPost,
    thPost,
  };
});

describe("Meta's metrics", () => {
  it.effect(
    "a Facebook post's reactions, comments, shares and insights; the Page's followers and dated days",
    () =>
      Effect.gen(function* () {
        const { readers, page, fbPost } = yield* setUp;
        const post = yield* readers.facebook.post({ ...page, platformPostId: fbPost });
        assert.deepStrictEqual(post, {
          _tag: "Counted",
          metrics: {
            likes: 9,
            comments: 0,
            shares: 2,
            quotes: null,
            impressions: 300,
            clicks: null,
            reach: 250,
            saves: null,
            views: null,
          },
        });
        const account = yield* readers.facebook.socialAccount(page);
        assert.strictEqual(account.counters.followers, 120);
        assert.deepStrictEqual(JSON.parse(JSON.stringify(account.days)) as unknown, [
          { day: "2026-11-28", views: 40, reach: null },
          { day: "2026-11-29", views: 44, reach: 30 },
        ]);
      }),
  );

  it.effect("a Facebook video post populates views from post_video_views", () =>
    Effect.gen(function* () {
      const { readers, page, fbPost, fbVideoPost } = yield* setUp;
      const feedPost = yield* readers.facebook.post({ ...page, platformPostId: fbPost });
      assert.strictEqual(feedPost._tag === "Counted" ? feedPost.metrics.views : -1, null);
      const videoPost = yield* readers.facebook.post({ ...page, platformPostId: fbVideoPost });
      assert.strictEqual(videoPost._tag === "Counted" ? videoPost.metrics.views : -1, 180);
    }),
  );

  it.effect("an Instagram post's likes, comments and insights; the account's counters", () =>
    Effect.gen(function* () {
      const { readers, gram, igPost } = yield* setUp;
      const post = yield* readers.instagram.post({ ...gram, platformPostId: igPost });
      assert.strictEqual(post._tag === "Counted" ? post.metrics.likes : -1, 5);
      assert.strictEqual(post._tag === "Counted" ? post.metrics.reach : -1, 10);
      assert.strictEqual(post._tag === "Counted" ? post.metrics.saves : -1, 12);
      assert.strictEqual(post._tag === "Counted" ? post.metrics.views : -1, 11);
      const account = yield* readers.instagram.socialAccount(gram);
      assert.deepStrictEqual(account.counters, { followers: 40, following: 4, posts: 1 });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(account.days)) as unknown, [
        { day: "2026-11-29", views: null, reach: 21 },
      ]);
    }),
  );

  it.effect("a Threads post's insights, and the account's followers and views", () =>
    Effect.gen(function* () {
      const { readers, thread, thPost } = yield* setUp;
      const post = yield* readers.threads.post({ ...thread, platformPostId: thPost });
      assert.deepStrictEqual(post, {
        _tag: "Counted",
        metrics: {
          likes: 2,
          comments: 3,
          shares: 10,
          quotes: 5,
          impressions: 1,
          clicks: null,
          reach: null,
          saves: null,
          views: 1,
        },
      });
      const account = yield* readers.threads.socialAccount(thread);
      assert.strictEqual(account.counters.followers, 77);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(account.days)) as unknown, [
        { day: "2026-11-29", views: 12, reach: null },
      ]);
    }),
  );

  it.effect("a post gone is missing; a refused token is the token's", () =>
    Effect.gen(function* () {
      const { facebook, readers, page } = yield* setUp;
      assert.strictEqual(
        (yield* readers.facebook.post({ ...page, platformPostId: "1001_gone" }))._tag,
        "Missing",
      );
      facebook.refuseTokens();
      const refused = yield* readers.facebook.socialAccount(page).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );
});
