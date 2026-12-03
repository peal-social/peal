import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { Reached } from "../../src/Platforms/Adapter.ts";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { xAdapter } from "../../src/Platforms/X/XAdapter.ts";
import { xInbox } from "../../src/Platforms/X/XInbox.ts";
import { xMetrics } from "../../src/Platforms/X/XMetrics.ts";
import type { XSettings } from "../../src/Platforms/X/XSettings.ts";
import { fakeHttp } from "./fakeServers.ts";
import { gif, manyFiles, video, videoBytes } from "./manyFiles.ts";
import { callOf, image, scripted, socialAccountId } from "./support.ts";
import { fakeX } from "./xFake.ts";

// The X adapters against a fake X: a sign-in with PKCE and Basic
// credentials, a post with its image, a video in segments read a chunk at
// a time and waited for while X processes it, a thread's next part, a
// lost answer looked up and never sent twice, a call never reached,
// deletion, a repost, a refused token, renewal with a rotating refresh
// token, the operator's unpaid app, and the reads (metrics, replies).

const origin = "https://api.x.test";
const redirectUri = "https://app.peal.test/connect/x/callback";
const app = { clientId: "synthetic-x-client", clientSecret: "synthetic-x-secret" };
const settings: XSettings = {
  client: { clientId: app.clientId, clientSecret: Redacted.make(app.clientSecret) },
  api: new URL(origin),
  authorization: new URL("https://x.test/i/oauth2/authorize"),
  processingPoll: Duration.millis(5),
  processingPolls: 20,
};

const setUp = Effect.gen(function* () {
  const x = fakeX({ id: "4242", username: "synthetic" }, app);
  const api = scripted(x.handler);
  const http = fakeHttp({ [origin]: api.handler });
  const files = manyFiles();
  const context = Layer.mergeAll(http.layer, files.layer, MemoryCallNotes);
  const adapter = yield* xAdapter(settings).pipe(Effect.provide(context));
  const metrics = yield* xMetrics(settings).pipe(Effect.provide(context));
  const inbox = yield* xInbox(settings).pipe(Effect.provide(context));
  if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("X signs in on a page");
  const signIn = adapter.signIn;
  const started = yield* signIn.start({ state: "synthetic-state", redirectUri, server: null });
  const { code } = x.approve(started.url);
  const [reached] = yield* signIn.complete({ code, redirectUri, kept: started.kept, server: null });
  if (reached === undefined) return yield* Effect.die("one account reached");
  return { x, api, http, files, adapter, metrics, inbox, signIn, started, reached };
});

const grantOf = (reached: Reached) => ({ socialAccountId, secret: reached.secret });

describe("X", () => {
  it.effect(
    "signs in with PKCE (S256) and the app's Basic credentials, and reads the account",
    () =>
      Effect.gen(function* () {
        const { started, reached } = yield* setUp;
        assert.include(started.url, "code_challenge_method=S256");
        assert.include(started.url, "offline.access");
        assert.strictEqual(new URL(started.url).searchParams.get("state"), "synthetic-state");
        assert.strictEqual(reached.platformAccountId, "4242");
        assert.strictEqual(reached.handle, "@synthetic");
        assert.strictEqual(reached.displayName, "Synthetic X");
        assert.strictEqual(reached.lifetime._tag, "Renewable");
        assert.include(reached.scopes, "tweet.write");
        assert.strictEqual(reached.secret.account?.id, "4242");
      }),
  );

  it.effect("a code exchanged without its verifier is refused", () =>
    Effect.gen(function* () {
      const { x, signIn, started } = yield* setUp;
      const { code } = x.approve(started.url);
      const refused = yield* signIn
        .complete({ code, redirectUri, kept: "not-the-verifier", server: null })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "SignInRefused" ? refused.reason : refused._tag,
        "denied",
      );
    }),
  );

  it.effect("a post goes out with its image and its alt text", () =>
    Effect.gen(function* () {
      const { x, adapter, reached } = yield* setUp;
      const outcome = yield* adapter.publish(yield* callOf(reached.secret, "key-image"));
      assert.strictEqual(outcome._tag, "Live");
      const [post] = x.posts();
      assert.strictEqual(post?.mediaIds.length, 1);
      assert.strictEqual(x.media().get(post?.mediaIds[0] ?? "")?.alt, "A synthetic pixel");
      assert.strictEqual(
        outcome._tag === "Live" ? outcome.permalink : null,
        `https://x.com/i/status/${post?.id}`,
      );
    }),
  );

  it.live(
    "a video goes up in segments, a chunk read at a time, and the post waits until X processed it",
    () =>
      Effect.gen(function* () {
        const { x, files, adapter, reached } = yield* setUp;
        x.processFor(2);
        const outcome = yield* adapter.publish(
          yield* callOf(reached.secret, "key-video", { media: [{ assetId: video, altText: "" }] }),
        );
        assert.strictEqual(outcome._tag, "Live");
        const upload = x.media().get(x.posts()[0]?.mediaIds[0] ?? "");
        assert.strictEqual(upload?.category, "tweet_video");
        assert.strictEqual(upload?.segments.size, 3);
        assert.strictEqual(upload?.polls, 3);
        assert.isAtMost(files.largestRead(), 2 * 1024 * 1024);
        assert.isBelow(files.largestRead(), videoBytes.byteLength);
      }),
  );

  it.effect("a GIF with another file is refused, nothing posted", () =>
    Effect.gen(function* () {
      const { x, adapter, reached } = yield* setUp;
      const call = yield* callOf(reached.secret, "key-mixed", {
        media: [
          { assetId: gif, altText: "" },
          { assetId: image, altText: "" },
        ],
      });
      const refused = yield* adapter.publish(call).pipe(Effect.flip);
      assert.deepStrictEqual(
        [refused._tag, "code" in refused ? refused.code : null],
        ["MediaRefused", "mixedMedia"],
      );
      assert.strictEqual(x.posts().length, 0);
    }),
  );

  it.effect(
    "a thread's next part replies to the part before it, and the options go with the first",
    () =>
      Effect.gen(function* () {
        const { x, adapter, reached } = yield* setUp;
        const first = yield* adapter.publish(
          yield* callOf(reached.secret, "key-first", {
            media: [],
            options: { platform: "x", replySettings: "following", paidPartnership: true },
          }),
        );
        if (first._tag !== "Live") return assert.fail("the first part is live");
        const next = yield* adapter.publish(
          yield* callOf(reached.secret, "key-next", {
            text: "the second part",
            media: [],
            replyTo: { parent: first.platformPostId, root: first.platformPostId },
            options: { platform: "x", replySettings: "following", paidPartnership: true },
          }),
        );
        assert.strictEqual(next._tag, "Live");
        const [one, two] = x.posts();
        assert.deepStrictEqual(one?.fields, {
          reply_settings: "following",
          paid_partnership: true,
        });
        assert.deepStrictEqual(two?.fields, { paid_partnership: true });
        assert.strictEqual(two?.replyTo, first.platformPostId);
      }),
  );

  it.effect(
    "an answer lost after the post was made is unknown; resuming finds it among the account's posts, never sends it again",
    () =>
      Effect.gen(function* () {
        const { x, http, adapter, reached } = yield* setUp;
        const call = yield* callOf(reached.secret, "key-lost", { media: [] });
        yield* http.next(
          origin,
          (request) => request.method === "POST" && request.path === "/2/tweets",
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* adapter.publish(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(resumed._tag, "Live");
        assert.strictEqual(
          resumed._tag === "Live" ? resumed.platformPostId : null,
          x.posts()[0]?.id,
        );
        assert.strictEqual(x.posts().length, 1);
      }),
  );

  it.effect(
    "a call that never reached X is unavailable, and resuming one X has no trace of stays unknown, never sent",
    () =>
      Effect.gen(function* () {
        const { x, http, adapter, reached } = yield* setUp;
        const call = yield* callOf(reached.secret, "key-unsent", { media: [] });
        const bare = fakeHttp({});
        const unreached = yield* xAdapter(settings).pipe(
          Effect.provide(Layer.mergeAll(bare.layer, manyFiles().layer, MemoryCallNotes)),
        );
        const refused = yield* unreached.publish(call).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "Unavailable");
        yield* http.next(
          origin,
          (request) => request.method === "POST" && request.path === "/2/tweets",
          "unreachable",
        );
        assert.deepStrictEqual(yield* adapter.publish(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.deepStrictEqual(yield* adapter.resume(call), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual(x.posts().length, 0);
      }),
  );

  it.effect("a call resumed before its post was sent (no note) sends it now, once", () =>
    Effect.gen(function* () {
      const { x, adapter, reached } = yield* setUp;
      const resumed = yield* adapter.resume(
        yield* callOf(reached.secret, "key-never-sent", { media: [] }),
      );
      assert.strictEqual(resumed._tag, "Live");
      assert.strictEqual(x.posts().length, 1);
    }),
  );

  it.effect("the same text again is refused as a duplicate; X's words are not kept", () =>
    Effect.gen(function* () {
      const { x, adapter, reached } = yield* setUp;
      x.refuseDuplicates();
      yield* adapter.publish(yield* callOf(reached.secret, "key-a", { media: [] }));
      const refused = yield* adapter
        .publish(yield* callOf(reached.secret, "key-b", { media: [] }))
        .pipe(Effect.flip);
      assert.deepStrictEqual(
        [refused._tag, "code" in refused ? refused.code : null],
        ["ContentRefused", "duplicate"],
      );
    }),
  );

  it.effect(
    "an app whose credits are spent is the operator's: unavailable with its code, never the token",
    () =>
      Effect.gen(function* () {
        const { x, adapter, reached } = yield* setUp;
        x.spendCredits();
        const refused = yield* adapter
          .publish(yield* callOf(reached.secret, "key-credits", { media: [] }))
          .pipe(Effect.flip);
        assert.deepStrictEqual(
          [refused._tag, "code" in refused ? refused.code : null],
          ["Unavailable", "creditsDepleted"],
        );
      }),
  );

  it.effect("deletes a post, and one already gone is alreadyGone", () =>
    Effect.gen(function* () {
      const { adapter, reached } = yield* setUp;
      const live = yield* adapter.publish(
        yield* callOf(reached.secret, "key-delete", { media: [] }),
      );
      if (live._tag !== "Live" || adapter.remove === undefined)
        return assert.fail("live, and X deletes");
      const change = {
        grant: grantOf(reached),
        platformPostId: live.platformPostId,
        resumed: false,
      };
      assert.deepStrictEqual(yield* adapter.remove(change), { alreadyGone: false });
      assert.deepStrictEqual(yield* adapter.remove(change), { alreadyGone: true });
      const refused = yield* adapter
        .remove({ ...change, platformPostId: "not-an-id" })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "ContentRefused");
    }),
  );

  it.effect(
    "a first comment replies under the post, its lost answer looked up; a repost is made once",
    () =>
      Effect.gen(function* () {
        const { x, http, adapter, reached } = yield* setUp;
        const live = yield* adapter.publish(
          yield* callOf(reached.secret, "key-root", { media: [] }),
        );
        if (live._tag !== "Live" || adapter.reply === undefined || adapter.findReply === undefined)
          return assert.fail("X replies");
        const startedAt = (yield* callOf(reached.secret, "unused")).startedAt;
        const comment = {
          grant: grantOf(reached),
          platformPostId: live.platformPostId,
          kind: "comment" as const,
          text: "a synthetic first comment",
          idempotencyKey: "key-comment",
          startedAt,
        };
        yield* http.next(
          origin,
          (request) => request.method === "POST" && request.path === "/2/tweets",
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* adapter.reply(comment), {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const found = yield* adapter.findReply(comment);
        assert.strictEqual(found._tag, "Live");
        assert.strictEqual(x.posts().length, 2);
        const repost = { ...comment, kind: "repost" as const, text: null };
        yield* adapter.reply(repost);
        yield* adapter.findReply(repost);
        assert.deepStrictEqual(x.reposts(), [live.platformPostId]);
      }),
  );

  it.effect("a bare 401 from something on the way is not the token's; X's own 401 is", () =>
    Effect.gen(function* () {
      const { api, adapter, reached } = yield* setUp;
      const post = (request: { readonly method: string; readonly path: string }) =>
        request.method === "POST" && request.path === "/2/tweets";
      api.answerNext(post, { status: 401, text: "<html>synthetic proxy</html>" });
      const bare = yield* adapter
        .publish(yield* callOf(reached.secret, "key-bare-401", { media: [] }))
        .pipe(Effect.flip);
      assert.strictEqual(bare._tag, "Unavailable");
      api.answerNext(post, {
        status: 401,
        body: { title: "Unauthorized", type: "about:blank", status: 401, detail: "Unauthorized" },
      });
      const own = yield* adapter
        .publish(yield* callOf(reached.secret, "key-own-401", { media: [] }))
        .pipe(Effect.flip);
      assert.strictEqual(own._tag, "TokenRefused");
    }),
  );

  it.effect(
    "a renewal answered by something else than the platform's OAuth refusal keeps the token; a 400 or 401 is the token's",
    () =>
      Effect.gen(function* () {
        const { api, adapter, reached } = yield* setUp;
        api.answerNext(
          (request) => request.path === "/2/oauth2/token",
          { status: 403, text: "<html>synthetic</html>" },
          { status: 404 },
          { status: 400 },
          { status: 401 },
        );
        const answers: Array<string> = [];
        for (let attempt = 0; attempt < 4; attempt += 1) {
          answers.push((yield* adapter.renew!(grantOf(reached)).pipe(Effect.flip))._tag);
        }
        // A 403 page and a 404 from something on the way (a proxy), then a bare 400 and 401.
        assert.deepStrictEqual(answers, [
          "Unavailable",
          "Unavailable",
          "TokenRefused",
          "TokenRefused",
        ]);
      }),
  );

  it.effect(
    "a refused token is the token's; renewal rotates the refresh token, and the spent one is refused",
    () =>
      Effect.gen(function* () {
        const { x, adapter, reached } = yield* setUp;
        x.expire();
        const refused = yield* adapter
          .publish(yield* callOf(reached.secret, "key-expired", { media: [] }))
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
        if (adapter.renew === undefined) return assert.fail("X renews");
        const renewed = yield* adapter.renew(grantOf(reached));
        assert.notStrictEqual(renewed.secret.refreshToken, reached.secret.refreshToken);
        assert.strictEqual(renewed.secret.account?.id, "4242");
        assert.strictEqual(
          (yield* adapter.publish(yield* callOf(renewed.secret, "key-renewed", { media: [] })))
            ._tag,
          "Live",
        );
        const spent = yield* adapter.renew(grantOf(reached)).pipe(Effect.flip);
        assert.strictEqual(spent._tag, "TokenRefused");
        yield* adapter.revoke?.({ socialAccountId, secret: renewed.secret }) ?? Effect.void;
        assert.deepStrictEqual(x.revoked(), [renewed.secret.refreshToken]);
      }),
  );

  it.effect(
    "reads a post's metrics and the account's counters; a post X no longer shows is missing",
    () =>
      Effect.gen(function* () {
        const { adapter, metrics, reached } = yield* setUp;
        const live = yield* adapter.publish(
          yield* callOf(reached.secret, "key-metrics", { media: [] }),
        );
        if (live._tag !== "Live") return assert.fail("live");
        const read = { socialAccountId, secret: reached.secret, scopes: reached.scopes };
        const found = yield* metrics.post({ ...read, platformPostId: live.platformPostId });
        assert.deepStrictEqual(found, {
          _tag: "Counted",
          metrics: {
            likes: 7,
            comments: 1,
            shares: 2,
            quotes: 0,
            impressions: 120,
            clicks: null,
            reach: null,
            saves: 3,
            views: null,
          },
        });
        assert.deepStrictEqual(yield* metrics.post({ ...read, platformPostId: "999999" }), {
          _tag: "Missing",
        });
        const account = yield* metrics.socialAccount(read);
        assert.deepStrictEqual(account.counters, { followers: 42, following: 7, posts: 99 });
        const paused = yield* metrics
          .post({ ...read, scopes: ["tweet.write"], platformPostId: live.platformPostId })
          .pipe(Effect.flip);
        assert.strictEqual(paused._tag, "Unreadable");
      }),
  );

  it.live("reads video views from includes.media[].public_metrics.view_count", () =>
    Effect.gen(function* () {
      const { adapter, metrics, reached } = yield* setUp;
      const read = { socialAccountId, secret: reached.secret, scopes: reached.scopes };
      const videoLive = yield* adapter.publish(
        yield* callOf(reached.secret, "key-video-metrics", {
          media: [{ assetId: video, altText: "" }],
        }),
      );
      if (videoLive._tag !== "Live") return assert.fail("video live");
      const videoFound = yield* metrics.post({
        ...read,
        platformPostId: videoLive.platformPostId,
      });
      assert.strictEqual(videoFound._tag === "Counted" ? videoFound.metrics.views : -1, 85);
    }),
  );

  it.effect("a metrics read with a refused token answers TokenRefused, for the gate to renew", () =>
    Effect.gen(function* () {
      const { x, metrics, reached } = yield* setUp;
      x.expire();
      const refused = yield* metrics
        .socialAccount({ socialAccountId, secret: reached.secret, scopes: reached.scopes })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect(
    "the inbox reads the replies under a post, answers one, and finds a reply whose answer was lost",
    () =>
      Effect.gen(function* () {
        const { x, http, adapter, inbox, reached } = yield* setUp;
        const live = yield* adapter.publish(
          yield* callOf(reached.secret, "key-inbox", { media: [] }),
        );
        if (live._tag !== "Live") return assert.fail("live");
        const theirs = x.replyFromSomeone(live.platformPostId, "a synthetic question &amp; more");
        const read = yield* inbox.comments.read({
          secret: reached.secret,
          platformPostId: live.platformPostId,
        });
        if (read._tag !== "Read") return assert.fail("read");
        assert.isFalse(read.complete);
        assert.strictEqual(read.comments.length, 1);
        assert.strictEqual(read.comments[0]?.text, "a synthetic question & more");
        assert.strictEqual(read.comments[0]?.author?.handle, "@someone");
        assert.isNull(read.comments[0]?.parentId);
        const startedAt = (yield* callOf(reached.secret, "unused")).startedAt;
        const call = {
          secret: reached.secret,
          text: "a synthetic answer",
          idempotencyKey: "key-answer",
          startedAt,
          platformCommentId: theirs.id,
        };
        yield* http.next(
          origin,
          (request) => request.method === "POST" && request.path === "/2/tweets",
          "loseAnswer",
        );
        assert.deepStrictEqual(yield* inbox.comments.reply(call), {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        const found = yield* inbox.comments.findReply(call);
        assert.strictEqual(found._tag, "Sent");
        const again = yield* inbox.comments.read({
          secret: reached.secret,
          platformPostId: live.platformPostId,
        });
        assert.strictEqual(
          again._tag === "Read"
            ? again.comments.filter((each) => each.fromSocialAccount).length
            : 0,
          1,
        );
      }),
  );
});
