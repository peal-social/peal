import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { facebookAdapter } from "../../src/Platforms/Facebook/FacebookAdapter.ts";
import { facebookInbox } from "../../src/Platforms/Facebook/FacebookInbox.ts";
import { instagramAdapter } from "../../src/Platforms/Instagram/InstagramAdapter.ts";
import { instagramInbox } from "../../src/Platforms/Instagram/InstagramInbox.ts";
import { threadsAdapter } from "../../src/Platforms/Threads/ThreadsAdapter.ts";
import { threadsInbox } from "../../src/Platforms/Threads/ThreadsInbox.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeInstagram } from "./instagramFake.ts";
import { fakeFacebook, hosts } from "./metaFake.ts";
import { app, jpeg, MetaFiles, quick } from "./metaSupport.ts";
import { callOf, scripted } from "./support.ts";
import { fakeThreads } from "./threadsFake.ts";

// The inbox's adapters of Facebook Pages, Instagram and Threads against
// the fakes: comments read at every level with who wrote them, replies
// sent and, when their answer was lost, found by their text and never
// sent again; Messenger's and Instagram's conversations read and answered
// inside their window; a private reply sent once; a refused token the
// token's; a post gone missing.

const layers = (handlers: Parameters<typeof fakeHttp>[0]) => {
  const http = fakeHttp(handlers);
  return { http, layer: Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes) };
};

const facebookSetUp = Effect.gen(function* () {
  const graph = fakeFacebook();
  const { http, layer } = layers(graph.handlers);
  const adapter = yield* facebookAdapter({ app, hosts, optionalScopes: [], polling: quick }).pipe(
    Effect.provide(layer),
  );
  const inbox = yield* facebookInbox({ app, hosts }).pipe(Effect.provide(layer));
  if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("a page");
  const [page] = yield* adapter.signIn.complete({
    code: graph.approve(),
    redirectUri: "https://app.peal.test/cb",
    kept: "",
    server: null,
  });
  if (page === undefined) return yield* Effect.die("one Page");
  const publishCall = yield* callOf(page.secret, "key-post", { media: [] });
  const live = yield* adapter.publish(publishCall);

  const postId = live._tag === "Live" ? live.platformPostId : "";
  return { graph, http, inbox, secret: page.secret, postId };
});

describe("Facebook Pages' inbox", () => {
  it.effect("the Page's subscription to its messages is made, made again, and removed", () =>
    Effect.gen(function* () {
      const { graph, inbox, secret } = yield* facebookSetUp;
      yield* inbox.messages.follow({ secret });
      assert.deepStrictEqual(graph.subscribedFields(), ["messages", "message_echoes"]);
      yield* inbox.messages.follow({ secret });
      assert.deepStrictEqual(graph.subscribedFields(), ["messages", "message_echoes"]);
      yield* inbox.messages.unfollow({ secret });
      assert.deepStrictEqual(graph.subscribedFields(), []);
    }),
  );

  it.effect(
    "preserves the Page's feed subscription when comments are enabled alongside messages",
    () =>
      Effect.gen(function* () {
        const { graph, http, secret } = yield* facebookSetUp;
        const inbox = yield* facebookInbox({ app, hosts, comments: true }).pipe(
          Effect.provide(http.layer),
        );
        yield* inbox.messages.follow({ secret });
        assert.deepStrictEqual(graph.subscribedFields(), ["feed", "messages", "message_echoes"]);
        yield* inbox.messages.unfollow({ secret });
        assert.deepStrictEqual(graph.subscribedFields(), ["feed"]);
      }),
  );

  it.effect(
    "reads every level of a post's comments, the Page's own marked, the authors by id and name",
    () =>
      Effect.gen(function* () {
        const { graph, inbox, secret, postId } = yield* facebookSetUp;
        const top = graph.comment(postId, "A synthetic question");
        graph.comment(postId, "A synthetic answer", top);
        const read = yield* inbox.comments.read({ secret, platformPostId: postId });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.isTrue(read.complete);
        assert.strictEqual(read.comments.length, 2);
        assert.strictEqual(read.comments[1]?.parentId, top);
        assert.deepStrictEqual(read.comments[0]?.author, {
          platformId: "synthetic-reader",
          handle: "",
          displayName: "Synthetic Reader",
        });
        assert.isFalse(read.comments[0]?.fromSocialAccount);
      }),
  );

  it.effect(
    "a reply goes under its comment; a lost one is found by its text, never sent again",
    () =>
      Effect.gen(function* () {
        const { graph, http, inbox, secret, postId } = yield* facebookSetUp;
        const top = graph.comment(postId, "A synthetic question");
        const startedAt = yield* DateTime.now;
        const call = {
          secret,
          platformCommentId: top,
          text: "A synthetic answer",
          idempotencyKey: "reply-1",
          startedAt,
        };
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith(`${top}/comments`) && request.method === "POST",
          "loseAnswer",
        );
        const replyOutcome = yield* inbox.comments.reply(call);
        assert.deepStrictEqual(replyOutcome, {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        const found = yield* inbox.comments.findReply(call);
        assert.strictEqual(found._tag, "Sent");
        assert.strictEqual(graph.comments().filter((each) => each.parent === top).length, 1);
      }),
  );

  it.effect(
    "posts a top-level comment (with lost-response recovery) and forwards attachmentUrl on replies",
    () =>
      Effect.gen(function* () {
        const { graph, http, inbox, secret, postId } = yield* facebookSetUp;
        const startedAt = yield* DateTime.now;
        const topCall = {
          secret,
          platformPostId: postId,
          text: "A synthetic top-level comment",
          attachmentUrl: "https://cdn.peal.test/synthetic-photo.jpg",
          idempotencyKey: "top-comment-1",
          startedAt,
        };
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith(`${postId}/comments`) && request.method === "POST",
          "loseAnswer",
        );
        const commentOutcome = yield* inbox.comments.comment!(topCall);
        assert.deepStrictEqual(commentOutcome, {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        const found = yield* inbox.comments.findComment!(topCall);
        assert.strictEqual(found._tag, "Sent");
        const topId = found._tag === "Sent" ? (found.platformReplyId ?? "") : "";
        assert.isTrue(topId.length > 0);
        const withPhoto = yield* inbox.comments.reply({
          secret,
          platformCommentId: topId,
          text: "Synthetic photo reply",
          attachmentUrl: "https://cdn.peal.test/synthetic-reply.jpg",
          idempotencyKey: "photo-reply-1",
          startedAt,
        });
        assert.strictEqual(withPhoto._tag, "Sent");
        assert.strictEqual(graph.comments().filter((each) => each.parent === topId).length, 1);
      }),
  );

  it.effect(
    "someone's comment is hidden, shown again and deleted; deleting it again is done, hiding it then is commentGone",
    () =>
      Effect.gen(function* () {
        const { graph, inbox, secret, postId } = yield* facebookSetUp;
        const top = graph.comment(postId, "A synthetic remark");
        yield* inbox.moderate!({ secret, platformCommentId: top, action: "hide" });
        assert.isTrue(graph.comments()[0]?.hidden);
        yield* inbox.moderate!({ secret, platformCommentId: top, action: "unhide" });
        assert.isFalse(graph.comments()[0]?.hidden);
        yield* inbox.moderate!({ secret, platformCommentId: top, action: "delete" });
        yield* inbox.moderate!({ secret, platformCommentId: top, action: "delete" });
        assert.strictEqual(graph.comments().length, 0);
        const gone = yield* inbox.moderate!({
          secret,
          platformCommentId: top,
          action: "hide",
        }).pipe(Effect.flip);
        assert.strictEqual(gone.reason, "commentGone");
      }),
  );

  it.effect(
    "a post gone is missing while the Page still loads; a refused token is the token's",
    () =>
      Effect.gen(function* () {
        const { graph, inbox, secret } = yield* facebookSetUp;
        const missing = yield* inbox.comments
          .read({ secret, platformPostId: "1001_gone" })
          .pipe(Effect.orElseSucceed(() => ({ _tag: "Missing" as const })));
        assert.deepStrictEqual(missing, { _tag: "Missing" });
        graph.refuseTokens();
        const refused = yield* inbox.comments
          .read({ secret, platformPostId: "1001_gone" })
          .pipe(Effect.flip);
        assert.strictEqual(refused.reason, "reconnectNeeded");
      }),
  );

  it.effect(
    "Messenger's conversations are read, an unchanged one is not read back, an answer goes inside the window",
    () =>
      Effect.gen(function* () {
        const { graph, http, inbox, secret } = yield* facebookSetUp;
        graph.message("A synthetic hello");
        const read = yield* inbox.messages.read({ secret, revisions: new Map() });
        if (read._tag !== "Read") return assert.fail(read._tag);
        const [conversation] = read.conversations;
        assert.strictEqual(conversation?.messages[0]?.text, "A synthetic hello");
        assert.deepStrictEqual(
          conversation?.participants.map((each) => each.platformId),
          ["synthetic-reader"],
        );
        const again = yield* inbox.messages.read({
          secret,
          revisions: new Map([
            [conversation?.platformConversationId ?? "", conversation?.revision ?? null],
          ]),
        });
        assert.strictEqual(again._tag === "Read" ? again.conversations.length : -1, 0);
        const startedAt = yield* DateTime.now;
        const call = {
          secret,
          platformConversationId: conversation?.platformConversationId ?? "",
          text: "A synthetic reply",
          idempotencyKey: "message-1",
          startedAt,
        };
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith("/me/messages"),
          "loseAnswer",
        );
        const sendOutcome = yield* inbox.messages.send(call);
        assert.deepStrictEqual(sendOutcome, {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        assert.strictEqual((yield* inbox.messages.find(call))._tag, "Sent");
        graph.closeWindow();
        const closed = yield* inbox.messages
          .send({ ...call, idempotencyKey: "message-2" })
          .pipe(Effect.flip);
        assert.strictEqual(closed.reason, "windowClosed");
        assert.strictEqual(graph.conversations()[0]?.messages.length, 2);
      }),
  );

  it.effect(
    "a private reply answers a comment's author once, and a lost one is found in their conversation",
    () =>
      Effect.gen(function* () {
        const { graph, http, inbox, secret, postId } = yield* facebookSetUp;
        const top = graph.comment(postId, "A synthetic question");
        const call = {
          secret,
          platformCommentId: top,
          text: "A synthetic private answer",
          idempotencyKey: "private-1",
          startedAt: yield* DateTime.now,
        };
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.path.endsWith("/me/messages"),
          "loseAnswer",
        );
        const privateReplyOutcome = yield* inbox.privateReplies.send(call);
        assert.deepStrictEqual(privateReplyOutcome, {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        assert.strictEqual((yield* inbox.privateReplies.find(call))._tag, "Sent");
        const twice = yield* inbox.privateReplies
          .send({ ...call, idempotencyKey: "private-2" })
          .pipe(Effect.flip);
        assert.strictEqual(twice.reason, "alreadyAnswered");
      }),
  );
});

describe("Instagram's inbox", () => {
  const setUp = (way: "instagramLogin" | "facebookLogin") =>
    Effect.gen(function* () {
      const facebook = fakeFacebook();
      const instagram = fakeInstagram(facebook.graphHandler, {
        pageToken: facebook.pageToken,
        accountId: facebook.instagramId,
      });
      const { http, layer } = layers({
        ...facebook.handlers,
        ...instagram.handlers,
        [hosts.facebookGraph]: instagram.facebookGraph,
      });
      const adapter = yield* instagramAdapter({
        instagramApp: app,
        metaApp: app,
        hosts,
        comments: true,
        messages: true,
        polling: quick,
      }).pipe(Effect.provide(layer));
      const inbox = yield* instagramInbox({ metaApp: app, hosts }).pipe(Effect.provide(layer));
      if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("a page");
      const code = way === "instagramLogin" ? instagram.approve() : facebook.approve();
      const started = yield* adapter.signIn.start({
        state: "s",
        redirectUri: "https://app.peal.test/cb",
        server: null,
        login: way,
      });
      const [account] = yield* adapter.signIn.complete({
        code,
        redirectUri: "https://app.peal.test/cb",
        kept: started.kept,
        server: null,
        login: way,
      });
      if (account === undefined) return yield* Effect.die("one account");
      const publishCall = yield* callOf(account.secret, "key-post", {
        media: [{ assetId: jpeg, altText: "" }],
      });
      const live = yield* adapter.publish(publishCall);

      const postId = live._tag === "Live" ? live.platformPostId : "";
      const store = way === "instagramLogin" ? instagram.login : instagram.page;
      return { instagram, http, inbox, secret: account.secret, postId, store };
    });

  for (const way of ["instagramLogin", "facebookLogin"] as const) {
    it.effect(`${way}: reads comments with their nested replies, and answers one`, () =>
      Effect.gen(function* () {
        const { instagram, inbox, secret, postId, store } = yield* setUp(way);
        const top = instagram.comment(store, postId, "A synthetic question");
        instagram.comment(store, postId, "A synthetic follow-up", top);
        const read = yield* inbox.comments.read({ secret, platformPostId: postId });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.strictEqual(read.comments.length, 2);
        assert.strictEqual(read.comments[1]?.parentId, top);
        assert.strictEqual(read.comments[0]?.author?.handle, "@synthetic.reader");
        const sent = yield* inbox.comments.reply({
          secret,
          platformCommentId: top,
          text: "A synthetic answer",
          idempotencyKey: "r",
          startedAt: yield* DateTime.now,
        });
        assert.strictEqual(sent._tag, "Sent");
        const found = yield* inbox.comments.findReply({
          secret,
          platformCommentId: top,
          text: "A synthetic answer",
          idempotencyKey: "r",
          startedAt: yield* DateTime.now,
        });
        assert.strictEqual(found._tag, "Sent");
        yield* inbox.moderate!({ secret, platformCommentId: top, action: "hide" });
        assert.isTrue(store.comments.find((each) => each.id === top)?.hidden);
        yield* inbox.moderate!({ secret, platformCommentId: top, action: "delete" });
        assert.isUndefined(store.comments.find((each) => each.id === top));
      }),
    );
  }

  it.effect("Instagram Login's conversations are read and answered", () =>
    Effect.gen(function* () {
      const { instagram, inbox, secret } = yield* setUp("instagramLogin");
      instagram.message("A synthetic hello");
      const read = yield* inbox.messages.read({ secret, revisions: new Map() });
      if (read._tag !== "Read") return assert.fail(read._tag);
      const [conversation] = read.conversations;
      assert.strictEqual(conversation?.messages[0]?.text, "A synthetic hello");
      const sent = yield* inbox.messages.send({
        secret,
        platformConversationId: conversation?.platformConversationId ?? "",
        text: "A synthetic reply",
        idempotencyKey: "m",
        startedAt: yield* DateTime.now,
      });
      assert.strictEqual(sent._tag, "Sent");
      assert.deepStrictEqual(
        instagram.sent().map((each) => each.text),
        ["A synthetic reply"],
      );
    }),
  );
});

describe("Threads' inbox", () => {
  it.effect(
    "reads the replies under a post at every depth, and answers one; a lost answer's container tells",
    () =>
      Effect.gen(function* () {
        const api = fakeThreads();
        const graph = scripted(api.handler);
        const { http, layer } = layers({ [hosts.threadsGraph]: graph.handler });
        const adapter = yield* threadsAdapter({
          app,
          hosts,
          optionalScopes: [],
          polling: quick,
        }).pipe(Effect.provide(layer));
        const inbox = yield* threadsInbox({ hosts, polling: quick }).pipe(Effect.provide(layer));
        if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("a page");
        const [account] = yield* adapter.signIn.complete({
          code: api.approve(),
          redirectUri: "https://app.peal.test/cb",
          kept: "",
          server: null,
        });
        if (account === undefined) return yield* Effect.die("one account");
        const publishCall = yield* callOf(account.secret, "key-post", { media: [] });
        const live = yield* adapter.publish(publishCall);
        const postId = live._tag === "Live" ? live.platformPostId : "";
        const top = api.comment(postId, "A synthetic question");
        const read = yield* inbox.comments.read({ secret: account.secret, platformPostId: postId });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.strictEqual(read.comments[0]?.platformCommentId, top);
        assert.strictEqual(read.comments[0]?.parentId, null);
        const call = {
          secret: account.secret,
          platformCommentId: top,
          text: "A synthetic answer",
          idempotencyKey: "t",
          startedAt: yield* DateTime.now,
        };
        yield* http.next(
          hosts.threadsGraph,
          (request) => request.path.endsWith("/threads_publish"),
          "loseAnswer",
        );
        assert.strictEqual((yield* inbox.comments.reply(call))._tag, "Unconfirmed");
        assert.strictEqual((yield* inbox.comments.findReply(call))._tag, "Sent");
        assert.strictEqual(api.store.media.filter((each) => each.replyTo === top).length, 1);
        const again = yield* inbox.comments.read({
          secret: account.secret,
          platformPostId: postId,
        });
        assert.isTrue(
          again._tag === "Read" &&
            again.comments.some((each) => each.fromSocialAccount && each.parentId === top),
        );
        // Threads has no messages: its adapter has none, which the inbox refuses before any call.
        assert.isFalse("messages" in inbox);

        // The same words answered under another comment are never taken for this answer.
        const other = api.comment(postId, "Another synthetic question");
        const elsewhere = { ...call, platformCommentId: other, idempotencyKey: "t-other" };
        assert.strictEqual((yield* inbox.comments.findReply(elsewhere))._tag, "Unconfirmed");

        // A publish that may have gone, whose container's status the token's refusal hides: unconfirmed, never sent again.
        const third = api.comment(postId, "A third synthetic question");
        yield* http.next(
          hosts.threadsGraph,
          (request) => request.path.endsWith("/threads_publish"),
          "loseAnswer",
        );
        // The container's status is read once while it processes, then once after the lost publish: the second is refused.
        let statusReads = 0;
        graph.answerNext(
          (request) =>
            request.method === "GET" &&
            request.query.get("fields") === "status" &&
            (statusReads += 1) === 2,
          { status: 400, body: { error: { code: 190 } } },
        );
        const published = api.store.media.length;
        const hidden = yield* inbox.comments.reply({
          ...call,
          platformCommentId: third,
          idempotencyKey: "t-third",
        });
        assert.strictEqual(statusReads, 2);
        assert.strictEqual(hidden._tag, "Unconfirmed");
        assert.strictEqual(api.store.media.length, published + 1);
      }),
  );
});

describe("Meta rich direct message payloads and attachment resolution", () => {
  it.effect(
    "sends media attachments, button templates, generic cards, and quick replies, and resolves inbound attachments",
    () =>
      Effect.gen(function* () {
        const { graph, inbox, secret } = yield* facebookSetUp;
        const inboundId = graph.message("Here is my photo", "synthetic-reader", [
          {
            id: "meta-att-1",
            mime_type: "image/jpeg",
            name: "receipt.jpg",
            size: 12_345,
            image_data: { url: "https://cdn.meta.example/receipt.jpg" },
          },
        ]);
        const read = yield* inbox.messages.read({ secret, revisions: new Map() });
        if (read._tag !== "Read") return assert.fail(read._tag);
        const [conv] = read.conversations;
        assert.isDefined(conv);
        assert.strictEqual(conv.messages[0]?.files, 1);
        assert.strictEqual(
          conv.messages[0]?.attachments?.[0]?.url,
          "https://cdn.meta.example/receipt.jpg",
        );

        // Live attachment resolution via GET /{mid}?fields=attachments{...}
        if (inbox.messages.getAttachment === undefined)
          return assert.fail("expected getAttachment on Meta inbox adapter");
        const resolved = yield* inbox.messages.getAttachment({
          secret,
          platformConversationId: conv.platformConversationId,
          platformMessageId: inboundId,
          index: 0,
        });
        assert.deepInclude(resolved, {
          index: 0,
          type: "image",
          url: "https://cdn.meta.example/receipt.jpg",
          filename: "receipt.jpg",
          size: 12_345,
        });

        const startedAt = yield* DateTime.now;
        // 1. Media attachment + quick replies
        const mediaRes = yield* inbox.messages.send({
          secret,
          platformConversationId: conv.platformConversationId,
          text: "",
          idempotencyKey: "rich-media-1",
          startedAt,
          attachments: [{ type: "image", url: "https://cdn.peal.example/flyer.png" }],
          quickReplies: [{ title: "Details", payload: "DETAILS" }],
        });
        assert.strictEqual(mediaRes._tag, "Sent");

        // 2. Button template (url + phone on FB)
        const btnRes = yield* inbox.messages.send({
          secret,
          platformConversationId: conv.platformConversationId,
          text: "How can we help?",
          idempotencyKey: "rich-btn-1",
          startedAt,
          buttons: [
            { type: "url", title: "Docs", url: "https://peal.social/docs" },
            { type: "phone", title: "Call", phoneNumber: "+14155550100" },
          ],
        });
        assert.strictEqual(btnRes._tag, "Sent");

        // 3. Generic template cards
        const cardRes = yield* inbox.messages.send({
          secret,
          platformConversationId: conv.platformConversationId,
          text: "",
          idempotencyKey: "rich-cards-1",
          startedAt,
          cards: [
            {
              title: "Plan A",
              subtitle: "Starter",
              imageUrl: "https://cdn.peal.example/plan.png",
              buttons: [{ type: "postback", title: "Choose", payload: "PLAN_A" }],
            },
          ],
        });
        assert.strictEqual(cardRes._tag, "Sent");

        const sent = graph.conversations()[0]?.messages.slice(1) ?? [];
        assert.strictEqual(sent.length, 3);
        assert.deepStrictEqual(sent[0]?.rawMessage, {
          attachment: {
            type: "image",
            payload: { url: "https://cdn.peal.example/flyer.png", is_reusable: true },
          },
          quick_replies: [{ content_type: "text", title: "Details", payload: "DETAILS" }],
        });
        assert.deepStrictEqual(sent[1]?.rawMessage, {
          attachment: {
            type: "template",
            payload: {
              template_type: "button",
              text: "How can we help?",
              buttons: [
                { type: "web_url", title: "Docs", url: "https://peal.social/docs" },
                { type: "phone_number", title: "Call", payload: "+14155550100" },
              ],
            },
          },
        });
        assert.deepStrictEqual(sent[2]?.rawMessage, {
          attachment: {
            type: "template",
            payload: {
              template_type: "generic",
              elements: [
                {
                  title: "Plan A",
                  subtitle: "Starter",
                  image_url: "https://cdn.peal.example/plan.png",
                  buttons: [{ type: "postback", title: "Choose", payload: "PLAN_A" }],
                },
              ],
            },
          },
        });

        // Live actions: typing indicator, reactions, and Meta Handover Protocol.
        if (
          inbox.messages.sendTyping === undefined ||
          inbox.messages.react === undefined ||
          inbox.messages.threadControl === undefined
        ) {
          return assert.fail("expected sendTyping, react, and threadControl on Meta inbox adapter");
        }
        yield* inbox.messages.sendTyping({
          secret,
          platformConversationId: conv.platformConversationId,
          active: true,
        });
        yield* inbox.messages.sendTyping({
          secret,
          platformConversationId: conv.platformConversationId,
          active: false,
        });
        yield* inbox.messages.react({
          secret,
          platformConversationId: conv.platformConversationId,
          platformMessageId: inboundId,
          action: "add",
          emoji: "🔥",
        });
        yield* inbox.messages.react({
          secret,
          platformConversationId: conv.platformConversationId,
          platformMessageId: inboundId,
          action: "remove",
        });
        yield* inbox.messages.threadControl({
          secret,
          platformConversationId: conv.platformConversationId,
          action: "pass",
          targetAppId: "263902037430900",
          metadata: "handoff-agent",
        });
        yield* inbox.messages.threadControl({
          secret,
          platformConversationId: conv.platformConversationId,
          action: "take",
          metadata: "reclaim",
        });

        assert.deepStrictEqual(
          graph.senderActions().map((each) => each.action),
          ["TYPING_ON", "TYPING_OFF", "REACT", "UNREACT"],
        );
        assert.deepStrictEqual(graph.handovers(), [
          {
            edge: "pass_thread_control",
            recipientId: "synthetic-reader",
            targetAppId: "263902037430900",
            metadata: "handoff-agent",
          },
          {
            edge: "take_thread_control",
            recipientId: "synthetic-reader",
            targetAppId: undefined,
            metadata: "reclaim",
          },
        ]);
      }),
  );
});
