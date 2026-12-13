import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { blueskyAdapter } from "../../src/Platforms/Bluesky/BlueskyAdapter.ts";
import { fakeBluesky, fakeHttp } from "./fakeServers.ts";
import { callOf, OnePng, socialAccountId } from "./support.ts";

// The Bluesky adapter against a fake PDS: an app password signs in, a post
// goes out with its image under a record key chosen before the call, a
// lost answer is looked up by that key and never doubled, a refresh token
// works once, and the reads answer what the PDS holds.

const origin = "https://pds.bluesky.test";
const account = {
  did: "did:plc:synthetic",
  handle: "synthetic.bsky.test",
  appPassword: "synthetic-app-password",
};

const setUp = Effect.gen(function* () {
  const pds = fakeBluesky(origin, account);
  const http = fakeHttp({ [origin]: pds.handler });
  const adapter = yield* blueskyAdapter({ entryway: new URL(origin) }).pipe(
    Effect.provide(Layer.merge(http.layer, OnePng)),
  );
  if (adapter.signIn._tag !== "Secret") return yield* Effect.die("Bluesky signs in with a secret");
  const reached = yield* adapter.signIn.connect({
    identifier: `@${account.handle}`,
    secret: account.appPassword,
  });

  return { pds, http, adapter, reached };
});

describe("Bluesky", () => {
  it.effect("an app password reaches the account, its PDS and a renewable session", () =>
    Effect.gen(function* () {
      const { reached } = yield* setUp;
      assert.strictEqual(reached.platformAccountId, account.did);
      assert.strictEqual(reached.handle, `@${account.handle}`);
      assert.strictEqual(reached.displayName, "Synthetic Sky");
      assert.deepStrictEqual(reached.secret.account, { id: account.did, server: origin });
      assert.strictEqual(reached.lifetime._tag, "Renewable");
    }),
  );

  it.effect("a refused app password is refused as such, nothing kept", () =>
    Effect.gen(function* () {
      const { adapter } = yield* setUp;
      if (adapter.signIn._tag !== "Secret") return;
      const refused = yield* adapter.signIn
        .connect({ identifier: account.handle, secret: "wrong" })
        .pipe(Effect.flip);
      assert.deepStrictEqual(
        refused._tag === "SignInRefused" ? refused.reason : refused._tag,
        "credentialsRefused",
      );
    }),
  );

  it.effect(
    "a post goes out with its image, its links and tags marked, under the call's record key",
    () =>
      Effect.gen(function* () {
        const { pds, adapter, reached } = yield* setUp;
        const call = yield* callOf(reached.secret, "key-1");
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        const [record] = pds.records();
        assert.strictEqual(pds.blobs().length, 1);
        assert.strictEqual(outcome._tag === "Live" ? outcome.platformPostId : "", record?.uri);
        const value = record?.value as {
          embed?: { images: ReadonlyArray<{ alt: string }> };
          facets?: ReadonlyArray<unknown>;
        };
        assert.strictEqual(value.embed?.images[0]?.alt, "A synthetic pixel");
        assert.strictEqual(value.facets?.length, 2);
      }),
  );

  it.effect(
    "an answer lost after the post was made is found by its key, and the post is never doubled",
    () =>
      Effect.gen(function* () {
        const { pds, http, adapter, reached } = yield* setUp;
        const call = yield* callOf(reached.secret, "key-lost");
        yield* http.next(origin, (request) => request.path.endsWith("createRecord"), "loseAnswer");
        const published = yield* adapter.publish(call);
        assert.deepStrictEqual(published, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(resumed._tag, "Live");
        assert.strictEqual(pds.records().length, 1);
      }),
  );

  it.effect("a call that never reached the PDS is sent on resume, once", () =>
    Effect.gen(function* () {
      const { pds, http, adapter, reached } = yield* setUp;
      const call = yield* callOf(reached.secret, "key-unreached");
      yield* http.next(origin, (request) => request.path.endsWith("createRecord"), "unreachable");
      assert.strictEqual((yield* adapter.publish(call))._tag, "Unknown");
      assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
      assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
      assert.strictEqual(pds.records().length, 1);
    }),
  );

  it.effect("a thread's next part answers the part before it", () =>
    Effect.gen(function* () {
      const { pds, adapter, reached } = yield* setUp;
      const firstCall = yield* callOf(reached.secret, "key-thread-0");
      const first = yield* adapter.publish(firstCall);
      const uri = first._tag === "Live" ? first.platformPostId : "";
      const replyCall = yield* callOf(reached.secret, "key-thread-1", {
        media: [],
        replyTo: { parent: uri, root: uri },
      });
      yield* adapter.publish(replyCall);
      const reply = pds.records()[1]?.value as { reply?: { parent: { uri: string } } };
      assert.strictEqual(reply.reply?.parent.uri, uri);
    }),
  );

  it.effect(
    "a refresh token works once: renewed, the old one is refused, and the access token is new",
    () =>
      Effect.gen(function* () {
        const { adapter, reached } = yield* setUp;
        const renew = adapter.renew;
        if (renew === undefined) return assert.fail("Bluesky renews");
        const renewed = yield* renew({ socialAccountId, secret: reached.secret });
        assert.notStrictEqual(renewed.secret.accessToken, reached.secret.accessToken);
        assert.notStrictEqual(renewed.secret.refreshToken, reached.secret.refreshToken);
        assert.deepStrictEqual(renewed.secret.account, reached.secret.account);
        const again = yield* renew({ socialAccountId, secret: reached.secret }).pipe(Effect.flip);
        assert.strictEqual(again._tag, "TokenRefused");
      }),
  );

  it.effect("an expired access token is refused as the token's, so the gate renews it", () =>
    Effect.gen(function* () {
      const { pds, adapter, reached } = yield* setUp;
      pds.expire();
      const expiredCall = yield* callOf(reached.secret, "key-expired", { media: [] });
      const refused = yield* adapter.publish(expiredCall).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect("a post is deleted, and one already gone says so", () =>
    Effect.gen(function* () {
      const { pds, adapter, reached } = yield* setUp;
      const deleteCall = yield* callOf(reached.secret, "key-delete");
      const live = yield* adapter.publish(deleteCall);
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      const remove = adapter.remove;
      if (remove === undefined) return assert.fail("Bluesky deletes");
      const firstRemoval = yield* remove({
        grant: { socialAccountId, secret: reached.secret },
        platformPostId,
        resumed: false,
      });
      assert.deepStrictEqual(firstRemoval, { alreadyGone: false });
      assert.strictEqual(pds.records().length, 0);
      const repeatRemoval = yield* remove({
        grant: { socialAccountId, secret: reached.secret },
        platformPostId,
        resumed: true,
      });
      assert.deepStrictEqual(repeatRemoval, { alreadyGone: true });
    }),
  );

  it.effect("a delete whose answer was lost is unavailable, to be made again: never a defect", () =>
    Effect.gen(function* () {
      const { http, adapter, reached } = yield* setUp;
      const deleteLostCall = yield* callOf(reached.secret, "key-delete-lost");
      const live = yield* adapter.publish(deleteLostCall);
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      yield* http.next(origin, (request) => request.path.endsWith("deleteRecord"), "loseAnswer");
      const lost = yield* adapter.remove!({
        grant: { socialAccountId, secret: reached.secret },
        platformPostId,
        resumed: false,
      }).pipe(Effect.flip);
      assert.strictEqual(lost._tag, "Unavailable");
      // Made again, it finds the post gone.
      const repeatRemoval = yield* adapter.remove!({
        grant: { socialAccountId, secret: reached.secret },
        platformPostId,
        resumed: true,
      });
      assert.deepStrictEqual(repeatRemoval, { alreadyGone: true });
    }),
  );

  it.effect("a post's counts, the account's, and the comments under a post are read", () =>
    Effect.gen(function* () {
      const { pds, adapter, reached } = yield* setUp;
      const grant = { socialAccountId, secret: reached.secret };
      const readCall = yield* callOf(reached.secret, "key-read");
      const live = yield* adapter.publish(readCall);
      const uri = live._tag === "Live" ? live.platformPostId : "";
      pds.replyTo(uri, "A synthetic reply");
      const counted = yield* adapter.postCounts!(grant, uri);
      assert.deepStrictEqual(counted, {
        _tag: "Counted",
        counts: { likes: 7, comments: 1, shares: 2, quotes: 1, impressions: null },
      });
      const missingCounts = yield* adapter.postCounts!(grant, `${uri}-gone`);
      assert.deepStrictEqual(missingCounts, { _tag: "Missing" });
      const accountCounts = yield* adapter.accountCounts!(grant);
      assert.deepStrictEqual(accountCounts, {
        followers: 12,
        following: 3,
        posts: 1,
      });
      const read = yield* adapter.comments!(grant, uri);
      assert.strictEqual(read.comments.length, 1);
      assert.strictEqual(read.comments[0]?.text, "A synthetic reply");
      assert.isFalse(read.comments[0]?.fromAccount);
    }),
  );

  it.effect("the comments under a post the PDS no longer has read as none, complete", () =>
    Effect.gen(function* () {
      const { adapter, reached } = yield* setUp;
      const read = yield* adapter.comments!(
        { socialAccountId, secret: reached.secret },
        `at://${account.did}/app.bsky.feed.post/gone`,
      );
      assert.deepStrictEqual(read, { comments: [], complete: true });
    }),
  );
});
