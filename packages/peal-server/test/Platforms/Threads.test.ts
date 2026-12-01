import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { threadsAdapter } from "../../src/Platforms/Threads/ThreadsAdapter.ts";
import { fakeHttp } from "./fakeServers.ts";
import { hosts } from "./metaFake.ts";
import { app, jpeg, jpegToo, MetaFiles, quick } from "./metaSupport.ts";
import { callOf, socialAccountId } from "./support.ts";
import { fakeThreads } from "./threadsFake.ts";

// The Threads adapter against a fake Threads API: its sign-in (the code,
// the long-lived token, what `debug_token` says was granted), a post as a
// container processed then published once, a thread's next part answering
// the one before, a lost publish settled by the container's status, the
// token renewed with itself, the account's reply and repost.

const redirectUri = "https://app.peal.test/connect/threads/callback";

const setUp = (options: Parameters<typeof fakeThreads>[0] = {}) =>
  Effect.gen(function* () {
    const api = fakeThreads(options);
    const http = fakeHttp({ [hosts.threadsGraph]: api.handler });
    const adapter = yield* threadsAdapter({ app, hosts, optionalScopes: [], polling: quick }).pipe(
      Effect.provide(Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes)),
    );
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Threads signs in on a page");
    const started = yield* signIn.start({ state: "synthetic-state", redirectUri, server: null });
    const [account] = yield* signIn.complete({ code: api.approve(), redirectUri, kept: started.kept, server: null });
    if (account === undefined) return yield* Effect.die("one account reached");
    return { api, http, adapter, signIn, started, account, grant: { socialAccountId, secret: account.secret } };
  });

describe("Threads", () => {
  it.effect("signs in with a long-lived token, the scopes debug_token gives, and renews it with itself once", () =>
    Effect.gen(function* () {
      const { api, started, account, adapter } = yield* setUp();
      assert.strictEqual(new URL(started.url).origin, hosts.threadsAuthorize);
      assert.strictEqual(account.platformAccountId, api.accountId);
      assert.strictEqual(account.handle, "@syntheticthreads");
      assert.include(account.scopes, "threads_manage_replies");
      assert.strictEqual(account.lifetime._tag, "Renewable");
      const renewed = yield* adapter.renew!({ socialAccountId, secret: account.secret });
      assert.notStrictEqual(renewed.secret.accessToken, account.secret.accessToken);
      const again = yield* adapter.renew!({ socialAccountId, secret: account.secret }).pipe(Effect.flip);
      assert.strictEqual(again._tag, "TokenRefused");
    }),
  );

  it.effect("a code used twice is refused", () =>
    Effect.gen(function* () {
      const { signIn } = yield* setUp();
      const refused = yield* signIn.complete({ code: "synthetic-threads-code-1", redirectUri, kept: "", server: null }).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "SignInRefused");
    }),
  );

  it.effect("text with a poll and its options goes out, and a thread's next part answers it", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp({ processingReads: 1 });
      const first = yield* adapter.publish(
        yield* callOf(account.secret, "key-0", {
          media: [],
          poll: { choices: ["Yes", "No"], durationMinutes: 1440 } as never,
          options: { platform: "threads", replyControl: "accounts_you_follow", topicTag: "synthetic" },
        }),
      );
      assert.strictEqual(first._tag, "Live");
      const container = [...api.store.containers.values()][0]?.params;
      assert.strictEqual(container?.["media_type"], "TEXT");
      assert.strictEqual(container?.["reply_control"], "accounts_you_follow");
      assert.strictEqual(container?.["topic_tag"], "synthetic");
      assert.deepStrictEqual(JSON.parse(String(container?.["poll_attachment"])), { option_a: "Yes", option_b: "No" });
      const id = first._tag === "Live" ? first.platformPostId : "";
      yield* adapter.publish(yield* callOf(account.secret, "key-1", { media: [], replyTo: { parent: id, root: id } }));
      assert.strictEqual([...api.store.containers.values()][1]?.params["reply_to_id"], id);
    }),
  );

  it.effect("a carousel's items are made first", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp();
      yield* adapter.publish(yield* callOf(account.secret, "key-carousel", { media: [{ assetId: jpeg, altText: "" }, { assetId: jpegToo, altText: "A pixel" }] }));
      const containers = [...api.store.containers.values()];
      assert.strictEqual(containers.at(-1)?.params["media_type"], "CAROUSEL");
      assert.strictEqual(String(containers.at(-1)?.params["children"]).split(",").length, 2);
    }),
  );

  it.effect("a publish whose answer was lost is live by its container's status, never published twice", () =>
    Effect.gen(function* () {
      const { api, http, adapter, account } = yield* setUp();
      const call = yield* callOf(account.secret, "key-lost", { media: [] });
      yield* http.next(hosts.threadsGraph, (request) => request.path.endsWith("/threads_publish"), "loseAnswer");
      assert.strictEqual((yield* adapter.publish(call))._tag, "Live");
      assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
      assert.strictEqual(api.store.media.length, 1);
    }),
  );

  it.effect("a call that never reached its publish is made anew on resume", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp();
      assert.strictEqual((yield* adapter.resume(yield* callOf(account.secret, "key-fresh", { media: [] })))._tag, "Live");
      assert.strictEqual(api.store.media.length, 1);
    }),
  );

  it.effect("a refused token is the token's", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp();
      api.refuseTokens();
      const refused = yield* adapter.publish(yield* callOf(account.secret, "key-refused", { media: [] })).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect("the account's reply under its post and its repost; a post deleted, one gone says so", () =>
    Effect.gen(function* () {
      const { api, adapter, account, grant } = yield* setUp();
      const live = yield* adapter.publish(yield* callOf(account.secret, "key-replied", { media: [] }));
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      const startedAt = (yield* callOf(account.secret, "x")).startedAt;
      const reply = yield* adapter.reply!({ grant, platformPostId, kind: "comment", text: "A synthetic reply", idempotencyKey: "key-reply", startedAt });
      assert.strictEqual(reply._tag, "Live");
      assert.strictEqual((yield* adapter.findReply!({ grant, platformPostId, kind: "comment", text: "A synthetic reply", idempotencyKey: "key-reply", startedAt }))._tag, "Live");
      assert.strictEqual(api.store.media.filter((each) => each.replyTo === platformPostId).length, 1);
      assert.strictEqual((yield* adapter.reply!({ grant, platformPostId, kind: "repost", text: null, idempotencyKey: "key-repost", startedAt }))._tag, "Live");
      assert.deepStrictEqual(api.reposts(), [platformPostId]);
      assert.deepStrictEqual(yield* adapter.remove!({ grant, platformPostId, resumed: false }), { alreadyGone: false });
      assert.deepStrictEqual(yield* adapter.remove!({ grant, platformPostId, resumed: true }), { alreadyGone: true });
    }),
  );
});
