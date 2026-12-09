import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Week } from "peal-domain-notifications/Digest/Week";
import { EmailId } from "peal-domain-notifications/Email/Email.id";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { Mailer as NotificationsMailer } from "peal-domain-notifications/Systems/Mailer.external";
import { PartlySent } from "peal-domain-notifications/Systems/PartlySent.rejection";
import { MemoryPostIndex, PostIndex } from "peal-domain-publishing/Post/PostIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { inMemorySecret } from "../src/Auth/Auth.ts";
import { MailDeliveryFailed } from "../src/Mail/MailDeliveryFailed.ts";
import { Mailer } from "../src/Mail/Mailer.ts";
import { AppLinks } from "../src/Notifications/AppLinks.ts";
import { DigestLinks, DigestLinksLive } from "../src/Notifications/DigestLinks.ts";
import { weekFromIndex } from "../src/Notifications/DigestSources.ts";
import { DigestSources } from "../src/Notifications/DigestSources.ts";
import { AccountNames, NotificationsMailerLive, rangeOf } from "../src/Notifications/MailerLive.ts";
import { Workforce } from "../src/Notifications/MembersLive.ts";
import { eventOf, pageOf } from "../src/Notifications/NoticeEvents.ts";
import { People, personOf } from "../src/Notifications/People.ts";

// The notifications' server pieces on their own. Synthetic ids only.

const ana = UserId.make("u-ports-ana");
const ws = WorkspaceId.make("ws-ports");

describe("the digest's unsubscribe links", () => {
  const links = (secret: string) =>
    DigestLinksLive(inMemorySecret).pipe(
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ BETTER_AUTH_SECRET: secret })),
      ),
    );

  it.effect("read back the person and the generation they were signed for, and nothing else", () =>
    Effect.gen(function* () {
      const digest = yield* DigestLinks;
      const token = yield* digest.tokenOf(ana, 3);
      assert.match(token, /^u-ports-ana\.3\.[A-Za-z0-9_-]+$/u);
      assert.deepStrictEqual(
        yield* digest.read(token),
        Option.some({ userId: ana, generation: 3 }),
      );
      assert.isTrue(Option.isNone(yield* digest.read(token.replace(".3.", ".4."))));
      assert.isTrue(Option.isNone(yield* digest.read(`${token}x`)));
      assert.isTrue(Option.isNone(yield* digest.read("nothing")));
    }).pipe(Effect.provide(links("synthetic-secret-one"))),
  );

  it.effect("are revoked when the server's secret changes", () =>
    Effect.gen(function* () {
      const signedWith = (secret: string) =>
        Effect.gen(function* () {
          const digest = yield* DigestLinks;
          return digest;
        }).pipe(Effect.provide(links(secret)));
      const token = yield* Effect.flatMap(signedWith("synthetic-secret-one"), (digest) =>
        digest.tokenOf(ana, 1),
      );
      const read = yield* Effect.flatMap(signedWith("synthetic-secret-two"), (digest) =>
        digest.read(token),
      );
      assert.isTrue(Option.isNone(read));
    }),
  );
});

describe("a person, from Better Auth's user row", () => {
  it("is read with its language, confirmation, ban and second step, and nothing for anything else", () => {
    const row = {
      email: "ana@peal.example",
      name: "Ana",
      emailVerified: true,
      banned: null,
      twoFactorEnabled: true,
      locale: "fr",
    };
    assert.deepStrictEqual(
      personOf(row),
      Option.some({
        email: "ana@peal.example",
        name: "Ana",
        locale: "fr",
        confirmed: true,
        banned: false,
        twoFactor: true,
      }),
    );
    assert.deepStrictEqual(
      Option.map(personOf({ ...row, locale: undefined, banned: true }), (p) => [
        p.locale,
        p.banned,
      ]),
      Option.some(["en", true]),
    );
    assert.isTrue(Option.isNone(personOf({ name: "No address" })));
  });
});

describe("a notice's email", () => {
  const postId = PostId.make("post-ports");
  const socialAccountId = SocialAccountId.make("sa-ports");
  const named = () => Option.some({ handle: "@synthetic", platform: "mastodon" });

  it("goes back to the templates' names for the renamed kinds", () => {
    const rejected: Kind = { _tag: "PostRejected", postId, by: "visitor" };
    assert.strictEqual(Option.getOrThrow(eventOf(rejected, named))._tag, "PostChangesRequested");
    const reconnect: Kind = { _tag: "SocialAccountReconnectRequired", socialAccountId };
    assert.deepStrictEqual(Option.getOrThrow(eventOf(reconnect, named)), {
      _tag: "ChannelReconnectRequired",
      channel: { handle: "@synthetic", platform: "mastodon" },
    });
    const cap: Kind = {
      _tag: "SpendCapUsed",
      group: "x",
      cap: 100,
      percent: 80,
      resetsAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
    };
    assert.strictEqual(Option.getOrThrow(eventOf(cap, named))._tag, "XSpendCeiling");
  });

  it("leaves out what the templates have no words for", () => {
    const assistantCap: Kind = {
      _tag: "SpendCapUsed",
      group: "assistant",
      cap: 100,
      percent: 100,
      resetsAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
    };
    const posts: Kind = {
      _tag: "AllowanceReached",
      meter: "posts",
      allowed: 30,
      resetsAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
    };
    assert.isTrue(Option.isNone(eventOf(assistantCap, named)));
    assert.isTrue(Option.isNone(eventOf(posts, named)));
  });

  it("names a webhook endpoint by its host, else its id, never its address, and opens the page of what it tells", () => {
    const named_: Kind = {
      _tag: "WebhookDeliveriesFailing",
      endpointId: "we-ports",
      host: "receiver.example",
    };
    assert.deepStrictEqual(Option.getOrThrow(eventOf(named_, named)), {
      _tag: "WebhookDeliveriesFailing",
      endpointId: "we-ports",
      host: "receiver.example",
    });
    const disabled: Kind = {
      _tag: "WebhookEndpointDisabled",
      endpointId: "we-ports",
      reason: "gone",
    };
    assert.deepStrictEqual(Option.getOrThrow(eventOf(disabled, named)), {
      _tag: "WebhookEndpointDisabled",
      endpointId: "we-ports",
      host: "we-ports",
      reason: "gone",
    });
    assert.strictEqual(pageOf(disabled, ws), "/ws-ports/settings/webhooks");
    assert.strictEqual(
      pageOf({ _tag: "PostPublished", postId, socialAccountId: null }, ws),
      "/ws-ports/posts/post-ports",
    );
    // A thread's id is its post's target (`<postId>/<socialAccountId>`): one path segment, in base64url, as the web app reads it.
    const comments: Kind = {
      _tag: "CommentsReceived",
      postId,
      threadId: "post-ports/acc_ports",
      count: 1,
    };
    assert.strictEqual(pageOf(comments, ws), "/ws-ports/inbox/cG9zdC1wb3J0cy9hY2NfcG9ydHM");
  });
});

describe("an email of several notices", () => {
  const noticeOf = (n: number) => NoticeId.make(`publishing:settled:target-ports-${n}:1`);
  const told = (n: number) => ({
    noticeId: noticeOf(n),
    workspaceId: ws,
    kind: {
      _tag: "PostPublished" as const,
      postId: PostId.make(`post-ports-${n}`),
      socialAccountId: null,
    },
  });
  // A transport that takes the first `takes` emails, then refuses for now; what it took, by key.
  const mailerTaking = (takes: number, taken: Array<string>) =>
    Layer.succeed(
      Mailer,
      Mailer.of({
        send: (email) =>
          taken.length < takes
            ? Effect.sync(() => void taken.push(email.idempotencyKey ?? ""))
            : Effect.fail(MailDeliveryFailed.make({ cause: "synthetic outage", retryable: true })),
      }),
    );
  const sendAll = (takes: number, taken: Array<string>) =>
    Effect.gen(function* () {
      const mailer = yield* NotificationsMailer;
      return yield* mailer.notices({
        emailId: EmailId.make(`${ana}#1`),
        userId: ana,
        locale: "en",
        notices: [told(1), told(2), told(3)],
        idempotencyKey: "notices:synthetic",
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          RuntimeContext.phantom,
          NotificationsMailerLive.pipe(
            Layer.provide(
              Layer.mergeAll(
                mailerTaking(takes, taken),
                Layer.succeed(
                  People,
                  People.of({
                    find: () =>
                      Effect.succeedSome({
                        email: "ana@peal.example",
                        name: "Ana",
                        locale: "en",
                        confirmed: true,
                        banned: false,
                        twoFactor: false,
                      }),
                  }),
                ),
                Layer.succeed(
                  Workforce,
                  Workforce.of({
                    name: () => Effect.succeedSome("Ports"),
                    acting: () => Effect.succeed([]),
                    one: () => Effect.succeedNone,
                  }),
                ),
                Layer.succeed(
                  AppLinks,
                  AppLinks.of({
                    page: (path) => `https://app.peal.example${path}`,
                    api: (path) => `https://app.peal.example${path}`,
                    assets: "https://app.peal.example/email",
                  }),
                ),
                Layer.succeed(
                  DigestLinks,
                  DigestLinks.of({
                    tokenOf: () => Effect.succeed("token"),
                    read: () => Effect.succeedNone,
                  }),
                ),
                Layer.succeed(
                  DigestSources,
                  DigestSources.of({
                    workspacesOf: () => Effect.succeed([]),
                    weekOf: () => Effect.die("unused"),
                    engagementOf: () => Effect.succeedNone,
                  }),
                ),
                Layer.succeed(
                  AccountNames,
                  AccountNames.of({ names: () => Effect.succeed(() => Option.none()) }),
                ),
              ),
            ),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
          ),
        ),
      ),
    );

  it.effect(
    "refused for now after some went, names those that went, so no later try sends them again",
    () =>
      Effect.gen(function* () {
        const taken: Array<string> = [];
        const answer = yield* Effect.flip(sendAll(2, taken));
        assert.deepStrictEqual(answer, PartlySent.make({ sent: [noticeOf(1), noticeOf(2)] }));
        assert.deepStrictEqual(taken, ["notices:synthetic#0", "notices:synthetic#1"]);
      }),
  );

  it.effect("refused for now before any went, is refused for now", () =>
    Effect.gen(function* () {
      const answer = yield* Effect.flip(sendAll(0, []));
      assert.strictEqual(answer._tag, "Deferred");
    }),
  );

  it.effect("sends the welcome email from PEAL_MAIL_WELCOME_FROM when configured", () =>
    Effect.gen(function* () {
      const sent: Array<{ readonly from?: string; readonly to: string }> = [];
      const recording = Layer.succeed(
        Mailer,
        Mailer.of({ send: (email) => Effect.sync(() => void sent.push(email)) }),
      );
      yield* Effect.gen(function* () {
        const mailer = yield* NotificationsMailer;
        yield* mailer.welcome({
          userId: ana,
          locale: "en",
          idempotencyKey: "welcome:synthetic",
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            RuntimeContext.phantom,
            NotificationsMailerLive.pipe(
              Layer.provide(
                Layer.mergeAll(
                  recording,
                  Layer.succeed(
                    People,
                    People.of({
                      find: () =>
                        Effect.succeedSome({
                          email: "ana@peal.example",
                          name: "Ana",
                          locale: "en",
                          confirmed: true,
                          banned: false,
                          twoFactor: false,
                        }),
                    }),
                  ),
                  Layer.succeed(
                    Workforce,
                    Workforce.of({
                      name: () => Effect.succeedSome("Ports"),
                      acting: () => Effect.succeed([]),
                      one: () => Effect.succeedNone,
                    }),
                  ),
                  Layer.succeed(
                    AppLinks,
                    AppLinks.of({
                      page: (path) => `https://app.peal.example${path}`,
                      api: (path) => `https://app.peal.example${path}`,
                      assets: "https://app.peal.example/email",
                    }),
                  ),
                  Layer.succeed(
                    DigestLinks,
                    DigestLinks.of({
                      tokenOf: () => Effect.succeed("token"),
                      read: () => Effect.succeedNone,
                    }),
                  ),
                  Layer.succeed(
                    DigestSources,
                    DigestSources.of({
                      workspacesOf: () => Effect.succeed([]),
                      weekOf: () => Effect.die("unused"),
                      engagementOf: () => Effect.succeedNone,
                    }),
                  ),
                  Layer.succeed(
                    AccountNames,
                    AccountNames.of({ names: () => Effect.succeed(() => Option.none()) }),
                  ),
                ),
              ),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({
                    PEAL_MAIL_WELCOME_SIGNER: "Ada",
                    PEAL_MAIL_WELCOME_FROM: "Ada from Peal <ada@peal.example>",
                  }),
                ),
              ),
            ),
          ),
        ),
      );
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0]?.from, "Ada from Peal <ada@peal.example>");
      assert.strictEqual(sent[0]?.to, "ana@peal.example");
    }),
  );
});

describe("the digest's week, from publishing's index", () => {
  it.effect(
    "counts the week's finished posts by how they ended, and the week after's planned ones",
    () =>
      Effect.gen(function* () {
        const index = yield* PostIndex;
        const range = rangeOf(Week.make("2026-11-23"));
        const at = (iso: string) => DateTime.makeUnsafe(iso);
        let n = 0;
        const put = (
          status: "finished" | "scheduled" | "pendingApproval" | "draft",
          result: "published" | "failed" | "unconfirmed" | null,
          when: string,
        ) =>
          index.insert(
            {
              postId: PostId.make(`post-week-${n++}`),
              workspaceId: ws,
              status,
              result,
              scheduledAt: at(when),
              createdAt: at("2026-11-01T00:00:00Z"),
              socialAccountIds: [],
              tagIds: [],
              queueId: null,
            },
            [],
          );
        yield* put("finished", "published", "2026-11-24T10:00:00Z");
        yield* put("finished", "published", "2026-11-29T23:59:00Z");
        yield* put("finished", "failed", "2026-11-25T10:00:00Z");
        yield* put("finished", "unconfirmed", "2026-11-26T10:00:00Z");
        yield* put("finished", "published", "2026-11-22T10:00:00Z");
        yield* put("scheduled", null, "2026-12-02T10:00:00Z");
        yield* put("scheduled", null, "2026-12-09T10:00:00Z");
        yield* put("pendingApproval", null, "2026-12-03T10:00:00Z");
        yield* put("draft", null, "2026-12-03T10:00:00Z");
        const figures = yield* weekFromIndex(index)(ws, range);
        assert.deepStrictEqual(figures.counts, {
          wentOut: 2,
          failed: 1,
          unconfirmed: 1,
          scheduled: 1,
          awaitingApproval: 1,
        });
      }).pipe(Effect.provide(MemoryPostIndex)),
  );
});
