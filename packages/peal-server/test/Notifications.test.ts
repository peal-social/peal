import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { make as makePlatform } from "@alchemy.run/domain/InMemory";
import type { Internals } from "@alchemy.run/domain/Model";
import type { Addressing } from "peal-domain-access/Invitation/Addressing.middleware";
import type { Room } from "peal-domain-access/Invitation/Room.middleware";
import type { Partnering } from "peal-domain-access/Partner/Partnering.middleware";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { nobodyNamed } from "peal-domain-notifications/Notice/Audience";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { MemoryPostIndex } from "peal-domain-publishing/Post/PostIndex";
import { person, system } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { inMemorySecret } from "../src/Auth/Auth.ts";
import { type Email, Mailer } from "../src/Mail/Mailer.ts";
import { MailDeliveryFailed } from "../src/Mail/MailDeliveryFailed.ts";
import { DigestLinks } from "../src/Notifications/DigestLinks.ts";
import { DigestSources } from "../src/Notifications/DigestSources.ts";
import { NewAccounts, NewAccountsSlot } from "../src/Notifications/NewAccounts.ts";
import { hostNotifications, MemoryNotificationsStores } from "../src/Notifications/NotificationsHost.ts";
import { memoryPeople, type Person } from "../src/Notifications/People.ts";
import { unsubscribe } from "../src/Notifications/Unsubscribe.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { slugOf } from "./accounts.ts";
import { actingAs, apart } from "./support.ts";

// The notifications model end to end, through its Apis, hosted over
// Domain.InMemory with the server's implementations of its systems: the
// access model's members (hosted by the server in memory), Better Auth's
// people (a fixed list), the mail transport (one that records), and the
// digest's sources (a fake week). Synthetic ids, names and addresses only.

const ws = WorkspaceId.make("ws-notifications");
const owner = UserId.make("u-notify-owner");
const editor = UserId.make("u-notify-editor");
const banned = UserId.make("u-notify-banned");
const newcomer = UserId.make("u-notify-newcomer");

const someone = (name: string, over: Partial<Person> = {}): Person => ({
  email: `${name}@peal.example`,
  name,
  locale: "en",
  confirmed: true,
  banned: false,
  twoFactor: false,
  ...over,
});
const people = memoryPeople({
  [owner]: someone("owner"),
  [editor]: someone("editor", { locale: "fr" }),
  [banned]: someone("banned", { banned: true }),
  [newcomer]: someone("newcomer", { confirmed: false }),
});

/**
 * The transport: keeps what it is given, refusing for now while `refuse`
 * holds. An email reaches it only after a real promise (its render), which
 * the test clock does not wait for: a test reads what was sent through
 * `sentAtLeast`, once that many emails are there.
 */
const recording = Effect.gen(function* () {
  const sent = yield* SubscriptionRef.make<ReadonlyArray<Email>>([]);
  const refuse = yield* Ref.make(false);
  const refusals = yield* SubscriptionRef.make(0);
  return { sent, refuse, refusals };
});
type Recording = Effect.Success<typeof recording>;
/** The emails sent, once there are at least `count`: nothing left to move on the clock, only the transport to reach. */
const sentAtLeast = (recorded: Recording, count: number) =>
  SubscriptionRef.changes(recorded.sent).pipe(
    Stream.filter((all) => all.length >= count),
    Stream.runHead,
    Effect.map(Option.getOrElse((): ReadonlyArray<Email> => [])),
  );
/** Once the transport has refused at least `count` emails, which, like a send, comes after a real promise. */
const refusedAtLeast = (recorded: Recording, count: number) =>
  SubscriptionRef.changes(recorded.refusals).pipe(
    Stream.filter((refused) => refused >= count),
    Stream.runHead,
    Effect.asVoid,
  );
const transport = (recorded: Recording) =>
  Layer.succeed(
    Mailer,
    Mailer.of({
      send: (email) =>
        Effect.flatMap(Ref.get(recorded.refuse), (refused) =>
          refused
            ? SubscriptionRef.update(recorded.refusals, (count) => count + 1).pipe(
                Effect.andThen(Effect.fail(new MailDeliveryFailed({ cause: "synthetic refusal", retryable: true }))),
              )
            : SubscriptionRef.update(recorded.sent, (all) => [...all, email]),
        ),
    }),
  );

/** A week with news in the workspace, whatever is asked. */
const digest = Layer.succeed(
  DigestSources,
  DigestSources.of({
    workspacesOf: () => Effect.succeed([ws]),
    weekOf: () =>
      Effect.succeed({
        counts: { wentOut: 3, failed: 1, unconfirmed: 0, scheduled: 2, awaitingApproval: 1 },
        wentOut: [],
        planned: [],
      }),
    engagementOf: () => Effect.succeed(Option.none()),
  }),
);

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PUBLIC_URL: "https://app.peal.example",
    PEAL_MAIL_WELCOME_SIGNER: "Synthetic Signer",
    // A public address signs its links with a secret of its own.
    BETTER_AUTH_SECRET: "synthetic-better-auth-secret-for-tests",
  }),
);

/** What a model's host gives, kept apart so each Api's client is built over its own model. */
type AccessServices = Internals | Audited | Room | Addressing | Partnering;
type NotificationsServices = Internals | Audited;
class AccessHost extends Context.Service<AccessHost, Context.Context<AccessServices>>()("test/AccessHost") {}
class NotificationsHost extends Context.Service<NotificationsHost, Context.Context<NotificationsServices>>()(
  "test/NotificationsHost",
) {}

/**
 * `Domain.InMemory` on the test's clock: its deadlines fire when the test
 * moves the clock (`advance`), and its commands are stamped with that time.
 */
const platformOnTestClock = Layer.unwrap(
  Effect.clockWith((clock) => Effect.succeed(makePlatform({ now: () => clock.currentTimeMillisUnsafe() }).layer)),
);

/** When every test starts: a Monday morning, UTC. */
const start = Date.parse("2026-11-30T09:00:00Z");

const world = (recorded: Recording) => {
  const server = pealInMemory();
  // The server, built apart: it hosts notifications too, and the test's own
  // host (on the test clock, with its people and transport) shares none of it.
  const peal = {
    clients: apart(
      Layer.mergeAll(
        server.clients,
        Layer.effect(AccessHost, Effect.context<AccessServices>()).pipe(Layer.provide(server.access)),
      ),
    ),
  };
  const member = Layer.mergeAll(
    actingAs(system("notifications-test")),
    Layer.succeed(Audited, (effect) => effect),
  );
  const host = hostNotifications({
    shared: Layer.mergeAll(platformOnTestClock, MemoryNotificationsStores, MemoryPostIndex),
    member,
    access: peal.clients,
    socialAccounts: peal.clients,
    people,
    mail: transport(recorded),
    newAccounts: NewAccountsSlot,
    secret: inMemorySecret,
    digest,
  });
  return Layer.mergeAll(
    peal.clients,
    host.clients,
    host.routes,
    // Each Api's client in process, built over its own model's host: two
    // models in one context would leave the Api reading the last one's.
    Layer.effect(NotificationsHost, Effect.context<NotificationsServices>()).pipe(Layer.provide(host.notifications)),
  ).pipe(
    Layer.provideMerge(NewAccountsSlot),
    Layer.provide(settings),
  );
};

/** A person in their own session. */
const sessionOf = (userId: UserId) => actingAs(person(userId, { _tag: "Session", secondFactor: false }));

/** The person's notifications Api, in process, over the notifications model's host alone. */
const asPerson = (userId: UserId) =>
  Effect.gen(function* () {
    const host = yield* NotificationsHost;
    const protocol = yield* Layer.build(Domain.protocolInProcess(NotificationsApi)).pipe(
      Effect.provide(sessionOf(userId)),
      Effect.provide(host),
    );
    return yield* Effect.provide(NotificationsApi.client, protocol);
  });

/** The person's access Api, in process, over the access model's host alone. */
const asFounder = (userId: UserId) =>
  Effect.gen(function* () {
    const host = yield* AccessHost;
    const protocol = yield* Layer.build(Domain.protocolInProcess(AccessApi)).pipe(
      Effect.provide(sessionOf(userId)),
      Effect.provide(host),
    );
    return yield* Effect.provide(AccessApi.client, protocol);
  });

/** A workspace with its owner, an editor and a banned editor. */
const setUp = Effect.gen(function* () {
  const founder = yield* asFounder(owner);
  yield* founder.CreateWorkspace({ workspaceId: ws, name: "Synthetic Studio", slug: slugOf(ws) }, { consistency: "strong" });
  const access = yield* AccessInternalApi.Client;
  yield* access.AddMember({ workspaceId: ws, userId: editor, role: "editor" }, { consistency: "strong" });
  yield* access.AddMember({ workspaceId: ws, userId: banned, role: "editor" }, { consistency: "strong" });
});

/** Lets the in-memory platform's deadlines, policies and projections run. */
const settle = Effect.gen(function* () {
  // The projections write in batches a second apart, on the test clock.
  for (let second = 0; second < 5; second++) {
    for (let i = 0; i < 50; i++) yield* Effect.yieldNow;
    yield* TestClock.adjust("1 second");
  }
  for (let i = 0; i < 50; i++) yield* Effect.yieldNow;
});
const advance = (duration: Parameters<typeof TestClock.adjust>[0]) =>
  Effect.andThen(TestClock.adjust(duration), settle);

const failed = (n: number) => ({
  _tag: "PostFailed" as const,
  postId: PostId.make(`post-notify-${n}`),
  socialAccountId: SocialAccountId.make("sa-notify"),
  reason: "contentRejected" as const,
});
const issue = (n: number, author: UserId | null = owner) =>
  Effect.gen(function* () {
    const notifications = yield* NotificationsInternalApi.Client;
    const noticeId = NoticeId.make(`publishing:settled:target-notify-${n}:1`);
    yield* notifications.IssueNotice(
      { noticeId, workspaceId: ws, kind: failed(n), audience: { ...nobodyNamed, author } },
      { commandId: noticeId },
    );
    return noticeId;
  });

describe("notifications, hosted", () => {
  it.effect("tells a notice to its author in the app, then by email once its window closes, in one email", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(start);
      const recorded = yield* recording;
      yield* Effect.gen(function* () {
        yield* setUp;
        const first = yield* issue(1);
        yield* issue(1).pipe(Effect.asVoid);
        const second = yield* issue(2);
        yield* settle;
        const mine = yield* asPerson(owner);
        const listed = yield* mine.List({ userId: owner }, {});
        assert.deepStrictEqual(listed.entries.map((row) => row.noticeId), [second, first]);
        assert.deepStrictEqual(yield* mine.Unread({ userId: owner }), { count: 2 });
        assert.deepStrictEqual(yield* SubscriptionRef.get(recorded.sent), []);
        yield* advance("5 minutes");
        const sent = yield* sentAtLeast(recorded, 2);
        assert.deepStrictEqual(sent.map((email) => email.to), ["owner@peal.example", "owner@peal.example"]);
        assert.match(sent[0]?.html ?? "", /Synthetic Studio/u);
        assert.match(sent[0]?.text ?? "", /https:\/\/app\.peal\.example\/ws-notifications\/posts\/post-notify-/u);
        yield* mine.MarkRead({ userId: owner, noticeId: first });
        yield* settle;
        assert.deepStrictEqual(yield* mine.Unread({ userId: owner }), { count: 1 });
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );

  it.effect("asks the access model who may read: a banned member and a stranger hear nothing", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(start);
      const recorded = yield* recording;
      yield* Effect.gen(function* () {
        yield* setUp;
        // Nobody named: a failed post without an author goes to those who may schedule posts.
        yield* issue(3, null);
        yield* settle;
        const counts = yield* Effect.forEach([owner, editor, banned], (userId) =>
          Effect.flatMap(asPerson(userId), (client) => client.Unread({ userId })),
        );
        assert.deepStrictEqual(counts.map((count) => count.count), [1, 1, 0]);
        yield* advance("5 minutes");
        const sent = yield* sentAtLeast(recorded, 2);
        assert.deepStrictEqual(sent.map((email) => email.to).toSorted(), ["editor@peal.example", "owner@peal.example"]);
        // The editor reads French.
        assert.match(sent.find((email) => email.to === "editor@peal.example")?.text ?? "", /app\.peal\.example\/fr\//u);
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );

  it.effect("retries an email the transport refuses for now, under the same key", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(start);
      const recorded = yield* recording;
      yield* Effect.gen(function* () {
        yield* setUp;
        yield* Ref.set(recorded.refuse, true);
        yield* issue(4);
        yield* settle;
        yield* advance("5 minutes");
        // The refusal comes after the email's render, a real promise: wait for it, and let the email
        // put off its next try, before the clock moves on, or that try falls due past the last move.
        yield* refusedAtLeast(recorded, 1);
        yield* settle;
        assert.deepStrictEqual(yield* SubscriptionRef.get(recorded.sent), []);
        yield* Ref.set(recorded.refuse, false);
        yield* advance("1 minute");
        const sent = yield* sentAtLeast(recorded, 1);
        assert.strictEqual(sent.length, 1);
        assert.match(sent[0]?.idempotencyKey ?? "", /^notices:u-notify-owner#1:[0-9a-z]+#0$/u);
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );

  it.effect("sends the weekly digest with its one-click unsubscribe, which turns it off", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(start);
      const recorded = yield* recording;
      yield* Effect.gen(function* () {
        yield* setUp;
        const mine = yield* asPerson(owner);
        yield* mine.ChoosePreferences({ userId: owner, email: { weeklyDigest: true } });
        yield* settle;
        yield* advance("8 days");
        const sent = yield* sentAtLeast(recorded, 2);
        // Turned on this Monday before the owner's minute: last week's goes today, then this week's next Monday.
        assert.deepStrictEqual(
          sent.map((one) => one.idempotencyKey),
          [`weekly-digest:${owner}:2026-11-23`, `weekly-digest:${owner}:2026-11-30`],
        );
        const email = sent[1];
        assert.isDefined(email);
        assert.strictEqual(email?.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
        const link = /<https:\/\/app\.peal\.example\/api\/notifications\/weekly-digest\/unsubscribe\/([^>]+)>/u.exec(
          email?.headers?.["List-Unsubscribe"] ?? "",
        );
        assert.isNotNull(link);
        const token = link?.[1] ?? "";
        assert.isFalse(yield* unsubscribe(`${token}x`));
        assert.isTrue(yield* unsubscribe(token));
        yield* settle;
        assert.isFalse((yield* mine.Choices.get(owner))?.email.weeklyDigest ?? true);
        assert.match(email?.idempotencyKey ?? "", new RegExp(`^weekly-digest:${owner}:`, "u"));
        // Turned on again, the old link stops nothing.
        yield* mine.ChoosePreferences({ userId: owner, email: { weeklyDigest: true } });
        assert.isTrue(yield* unsubscribe(token));
        yield* settle;
        assert.isTrue((yield* mine.Choices.get(owner))?.email.weeklyDigest ?? false);
        const links = yield* DigestLinks;
        assert.isTrue(Option.isSome(yield* links.read(token)));
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );

  it.effect("welcomes a new account once its address is confirmed, signed, from sign-in's hook", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(start);
      const recorded = yield* recording;
      yield* Effect.gen(function* () {
        const hook = yield* NewAccounts;
        yield* hook.created(owner);
        yield* hook.created(owner);
        yield* settle;
        yield* advance("5 minutes");
        const sent = yield* sentAtLeast(recorded, 1);
        assert.deepStrictEqual(sent.map((email) => [email.to, email.idempotencyKey]), [["owner@peal.example", `welcome:${owner}`]]);
        assert.match(sent[0]?.text ?? "", /Synthetic Signer/u);
        // Not confirmed: no welcome yet.
        yield* hook.created(newcomer);
        yield* settle;
        yield* advance("5 minutes");
        assert.strictEqual((yield* SubscriptionRef.get(recorded.sent)).length, 1);
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );

  it.effect("keeps a notice 180 days, then lists it no more and never tells it again", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(start);
      const recorded = yield* recording;
      yield* Effect.gen(function* () {
        yield* setUp;
        yield* issue(5);
        yield* settle;
        const mine = yield* asPerson(owner);
        assert.deepStrictEqual(yield* mine.Unread({ userId: owner }), { count: 1 });
        yield* advance("180 days");
        assert.deepStrictEqual(yield* mine.Unread({ userId: owner }), { count: 0 });
        assert.deepStrictEqual((yield* mine.List({ userId: owner }, {})).entries, []);
        yield* issue(5);
        yield* settle;
        assert.deepStrictEqual(yield* mine.Unread({ userId: owner }), { count: 0 });
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );
});
