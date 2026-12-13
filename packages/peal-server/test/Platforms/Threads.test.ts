import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { threadsAdapter } from "../../src/Platforms/Threads/ThreadsAdapter.ts";
import { fakeHttp } from "./fakeServers.ts";
import { hosts } from "./metaFake.ts";
import { app, jpeg, jpegToo, MetaFiles, quick } from "./metaSupport.ts";
import { callOf, scripted, socialAccountId } from "./support.ts";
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
    const graph = scripted(api.handler);
    const http = fakeHttp({ [hosts.threadsGraph]: graph.handler });
    const adapter = yield* threadsAdapter({ app, hosts, optionalScopes: [], polling: quick }).pipe(
      Effect.provide([http.layer, MetaFiles, MemoryCallNotes]),
    );
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Threads signs in on a page");
    const started = yield* signIn.start({ state: "synthetic-state", redirectUri, server: null });
    const [account] = yield* signIn.complete({
      code: api.approve(),
      redirectUri,
      kept: started.kept,
      server: null,
    });
    if (account === undefined) return yield* Effect.die("one account reached");

    return {
      api,
      graph,
      http,
      adapter,
      signIn,
      started,
      account,
      grant: { socialAccountId, secret: account.secret },
    };
  });

describe("Threads", () => {
  it.effect(
    "signs in with a long-lived token, the scopes debug_token gives, and renews it with itself once",
    () =>
      Effect.gen(function* () {
        const { api, started, account, adapter } = yield* setUp();
        assert.strictEqual(new URL(started.url).origin, hosts.threadsAuthorize);
        assert.strictEqual(account.platformAccountId, api.accountId);
        assert.strictEqual(account.handle, "@syntheticthreads");
        assert.include(account.scopes, "threads_manage_replies");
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
        const { account, adapter, graph } = yield* setUp();
        const renewal = (request: { readonly path: string }) =>
          request.path.endsWith("/refresh_access_token");
        graph.answerNext(
          renewal,
          { status: 400, body: { error: { code: 613 } } },
          { status: 400, body: { error: { code: 1 } } },
          { status: 403, body: { error: { code: 10 } } },
          { status: 400, body: { error: { code: 190 } } },
        );
        const tags: Array<string> = [];
        for (let attempt = 0; attempt < 4; attempt += 1) {
          tags.push(
            (yield* adapter.renew!({ socialAccountId, secret: account.secret }).pipe(Effect.flip))
              ._tag,
          );
        }
        assert.deepStrictEqual(tags, ["Unavailable", "Unavailable", "Unavailable", "TokenRefused"]);
      }),
  );

  it.effect("a code used twice is refused", () =>
    Effect.gen(function* () {
      const { signIn } = yield* setUp();
      const refused = yield* signIn
        .complete({ code: "synthetic-threads-code-1", redirectUri, kept: "", server: null })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "SignInRefused");
    }),
  );

  it.effect("text with a poll and its options goes out, and a thread's next part answers it", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp({ processingReads: 1 });
      const firstCall = yield* callOf(account.secret, "key-0", {
        media: [],
        poll: { choices: ["Yes", "No"], durationMinutes: 1440 } as never,
        options: {
          platform: "threads",
          replyControl: "accounts_you_follow",
          topicTag: "synthetic",
        },
      });
      const first = yield* adapter.publish(firstCall);
      assert.strictEqual(first._tag, "Live");
      const container = [...api.store.containers.values()][0]?.params;
      assert.strictEqual(container?.["media_type"], "TEXT");
      assert.strictEqual(container?.["reply_control"], "accounts_you_follow");
      assert.strictEqual(container?.["topic_tag"], "synthetic");
      assert.deepStrictEqual(JSON.parse(String(container?.["poll_attachment"])), {
        option_a: "Yes",
        option_b: "No",
      });
      const id = first._tag === "Live" ? first.platformPostId : "";
      const followUpCall = yield* callOf(account.secret, "key-1", {
        media: [],
        replyTo: { parent: id, root: id },
      });
      yield* adapter.publish(followUpCall);
      assert.strictEqual([...api.store.containers.values()][1]?.params["reply_to_id"], id);
    }),
  );

  it.effect("a carousel's items are made first", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp();
      const carouselCall = yield* callOf(account.secret, "key-carousel", {
        media: [
          { assetId: jpeg, altText: "" },
          { assetId: jpegToo, altText: "A pixel" },
        ],
      });
      yield* adapter.publish(carouselCall);
      const containers = [...api.store.containers.values()];
      assert.strictEqual(containers.at(-1)?.params["media_type"], "CAROUSEL");
      assert.strictEqual(String(containers.at(-1)?.params["children"]).split(",").length, 2);
    }),
  );

  it.effect(
    "a publish whose answer was lost is live by its container's status, never published twice",
    () =>
      Effect.gen(function* () {
        const { api, http, adapter, account } = yield* setUp();
        const call = yield* callOf(account.secret, "key-lost", { media: [] });
        yield* http.next(
          hosts.threadsGraph,
          (request) => request.path.endsWith("/threads_publish"),
          "loseAnswer",
        );
        assert.strictEqual((yield* adapter.publish(call))._tag, "Live");
        assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
        assert.strictEqual(api.store.media.length, 1);
      }),
  );

  it.effect(
    "a later part whose answer was lost is found among the replies to its own parent, never another with its text",
    () =>
      Effect.gen(function* () {
        const { api, http, adapter, account } = yield* setUp();
        const rootACall = yield* callOf(account.secret, "key-root-a", { media: [] });
        const first = yield* adapter.publish(rootACall);
        const rootBCall = yield* callOf(account.secret, "key-root-b", { media: [] });
        const second = yield* adapter.publish(rootBCall);
        const [a, b] = [first, second].map((each) =>
          each._tag === "Live" ? each.platformPostId : "",
        );
        const reply = { media: [], text: "The same synthetic follow-up" };
        const replyACall = yield* callOf(account.secret, "key-reply-a", {
          ...reply,
          replyTo: { parent: a ?? "", root: a ?? "" },
        });
        yield* adapter.publish(replyACall);
        yield* http.next(
          hosts.threadsGraph,
          (request) => request.path.endsWith("/threads_publish"),
          "loseAnswer",
        );
        const replyBCall = yield* callOf(account.secret, "key-reply-b", {
          ...reply,
          replyTo: { parent: b ?? "", root: b ?? "" },
        });
        const lost = yield* adapter.publish(replyBCall);
        const underB = api.store.media.find((each) => each.replyTo === b);
        assert.deepInclude(lost, { _tag: "Live", platformPostId: underB?.id ?? "" });
      }),
  );

  it.effect(
    "a post whose answer was lost and that no lookup finds is unknown, never live under its container's id",
    () =>
      Effect.gen(function* () {
        const { http, adapter, account } = yield* setUp();
        yield* http.next(
          hosts.threadsGraph,
          (request) => request.path.endsWith("/threads_publish"),
          "loseAnswer",
        );
        yield* http.next(
          hosts.threadsGraph,
          (request) => request.method === "GET" && request.path.endsWith("/threads"),
          "unreachable",
        );
        const lostCall = yield* callOf(account.secret, "key-lost-unfound", { media: [] });
        const outcome = yield* adapter.publish(lostCall);
        assert.deepStrictEqual(outcome, { _tag: "Unknown", reason: "noResponse" });
      }),
  );

  it.effect("a call that never reached its publish is made anew on resume", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp();
      const freshCall = yield* callOf(account.secret, "key-fresh", { media: [] });
      const resumed = yield* adapter.resume(freshCall);
      assert.strictEqual(resumed._tag, "Live");
      assert.strictEqual(api.store.media.length, 1);
    }),
  );

  it.effect("a refused token is the token's", () =>
    Effect.gen(function* () {
      const { api, adapter, account } = yield* setUp();
      api.refuseTokens();
      const refusedCall = yield* callOf(account.secret, "key-refused", { media: [] });
      const refused = yield* adapter.publish(refusedCall).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect("a delete whose answer was lost is unavailable, to be made again: never a defect", () =>
    Effect.gen(function* () {
      const { http, adapter, account, grant } = yield* setUp();
      const deleteCall = yield* callOf(account.secret, "key-delete-lost", { media: [] });
      const live = yield* adapter.publish(deleteCall);
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      yield* http.next(hosts.threadsGraph, (request) => request.method === "DELETE", "loseAnswer");
      const lost = yield* adapter.remove!({ grant, platformPostId, resumed: false }).pipe(
        Effect.flip,
      );
      assert.strictEqual(lost._tag, "Unavailable");
      // Made again, it finds the post gone.
      const removed = yield* adapter.remove!({ grant, platformPostId, resumed: true });
      assert.deepStrictEqual(removed, {
        alreadyGone: true,
      });
    }),
  );

  it.effect(
    "the account's reply under its post and its repost; a post deleted, one gone says so",
    () =>
      Effect.gen(function* () {
        const { api, adapter, account, grant } = yield* setUp();
        const publishCall = yield* callOf(account.secret, "key-replied", { media: [] });
        const live = yield* adapter.publish(publishCall);
        const platformPostId = live._tag === "Live" ? live.platformPostId : "";
        const startedAt = (yield* callOf(account.secret, "x")).startedAt;
        const reply = yield* adapter.reply!({
          grant,
          platformPostId,
          kind: "comment",
          text: "A synthetic reply",
          idempotencyKey: "key-reply",
          startedAt,
        });
        assert.strictEqual(reply._tag, "Live");
        assert.strictEqual(
          (yield* adapter.findReply!({
            grant,
            platformPostId,
            kind: "comment",
            text: "A synthetic reply",
            idempotencyKey: "key-reply",
            startedAt,
          }))._tag,
          "Live",
        );
        assert.strictEqual(
          api.store.media.filter((each) => each.replyTo === platformPostId).length,
          1,
        );
        assert.strictEqual(
          (yield* adapter.reply!({
            grant,
            platformPostId,
            kind: "repost",
            text: null,
            idempotencyKey: "key-repost",
            startedAt,
          }))._tag,
          "Live",
        );
        assert.deepStrictEqual(api.reposts(), [platformPostId]);
        const firstRemove = yield* adapter.remove!({ grant, platformPostId, resumed: false });
        assert.deepStrictEqual(firstRemove, {
          alreadyGone: false,
        });
        const secondRemove = yield* adapter.remove!({ grant, platformPostId, resumed: true });
        assert.deepStrictEqual(secondRemove, {
          alreadyGone: true,
        });
      }),
  );
});
