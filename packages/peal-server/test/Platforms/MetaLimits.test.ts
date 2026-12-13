import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { facebookAdapter } from "../../src/Platforms/Facebook/FacebookAdapter.ts";
import { facebookInbox } from "../../src/Platforms/Facebook/FacebookInbox.ts";
import { instagramAdapter } from "../../src/Platforms/Instagram/InstagramAdapter.ts";
import { usageOf } from "../../src/Platforms/Meta/Graph.ts";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";
import { fakeHttp } from "./fakeServers.ts";
import {
  fakeFacebook,
  graphError,
  hosts,
  type MetaParams,
  metaAppSecret,
  paramsOf,
  proofOf,
} from "./metaFake.ts";
import { app, MetaFiles, quick } from "./metaSupport.ts";

// What Meta's adapters keep of its limits and its rules, against the
// Graph API's fake: usage headers read as Meta documents them, an inbox
// read stopping at half of Meta's limits, the Conversations API's pace,
// the Human Agent tag on a person's late answer where the operator has the
// feature, the Page's webhook subscription at connect, the app-scoped user
// kept sealed with each set (`Secret.grant`), and Instagram's ways in by
// the member's choice, unified login among them. Synthetic data only.

const redirectUri = "https://app.peal.test/connect/instagram/callback";

/** The Graph fake, behind a wrapper that can add usage headers, age the person's messages, and read the Send API's form. */
const wrapped = (graph: ReturnType<typeof fakeFacebook>) => {
  let usage: string | null = null;
  let messagesAge = Duration.zero;
  const sent: Array<MetaParams> = [];
  const handler: Handler = (request) => {
    let incoming: Incoming = request;
    if (
      request.method === "POST" &&
      request.path.endsWith("/me/messages") &&
      request.text.includes("messaging_type=MESSAGE_TAG")
    ) {
      // The tagged answer goes as a form: its JSON fields read as the Send API reads them.
      const form = new URLSearchParams(request.text);
      const json = {
        recipient: JSON.parse(form.get("recipient") ?? "{}"),
        message: JSON.parse(form.get("message") ?? "{}"),
        messaging_type: form.get("messaging_type"),
        tag: form.get("tag"),
      };
      sent.push(json);
      incoming = { ...request, json };
    } else if (request.method === "POST" && request.path.endsWith("/me/messages")) {
      sent.push(paramsOf(request));
    }
    const reply: Reply = graph.graphHandler(incoming);
    const aged =
      Duration.isZero(messagesAge) ||
      !request.path.includes("/t_") ||
      !Predicate.isObjectOrArray(reply.body)
        ? reply
        : {
            ...reply,
            body: JSON.parse(
              JSON.stringify(reply.body).replaceAll(
                /"created_time":"[^"]+","from":\{"id":"synthetic-reader"\}/gu,
                `"created_time":"${new Date(Date.now() - Duration.toMillis(messagesAge)).toISOString()}","from":{"id":"synthetic-reader"}`,
              ),
            ),
          };
    return usage === null ? aged : { ...aged, headers: { ...aged.headers, "x-app-usage": usage } };
  };
  return {
    handler,
    sent,
    usageAt: (percent: number | null) =>
      void (usage =
        percent === null
          ? null
          : JSON.stringify({ call_count: percent, total_time: 1, total_cputime: 1 })),
    messagesAged: (age: Duration.Duration) => void (messagesAge = age),
  };
};

const setUp = (humanAgent: boolean) =>
  Effect.gen(function* () {
    const graph = fakeFacebook();
    const wrapper = wrapped(graph);
    const http = fakeHttp({ ...graph.handlers, [hosts.facebookGraph]: wrapper.handler });
    const context = yield* Layer.build(Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes));
    const adapter = yield* facebookAdapter({
      app,
      hosts,
      optionalScopes: [],
      polling: quick,
      subscribedFields: ["messages", "message_echoes"],
    }).pipe(Effect.provide(context));
    const inbox = yield* facebookInbox({ app, hosts, messaging: { humanAgent } }).pipe(
      Effect.provide(context),
    );
    if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("a page");
    const [page] = yield* adapter.signIn.complete({
      code: graph.approve(),
      redirectUri: "https://app.peal.test/cb",
      kept: "",
      server: null,
    });
    if (page === undefined) return yield* Effect.die("one Page");

    return { graph, wrapper, inbox, secret: page.secret };
  }).pipe(Effect.scoped);

describe("Meta's usage headers", () => {
  it("reads the highest share any header reports, and the longest wait", () => {
    assert.deepStrictEqual(
      usageOf({
        "x-app-usage": JSON.stringify({ call_count: 12, total_time: 30, total_cputime: 5 }),
        "x-business-use-case-usage": JSON.stringify({
          "1001": [{ type: "pages", call_count: 64, estimated_time_to_regain_access: 3 }],
        }),
      }),
      { percent: 64, waitMillis: 180_000 },
    );
    assert.deepStrictEqual(
      usageOf({
        "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 80, reset_time_duration: 40 }),
      }),
      {
        percent: 80,
        waitMillis: 40_000,
      },
    );
    assert.isNull(usageOf({}));
    assert.isNull(usageOf({ "x-app-usage": "not json" }));
  });
});

describe("Facebook Pages' inbox, at Meta's limits and rules", () => {
  it.live(
    "connecting a Page subscribes it to Messenger's events, and keeps the user who granted it",
    () =>
      Effect.gen(function* () {
        const { graph, secret } = yield* setUp(false);
        const subscribed = graph
          .requests()
          .find(
            (each) =>
              each.method === "POST" && each.path.endsWith(`/${graph.pageId}/subscribed_apps`),
          );
        assert.isDefined(subscribed);
        assert.strictEqual(secret.grant, "synthetic-user-1");
      }),
  );

  it.live("a messages read past half of Meta's limits stops, and is put off", () =>
    Effect.gen(function* () {
      const { graph, wrapper, inbox, secret } = yield* setUp(false);
      graph.message("A synthetic hello");
      wrapper.usageAt(60);
      const read = yield* (
        inbox.messages?.read({ secret, revisions: new Map() }) ?? Effect.die("messages")
      );
      assert.strictEqual(read._tag, "PutOff");
      if (read._tag === "PutOff")
        assert.isTrue(
          read.until !== null && DateTime.toEpochMillis(read.until) > Date.now() + 20 * 60_000,
        );
      // Under the ceiling, the conversation is read.
      wrapper.usageAt(10);
      const again = yield* (
        inbox.messages?.read({ secret, revisions: new Map() }) ?? Effect.die("messages")
      );
      assert.strictEqual(again._tag === "Read" ? again.conversations.length : again._tag, 1);
    }),
  );

  it.live("the Conversations API's calls of one Page are kept half a second apart", () =>
    Effect.gen(function* () {
      const { graph, inbox, secret } = yield* setUp(false);
      graph.message("One", "reader-1");
      graph.message("Two", "reader-2");
      const started = Date.now();
      // The listing, then two conversations read back: three calls, two waits.
      yield* inbox.messages?.read({ secret, revisions: new Map() }) ?? Effect.die("messages");
      assert.isAtLeast(Date.now() - started, 900);
    }),
  );

  it.live(
    "a late answer goes tagged HUMAN_AGENT where the operator has the feature, and nothing goes past 7 days or without it",
    () =>
      Effect.gen(function* () {
        const { graph, wrapper, inbox, secret } = yield* setUp(true);
        graph.message("A synthetic question");
        const [conversation] = graph.conversations();
        wrapper.messagesAged(Duration.days(2));
        const call = {
          secret,
          platformConversationId: conversation?.id ?? "",
          text: "A synthetic answer",
          idempotencyKey: "k-1",
          startedAt: yield* DateTime.now,
          humanAgent: true,
        };
        // Let through inside the 24 hours for a key, not a person: delivered late, it is refused, never tagged.
        const keyed = yield* (
          inbox.messages?.send({ ...call, idempotencyKey: "k-0", humanAgent: false }) ??
          Effect.die("messages")
        ).pipe(Effect.flip);
        assert.strictEqual(keyed.reason, "windowClosed");
        assert.deepStrictEqual(wrapper.sent, []);
        const sent = yield* inbox.messages?.send(call) ?? Effect.die("messages");
        assert.strictEqual(sent._tag, "Sent");
        assert.deepStrictEqual(
          wrapper.sent.map((each) => [each["messaging_type"], each["tag"]]),
          [["MESSAGE_TAG", "HUMAN_AGENT"]],
        );
        wrapper.messagesAged(Duration.days(8));
        const closed = yield* (
          inbox.messages?.send({ ...call, idempotencyKey: "k-2" }) ?? Effect.die("messages")
        ).pipe(Effect.flip);
        assert.strictEqual(closed.reason, "windowClosed");
        assert.strictEqual(wrapper.sent.length, 1);
      }),
  );

  it.live(
    "without the feature, a late answer is refused before anything is sent; a timely one goes as a response",
    () =>
      Effect.gen(function* () {
        const { graph, wrapper, inbox, secret } = yield* setUp(false);
        graph.message("A synthetic question");
        const [conversation] = graph.conversations();
        const call = {
          secret,
          platformConversationId: conversation?.id ?? "",
          text: "A synthetic answer",
          idempotencyKey: "k-1",
          startedAt: yield* DateTime.now,
        };
        wrapper.messagesAged(Duration.days(2));
        const closed = yield* (inbox.messages?.send(call) ?? Effect.die("messages")).pipe(
          Effect.flip,
        );
        assert.strictEqual(closed.reason, "windowClosed");
        assert.deepStrictEqual(wrapper.sent, []);
        wrapper.messagesAged(Duration.zero);
        assert.strictEqual(
          (yield* inbox.messages?.send(call) ?? Effect.die("messages"))._tag,
          "Sent",
        );
        assert.strictEqual(wrapper.sent[0]?.["messaging_type"], "RESPONSE");
      }),
  );
});

// --- Instagram's ways in ------------------------------------------------------

const configId = "987654321";

/** The Graph API as unified login's sign-in reaches it: the code, the system user, `debug_token`, the accounts shared. */
const unifiedGraph = (options: { readonly scopes?: ReadonlyArray<string> } = {}): Handler => {
  const systemToken = "synthetic-system-user-token";
  return (request) => {
    const path = request.path.replace(/^\/v\d+\.\d+/u, "");
    if (path === "/oauth/access_token") {
      return request.query.get("client_secret") === metaAppSecret &&
        request.query.get("code") === "synthetic-unified-code"
        ? { status: 200, body: { access_token: systemToken, token_type: "bearer" } }
        : graphError(400, 100, 36_009);
    }
    const token = (request.headers["authorization"] ?? "").replace(/^Bearer /u, "");
    if (request.query.get("appsecret_proof") !== proofOf(token)) return graphError(400, 100);
    if (path === "/debug_token") {
      return token === `${app.appId}|${metaAppSecret}` &&
        request.query.get("input_token") === systemToken
        ? {
            status: 200,
            body: {
              data: {
                app_id: app.appId,
                is_valid: true,
                scopes: options.scopes ?? ["instagram_basic", "instagram_content_publish"],
              },
            },
          }
        : graphError(400, 190);
    }
    if (token !== systemToken) return graphError(400, 190);
    if (path === "/me") return { status: 200, body: { id: "synthetic-system-user-1" } };
    if (path === "/me/assigned_instagram_accounts") {
      return {
        status: 200,
        body: {
          data: [
            { id: "17841000000000001", username: "syntheticone", name: "Synthetic One" },
            { id: "17841000000000002", name: "No handle" },
          ],
        },
      };
    }
    return graphError(400, 100);
  };
};

const instagramWith = (
  handler: Handler,
  ways: { readonly instagramApp: boolean; readonly configId: string | null },
) =>
  Effect.gen(function* () {
    const http = fakeHttp({ [hosts.facebookGraph]: handler });
    const context = yield* Layer.build(Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes));
    return yield* instagramAdapter({
      metaApp: app,
      instagramApp: ways.instagramApp ? app : null,
      hosts,
      comments: false,
      messages: false,
      configId: ways.configId,
    }).pipe(Effect.provide(context));
  }).pipe(Effect.scoped);

describe("Instagram's ways in", () => {
  it.effect("are offered as the server's settings allow, and taken from the member's choice", () =>
    Effect.gen(function* () {
      const all = yield* instagramWith(unifiedGraph(), { instagramApp: true, configId });
      assert.deepStrictEqual(all.capabilities.logins, [
        "unifiedLogin",
        "instagramLogin",
        "facebookLogin",
      ]);
      const pageOnly = yield* instagramWith(unifiedGraph(), {
        instagramApp: false,
        configId: null,
      });
      assert.deepStrictEqual(pageOnly.capabilities.logins, ["facebookLogin"]);
      if (all.signIn._tag !== "Redirect") return assert.fail("a redirect");
      const unified = yield* all.signIn.start({
        state: "s",
        redirectUri,
        server: null,
        login: "unifiedLogin",
      });
      const params = new URL(unified.url).searchParams;
      assert.deepStrictEqual([params.get("config_id"), params.get("scope")], [configId, null]);
      const throughPage = yield* all.signIn.start({
        state: "s",
        redirectUri,
        server: null,
        login: "facebookLogin",
      });
      assert.isNotNull(new URL(throughPage.url).searchParams.get("scope"));
      const preferred = yield* all.signIn.start({
        state: "s",
        redirectUri,
        server: null,
        login: null,
      });
      assert.strictEqual(new URL(preferred.url).searchParams.get("config_id"), configId);
      const viaInstagram = yield* all.signIn.start({
        state: "s",
        redirectUri,
        server: null,
        login: "instagramLogin",
      });
      assert.strictEqual(new URL(viaInstagram.url).origin, hosts.instagramAuthorize);
    }),
  );

  it.effect(
    "unified login connects each account shared, with the system user's token and its user kept as the grant",
    () =>
      Effect.gen(function* () {
        const adapter = yield* instagramWith(unifiedGraph(), { instagramApp: false, configId });
        if (adapter.signIn._tag !== "Redirect") return assert.fail("a redirect");
        const reached = yield* adapter.signIn.complete({
          code: "synthetic-unified-code",
          redirectUri,
          kept: "",
          server: null,
          login: "unifiedLogin",
        });
        // The account without a username is left out.
        assert.deepStrictEqual(
          reached.map((each) => [
            each.platformAccountId,
            each.handle,
            each.secret.account,
            each.secret.grant,
            each.lifetime._tag,
          ]),
          [
            [
              "17841000000000001",
              "@syntheticone",
              { id: "17841000000000001", server: "unifiedLogin" },
              "synthetic-system-user-1",
              "Lasting",
            ],
          ],
        );
      }),
  );

  it.effect("a configuration that does not grant publishing is refused", () =>
    Effect.gen(function* () {
      const adapter = yield* instagramWith(unifiedGraph({ scopes: ["instagram_basic"] }), {
        instagramApp: false,
        configId,
      });
      if (adapter.signIn._tag !== "Redirect") return assert.fail("a redirect");
      const refused = yield* adapter.signIn
        .complete({
          code: "synthetic-unified-code",
          redirectUri,
          kept: "",
          server: null,
          login: "unifiedLogin",
        })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "SignInRefused" ? refused.reason : refused._tag,
        "denied",
      );
    }),
  );
});
