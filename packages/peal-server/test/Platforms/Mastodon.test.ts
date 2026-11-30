import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemoryMastodonApps } from "../../src/Platforms/Mastodon/MastodonApps.ts";
import { instanceOf, mastodonAdapter } from "../../src/Platforms/Mastodon/MastodonAdapter.ts";
import { fakeHttp, fakeMastodon } from "./fakeServers.ts";
import { callOf, OnePng, socialAccountId } from "./support.ts";

// The Mastodon adapter against a fake instance: an app registered once per
// instance, a sign-in with PKCE, a post with its image (processed first)
// under the call's Idempotency-Key, a lost answer resent under that key
// and answered with the same status, deletion, editing, and the reads.

const origin = "https://mastodon.test";
const redirectUri = "https://app.peal.test/connect/mastodon/callback";

const setUp = (options: { readonly processing?: boolean } = {}) =>
  Effect.gen(function* () {
    const instance = fakeMastodon(origin, options);
    const http = fakeHttp({ [origin]: instance.handler });
    const adapter = yield* mastodonAdapter({ website: "https://app.peal.test" }).pipe(
      Effect.provide(Layer.mergeAll(http.layer, OnePng, MemoryMastodonApps)),
    );
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Mastodon signs in on a page");
    const started = yield* signIn.start({ state: "synthetic-state", redirectUri, server: "@someone@mastodon.test" });
    const { code, state } = instance.approve(started.url);
    const [reached] = yield* signIn.complete({ code, redirectUri, kept: started.kept, server: started.server });
    if (reached === undefined) return yield* Effect.die("one account reached");
    return { instance, http, adapter, signIn, started, state, reached };
  });

describe("Mastodon", () => {
  it("names an instance from what a member types", () => {
    assert.strictEqual(instanceOf("mastodon.social").pipe((value) => value._tag === "Some" ? value.value : null), "https://mastodon.social");
    assert.strictEqual(instanceOf("@me@Fosstodon.org").pipe((value) => value._tag === "Some" ? value.value : null), "https://fosstodon.org");
    assert.strictEqual(instanceOf("not an instance")._tag, "None");
  });

  it.effect("registers its app once per instance and signs in with PKCE, the state passed through", () =>
    Effect.gen(function* () {
      const { instance, signIn, started, state, reached } = yield* setUp();
      assert.strictEqual(state, "synthetic-state");
      assert.include(started.url, "code_challenge_method=S256");
      assert.strictEqual(instance.apps().length, 1);
      assert.strictEqual(instance.apps()[0]?.redirectUri, redirectUri);
      assert.strictEqual(reached.platformAccountId, "109@mastodon.test");
      assert.strictEqual(reached.handle, "@synthetic@mastodon.test");
      assert.deepStrictEqual(reached.lifetime, { _tag: "Lasting" });
      yield* signIn.start({ state: "another", redirectUri, server: "mastodon.test" });
      assert.strictEqual(instance.apps().length, 1);
    }),
  );

  it.effect("a code exchanged without its verifier is refused", () =>
    Effect.gen(function* () {
      const { instance, signIn, started } = yield* setUp();
      const { code } = instance.approve(started.url);
      const refused = yield* signIn.complete({ code, redirectUri, kept: "not-the-verifier", server: started.server }).pipe(Effect.flip);
      assert.strictEqual(refused._tag === "SignInRefused" ? refused.reason : refused._tag, "denied");
    }),
  );

  it.live("a post goes out with its image, once processed, and its description", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp({ processing: true });
      const outcome = yield* adapter.publish(yield* callOf(reached.secret, "key-1"));
      assert.strictEqual(outcome._tag, "Live");
      const [status] = instance.statuses();
      assert.deepStrictEqual(status?.mediaIds, ["1"]);
      assert.strictEqual(instance.media()[0]?.[1].description, "A synthetic pixel");
    }),
  );

  it.effect("an answer lost after the status was made is resent under its key, and the instance answers the same status", () =>
    Effect.gen(function* () {
      const { instance, http, adapter, reached } = yield* setUp();
      const call = yield* callOf(reached.secret, "key-lost", { media: [] });
      yield* http.next(origin, (request) => request.path === "/api/v1/statuses", "loseAnswer");
      assert.deepStrictEqual(yield* adapter.publish(call), { _tag: "Unknown", reason: "noResponse" });
      const resumed = yield* adapter.resume(call);
      assert.strictEqual(resumed._tag === "Live" ? resumed.platformPostId : null, instance.statuses()[0]?.id);
      assert.strictEqual(instance.statuses().length, 1);
    }),
  );

  it.effect("a refused token is refused as the token's", () =>
    Effect.gen(function* () {
      const { adapter, reached } = yield* setUp();
      const refused = yield* adapter
        .publish(yield* callOf({ ...reached.secret, accessToken: "revoked" }, "key-revoked", { media: [] }))
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect("a status is edited and deleted; one already gone says so", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const grant = { socialAccountId, secret: reached.secret };
      const live = yield* adapter.publish(yield* callOf(reached.secret, "key-change"));
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      yield* adapter.edit!({ grant, platformPostId, resumed: false, text: "Edited, synthetically" });
      assert.strictEqual(instance.statuses()[0]?.text, "Edited, synthetically");
      assert.deepStrictEqual(instance.statuses()[0]?.mediaIds, ["1"]);
      // The fake's DELETE needs the port to send one: refused before sending until it does.
      const removed = yield* adapter.remove!({ grant, platformPostId, resumed: false }).pipe(Effect.result);
      assert.strictEqual(removed._tag, "Success");
      assert.strictEqual(instance.statuses().length, 0);
      assert.deepStrictEqual(yield* adapter.remove!({ grant, platformPostId, resumed: true }), { alreadyGone: true });
    }),
  );

  it.effect("a follow-up comment answers the status, once under its key", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const grant = { socialAccountId, secret: reached.secret };
      const live = yield* adapter.publish(yield* callOf(reached.secret, "key-parent", { media: [] }));
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      const startedAt = (yield* callOf(reached.secret, "x")).startedAt;
      const call = { grant, platformPostId, kind: "comment" as const, text: "A synthetic follow-up", idempotencyKey: "key-follow", startedAt };
      assert.strictEqual((yield* adapter.reply!(call))._tag, "Live");
      assert.strictEqual((yield* adapter.findReply!(call))._tag, "Live");
      assert.strictEqual(instance.statuses().filter((status) => status.inReplyTo === platformPostId).length, 1);
    }),
  );

  it.effect("a status's counts, the account's, and the comments under a status are read", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const grant = { socialAccountId, secret: reached.secret };
      const live = yield* adapter.publish(yield* callOf(reached.secret, "key-read", { media: [] }));
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      instance.replyTo(platformPostId, "A synthetic reply &amp; more");
      assert.deepStrictEqual(yield* adapter.postCounts!(grant, platformPostId), {
        _tag: "Counted",
        counts: { likes: 4, comments: 1, shares: 1, quotes: null, impressions: null },
      });
      assert.deepStrictEqual(yield* adapter.postCounts!(grant, "999999"), { _tag: "Missing" });
      assert.deepStrictEqual(yield* adapter.accountCounts!(grant), { followers: 40, following: 5, posts: 2 });
      const read = yield* adapter.comments!(grant, platformPostId);
      assert.strictEqual(read.comments[0]?.text, "A synthetic reply & more");
      assert.strictEqual(read.comments[0]?.authorHandle, "@reader@elsewhere.example");
      assert.isFalse(read.comments[0]?.fromAccount);
    }),
  );
});
