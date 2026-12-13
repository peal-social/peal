import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import type { PublishCall } from "../../src/Platforms/Adapter.ts";
import { metricsOf } from "../../src/Platforms/CountMetrics.ts";
import { instanceOf, mastodonAdapter } from "../../src/Platforms/Mastodon/MastodonAdapter.ts";
import { MemoryMastodonApps } from "../../src/Platforms/Mastodon/MastodonApps.ts";
import { mastodonInbox } from "../../src/Platforms/Mastodon/MastodonInbox.ts";
import { fakeHttp, fakeMastodon } from "./fakeServers.ts";
import { callOf, OnePng, socialAccountId } from "./support.ts";

// The Mastodon adapter against a fake instance: an app registered once per
// instance, a sign-in with PKCE, a post with its image (processed first)
// under the call's Idempotency-Key, a lost answer resent under that key
// and answered with the same status, deletion, editing, and the reads;
// polls and content warnings; and the inbox: the public replies under a
// post, a reply to one (its author's mention first, never sent twice), the
// account's direct messages and a message in one; and the metrics.

const origin = "https://mastodon.test";
const redirectUri = "https://app.peal.test/connect/mastodon/callback";

const setUp = (options: { readonly processing?: boolean } = {}) =>
  Effect.gen(function* () {
    const instance = fakeMastodon(origin, options);
    const http = fakeHttp({ [origin]: instance.handler });
    const adapter = yield* mastodonAdapter({ website: "https://app.peal.test" }).pipe(
      Effect.provide([http.layer, OnePng, MemoryMastodonApps]),
    );
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Mastodon signs in on a page");
    const started = yield* signIn.start({
      state: "synthetic-state",
      redirectUri,
      server: "@someone@mastodon.test",
    });
    const { code, state } = instance.approve(started.url);
    const [reached] = yield* signIn.complete({
      code,
      redirectUri,
      kept: started.kept,
      server: started.server,
    });
    if (reached === undefined) return yield* Effect.die("one account reached");

    return { instance, http, adapter, signIn, started, state, reached };
  });

describe("Mastodon", () => {
  it("names an instance from what a member types", () => {
    assert.strictEqual(
      instanceOf("mastodon.social").pipe((value) => (value._tag === "Some" ? value.value : null)),
      "https://mastodon.social",
    );
    assert.strictEqual(
      instanceOf("@me@Fosstodon.org").pipe((value) => (value._tag === "Some" ? value.value : null)),
      "https://fosstodon.org",
    );
    assert.strictEqual(instanceOf("not an instance")._tag, "None");
  });

  it.effect(
    "registers its app once per instance and signs in with PKCE, the state passed through",
    () =>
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
      const refused = yield* signIn
        .complete({ code, redirectUri, kept: "not-the-verifier", server: started.server })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "SignInRefused" ? refused.reason : refused._tag,
        "denied",
      );
    }),
  );

  it.live("a post goes out with its image, once processed, and its description", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp({ processing: true });
      const call = yield* callOf(reached.secret, "key-1");
      const outcome = yield* adapter.publish(call);
      assert.strictEqual(outcome._tag, "Live");
      const [status] = instance.statuses();
      assert.deepStrictEqual(status?.mediaIds, ["1"]);
      assert.strictEqual(instance.media()[0]?.[1].description, "A synthetic pixel");
    }),
  );

  it.effect(
    "an answer lost after the status was made is resent under its key, and the instance answers the same status",
    () =>
      Effect.gen(function* () {
        const { instance, http, adapter, reached } = yield* setUp();
        const call = yield* callOf(reached.secret, "key-lost", { media: [] });
        yield* http.next(origin, (request) => request.path === "/api/v1/statuses", "loseAnswer");
        const published = yield* adapter.publish(call);
        assert.deepStrictEqual(published, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(
          resumed._tag === "Live" ? resumed.platformPostId : null,
          instance.statuses()[0]?.id,
        );
        assert.strictEqual(instance.statuses().length, 1);
      }),
  );

  it.effect(
    "a resume whose uploads outlast the key's hour sends no status: the instance no longer keeps its key",
    () =>
      Effect.gen(function* () {
        const { instance, adapter, reached } = yield* setUp({ processing: true });
        // The call began a second short of the key's window when resumed; its file processed (a poll of two seconds), it is past.
        const now = yield* DateTime.now;
        const startedAt = DateTime.subtract(now, { minutes: 49, seconds: 59 });
        const call = yield* callOf(reached.secret, "key-late", { startedAt });
        const resumed = yield* Effect.forkChild(adapter.resume(call));
        yield* TestClock.adjust("2 minutes");
        const outcome = yield* Fiber.join(resumed);
        assert.deepStrictEqual(outcome, { _tag: "Unknown", reason: "noResponse" });
        assert.strictEqual(instance.statuses().length, 0);
      }),
  );

  it.effect(
    "a delete or an edit whose answer was lost is unavailable, to be made again: never a defect",
    () =>
      Effect.gen(function* () {
        const { http, adapter, reached } = yield* setUp();
        const grant = { socialAccountId, secret: reached.secret };
        const call = yield* callOf(reached.secret, "key-lost-change", { media: [] });
        const live = yield* adapter.publish(call);
        const platformPostId = live._tag === "Live" ? live.platformPostId : "";
        yield* http.next(origin, (request) => request.method === "PUT", "loseAnswer");
        const edited = yield* adapter.edit!({
          grant,
          platformPostId,
          resumed: false,
          text: "Edited, synthetically",
        }).pipe(Effect.flip);
        assert.strictEqual(edited._tag, "Unavailable");
        yield* http.next(origin, (request) => request.method === "DELETE", "loseAnswer");
        const removed = yield* adapter.remove!({ grant, platformPostId, resumed: false }).pipe(
          Effect.flip,
        );
        assert.strictEqual(removed._tag, "Unavailable");
      }),
  );

  it.effect("a refused token is refused as the token's", () =>
    Effect.gen(function* () {
      const { adapter, reached } = yield* setUp();
      const revokedCall = yield* callOf(
        { ...reached.secret, accessToken: "revoked" },
        "key-revoked",
        { media: [] },
      );
      const refused = yield* adapter.publish(revokedCall).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "TokenRefused");
    }),
  );

  it.effect("a status is edited and deleted; one already gone says so", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const grant = { socialAccountId, secret: reached.secret };
      const call = yield* callOf(reached.secret, "key-change");
      const live = yield* adapter.publish(call);
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      yield* adapter.edit!({
        grant,
        platformPostId,
        resumed: false,
        text: "Edited, synthetically",
      });
      assert.strictEqual(instance.statuses()[0]?.text, "Edited, synthetically");
      assert.deepStrictEqual(instance.statuses()[0]?.mediaIds, ["1"]);
      const removed = yield* adapter.remove!({ grant, platformPostId, resumed: false }).pipe(
        Effect.result,
      );
      assert.strictEqual(removed._tag, "Success");
      assert.strictEqual(instance.statuses().length, 0);
      const removedAgain = yield* adapter.remove!({ grant, platformPostId, resumed: true });
      assert.deepStrictEqual(removedAgain, {
        alreadyGone: true,
      });
    }),
  );

  it.effect("a follow-up comment answers the status, once under its key", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const grant = { socialAccountId, secret: reached.secret };
      const parentCall = yield* callOf(reached.secret, "key-parent", { media: [] });
      const live = yield* adapter.publish(parentCall);
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      const startedAt = (yield* callOf(reached.secret, "x")).startedAt;
      const call = {
        grant,
        platformPostId,
        kind: "comment" as const,
        text: "A synthetic follow-up",
        idempotencyKey: "key-follow",
        startedAt,
      };
      assert.strictEqual((yield* adapter.reply!(call))._tag, "Live");
      assert.strictEqual((yield* adapter.findReply!(call))._tag, "Live");
      assert.strictEqual(
        instance.statuses().filter((status) => status.inReplyTo === platformPostId).length,
        1,
      );
    }),
  );

  it.effect("a status's counts, the account's, and the comments under a status are read", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const grant = { socialAccountId, secret: reached.secret };
      const call = yield* callOf(reached.secret, "key-read", { media: [] });
      const live = yield* adapter.publish(call);
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      instance.replyTo(platformPostId, "A synthetic reply &amp; more");
      const postCounts = yield* adapter.postCounts!(grant, platformPostId);
      assert.deepStrictEqual(postCounts, {
        _tag: "Counted",
        counts: { likes: 4, comments: 1, shares: 1, quotes: null, impressions: null },
      });
      const missingCounts = yield* adapter.postCounts!(grant, "999999");
      assert.deepStrictEqual(missingCounts, { _tag: "Missing" });
      const accountCounts = yield* adapter.accountCounts!(grant);
      assert.deepStrictEqual(accountCounts, {
        followers: 40,
        following: 5,
        posts: 2,
      });
      const read = yield* adapter.comments!(grant, platformPostId);
      assert.strictEqual(read.comments[0]?.text, "A synthetic reply & more");
      assert.strictEqual(read.comments[0]?.authorHandle, "@reader@elsewhere.example");
      assert.isFalse(read.comments[0]?.fromAccount);
    }),
  );
});

const inboxOf = Effect.gen(function* () {
  const set = yield* setUp();
  const inbox = yield* mastodonInbox({ website: "https://app.peal.test" }).pipe(
    Effect.provide([set.http.layer, OnePng, MemoryMastodonApps]),
  );

  return { ...set, inbox };
});

describe("Mastodon's options", () => {
  it.effect("a poll goes out without files, its choices and duration as Mastodon takes them", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const poll = {
        choices: ["Yes", "No"],
        durationMinutes: 60,
        multipleChoice: true,
      } as PublishCall["poll"];
      const call = yield* callOf(reached.secret, "key-poll", { poll });
      yield* adapter.publish(call);
      const [status] = instance.statuses();
      assert.deepStrictEqual(status?.sent?.["poll"], {
        options: ["Yes", "No"],
        expires_in: 3600,
        multiple: true,
      });
      assert.deepStrictEqual(status?.mediaIds, []);
      assert.strictEqual(instance.media().length, 0);
    }),
  );

  it.effect("a content warning, a visibility, sensitivity and a language go as chosen", () =>
    Effect.gen(function* () {
      const { instance, adapter, reached } = yield* setUp();
      const options = {
        platform: "mastodon",
        contentWarning: "Synthetic spoilers",
        visibility: "unlisted",
        sensitive: true,
        language: "fr",
      } as PublishCall["options"];
      const call = yield* callOf(reached.secret, "key-cw", { media: [], options });
      yield* adapter.publish(call);
      const sent = instance.statuses()[0]?.sent;
      assert.strictEqual(sent?.["spoiler_text"], "Synthetic spoilers");
      assert.strictEqual(sent?.["visibility"], "unlisted");
      assert.strictEqual(sent?.["sensitive"], true);
      assert.strictEqual(sent?.["language"], "fr");
    }),
  );

  it.effect(
    "an edit keeps the warning and the sensitivity, and a status with a poll is never edited",
    () =>
      Effect.gen(function* () {
        const { instance, adapter, reached } = yield* setUp();
        const grant = { socialAccountId, secret: reached.secret };
        const options = {
          platform: "mastodon",
          contentWarning: "Synthetic warning",
          sensitive: true,
        } as PublishCall["options"];
        const warnedCall = yield* callOf(reached.secret, "key-edit-cw", { media: [], options });
        const warned = yield* adapter.publish(warnedCall);
        const platformPostId = warned._tag === "Live" ? warned.platformPostId : "";
        yield* adapter.edit!({
          grant,
          platformPostId,
          resumed: false,
          text: "Edited, synthetically",
        });
        const edited = instance.statuses().find((status) => status.id === platformPostId);
        assert.strictEqual(edited?.spoiler, "Synthetic warning");
        assert.strictEqual(edited?.sensitive, true);
        const poll = {
          choices: ["A", "B"],
          durationMinutes: 5,
          multipleChoice: false,
        } as PublishCall["poll"];
        const polledCall = yield* callOf(reached.secret, "key-edit-poll", { poll });
        const polled = yield* adapter.publish(polledCall);
        const refused = yield* adapter.edit!({
          grant,
          platformPostId: polled._tag === "Live" ? polled.platformPostId : "",
          resumed: false,
          text: "No",
        }).pipe(Effect.flip);
        assert.deepStrictEqual(
          refused._tag === "ContentRefused" ? refused.code : refused._tag,
          "pollNotEditable",
        );
      }),
  );
});

describe("Mastodon's inbox", () => {
  it.effect(
    "reads the public replies under a post: a thread's own parts are parts, a private reply is no comment",
    () =>
      Effect.gen(function* () {
        const { instance, adapter, inbox, reached } = yield* inboxOf;
        const firstCall = yield* callOf(reached.secret, "key-thread-a", { media: [] });
        const first = yield* adapter.publish(firstCall);
        const postId = first._tag === "Live" ? first.platformPostId : "";
        const secondCall = yield* callOf(reached.secret, "key-thread-b", {
          media: [],
          replyTo: { parent: postId, root: postId },
        });
        const second = yield* adapter.publish(secondCall);
        const partId = second._tag === "Live" ? second.platformPostId : "";
        const comment = instance.replyTo(partId, "A synthetic reply to the second part");
        instance.replyTo(comment, "A synthetic reply to the reply");
        instance.replyTo(postId, "A synthetic private reply", "private");
        const read = yield* inbox.comments.read({ secret: reached.secret, platformPostId: postId });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.deepStrictEqual(
          read.comments.map((each) => [each.text, each.parentId]),
          [
            ["A synthetic reply to the second part", null],
            ["A synthetic reply to the reply", comment],
          ],
        );
        assert.isTrue(read.complete);
        assert.strictEqual(read.comments[0]?.author?.handle, "@reader@elsewhere.example");
        const missing = yield* inbox.comments.read({
          secret: reached.secret,
          platformPostId: "999999",
        });
        assert.deepStrictEqual(missing, { _tag: "Missing" });
      }),
  );

  it.effect(
    "a reply puts its author's mention first, and an answer lost is resent under its key, never doubled",
    () =>
      Effect.gen(function* () {
        const { instance, http, adapter, inbox, reached } = yield* inboxOf;
        const publishCall = yield* callOf(reached.secret, "key-inbox", { media: [] });
        const live = yield* adapter.publish(publishCall);
        const comment = instance.replyTo(
          live._tag === "Live" ? live.platformPostId : "",
          "A synthetic question",
        );
        const call = {
          secret: reached.secret,
          platformCommentId: comment,
          text: "A synthetic answer",
          idempotencyKey: "reply-key",
          startedAt: yield* DateTime.now,
        };
        yield* http.next(
          origin,
          (request) => request.path === "/api/v1/statuses" && request.method === "POST",
          "loseAnswer",
        );
        const replyOutcome = yield* inbox.comments.reply(call);
        assert.deepStrictEqual(replyOutcome, {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        const found = yield* inbox.comments.findReply(call);
        assert.strictEqual(found._tag, "Sent");
        const answers = instance.statuses().filter((status) => status.inReplyTo === comment);
        assert.strictEqual(answers.length, 1);
        assert.strictEqual(answers[0]?.text, "@reader@elsewhere.example A synthetic answer");
        const gone = yield* inbox.comments
          .reply({ ...call, platformCommentId: "999999", idempotencyKey: "other" })
          .pipe(Effect.flip);
        assert.strictEqual(gone.reason, "commentGone");
      }),
  );

  it.effect("past the key's hour a resumed reply is left to a person, nothing sent", () =>
    Effect.gen(function* () {
      const { instance, adapter, inbox, reached } = yield* inboxOf;
      const call = yield* callOf(reached.secret, "key-old", { media: [] });
      const live = yield* adapter.publish(call);
      const comment = instance.replyTo(
        live._tag === "Live" ? live.platformPostId : "",
        "A synthetic question",
      );
      const now = yield* DateTime.now;
      const startedAt = DateTime.subtract(now, { hours: 2 });
      const found = yield* inbox.comments.findReply({
        secret: reached.secret,
        platformCommentId: comment,
        text: "Late",
        idempotencyKey: "old",
        startedAt,
      });
      assert.deepStrictEqual(found, { _tag: "Unconfirmed", reason: "interrupted" });
      assert.strictEqual(
        instance.statuses().filter((status) => status.inReplyTo === comment).length,
        0,
      );
    }),
  );

  it.effect(
    "reads the direct conversations, skips one Peal holds as it is, and a message reaches only its people",
    () =>
      Effect.gen(function* () {
        const { instance, inbox, reached } = yield* inboxOf;
        const opening = instance.replyTo(null, "@synthetic A synthetic private hello", "direct");
        instance.replyTo(null, "A synthetic public toot");
        const read = yield* inbox.messages.read({ secret: reached.secret, revisions: new Map() });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.isTrue(read.listedWhole);
        const [conversation] = read.conversations;
        assert.strictEqual(read.conversations.length, 1);
        assert.deepStrictEqual(
          conversation?.participants.map((each) => each.handle),
          ["reader@elsewhere.example"],
        );
        assert.deepStrictEqual(
          conversation?.messages.map((each) => [each.platformMessageId, each.fromSocialAccount]),
          [[opening, false]],
        );
        assert.strictEqual(conversation?.revision, opening);
        assert.isTrue(conversation?.complete);
        const again = yield* inbox.messages.read({
          secret: reached.secret,
          revisions: new Map([[conversation?.platformConversationId ?? "", opening]]),
        });
        assert.deepStrictEqual(again._tag === "Read" ? again.conversations : null, []);
        const sent = yield* inbox.messages.send({
          secret: reached.secret,
          platformConversationId: conversation?.platformConversationId ?? "",
          text: "A synthetic private answer",
          idempotencyKey: "message-key",
          startedAt: yield* DateTime.now,
        });
        assert.strictEqual(sent._tag, "Sent");
        const answer = instance.statuses().at(-1);
        assert.strictEqual(answer?.text, "@reader@elsewhere.example A synthetic private answer");
        assert.strictEqual(answer?.visibility, "direct");
        assert.strictEqual(answer?.inReplyTo, opening);
        const gone = yield* inbox.messages
          .send({
            secret: reached.secret,
            platformConversationId: "conv-gone",
            text: "x",
            idempotencyKey: "k2",
            startedAt: yield* DateTime.now,
          })
          .pipe(Effect.flip);
        assert.strictEqual(gone.reason, "conversationGone");
      }),
  );

  it.effect("a refused token is the gate's to renew: the inbox says reconnect", () =>
    Effect.gen(function* () {
      const { inbox, reached } = yield* inboxOf;
      const refused = yield* inbox.messages
        .read({ secret: { ...reached.secret, accessToken: "revoked" }, revisions: new Map() })
        .pipe(Effect.flip);
      assert.strictEqual(refused.reason, "reconnectNeeded");
    }),
  );
});

describe("Mastodon's metrics", () => {
  it.effect(
    "a status's counts and the account's; a status gone is missing; Mastodon's own error refuses the token",
    () =>
      Effect.gen(function* () {
        const { adapter, reached } = yield* setUp();
        const publishCall = yield* callOf(reached.secret, "key-metrics", { media: [] });
        const live = yield* adapter.publish(publishCall);
        const reader = metricsOf(adapter);
        if (reader === undefined) return assert.fail("Mastodon reads metrics");
        const call = { socialAccountId, secret: reached.secret, scopes: [] };
        const postMetrics = yield* reader.post({
          ...call,
          platformPostId: live._tag === "Live" ? live.platformPostId : "",
        });
        assert.deepStrictEqual(postMetrics, {
          _tag: "Counted",
          metrics: {
            likes: 4,
            comments: 0,
            shares: 1,
            quotes: null,
            impressions: null,
            clicks: null,
            reach: null,
            saves: null,
            views: null,
          },
        });
        const missingMetrics = yield* reader.post({ ...call, platformPostId: "999999" });
        assert.deepStrictEqual(missingMetrics, {
          _tag: "Missing",
        });
        const accountMetrics = yield* reader.socialAccount(call);
        assert.deepStrictEqual(accountMetrics, {
          counters: { followers: 40, following: 5, posts: 1 },
          days: [],
        });
        const refused = yield* reader
          .socialAccount({ ...call, secret: { ...reached.secret, accessToken: "revoked" } })
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
      }),
  );
});
