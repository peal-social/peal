import * as Domain from "@alchemy.run/domain";
import { type Control, make as makePlatform } from "@alchemy.run/domain/InMemory";
import type { Internals } from "@alchemy.run/domain/Model";
import { Platform } from "@alchemy.run/domain/Platform";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import type { Addressing } from "peal-domain-access/Invitation/Addressing.middleware";
import type { Room } from "peal-domain-access/Invitation/Room.middleware";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import type { Partnering } from "peal-domain-access/Partner/Partnering.middleware";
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
import { inMemorySecret } from "../src/Auth/Auth.ts";
import { MailDeliveryFailed } from "../src/Mail/MailDeliveryFailed.ts";
import { type Email, Mailer } from "../src/Mail/Mailer.ts";
import { DigestLinks } from "../src/Notifications/DigestLinks.ts";
import { DigestSources } from "../src/Notifications/DigestSources.ts";
import { NewAccounts, NewAccountsSlot } from "../src/Notifications/NewAccounts.ts";
import {
  hostNotifications,
  MemoryNotificationsStores,
} from "../src/Notifications/NotificationsHost.ts";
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
const transport = (recorded: Recording) =>
  Layer.succeed(
    Mailer,
    Mailer.of({
      send: (email) =>
        Effect.flatMap(Ref.get(recorded.refuse), (refused) =>
          refused
            ? SubscriptionRef.update(recorded.refusals, (count) => count + 1).pipe(
                Effect.andThen(
                  Effect.fail(
                    MailDeliveryFailed.make({ cause: "synthetic refusal", retryable: true }),
                  ),
                ),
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
    engagementOf: () => Effect.succeedNone,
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
class AccessHost extends Context.Service<AccessHost, Context.Context<AccessServices>>()(
  "test/AccessHost",
) {}
class NotificationsHost extends Context.Service<
  NotificationsHost,
  Context.Context<NotificationsServices>
>()("test/NotificationsHost") {}

/** The notifications platform's control: whether every run is done or waits. */
class PlatformControl extends Context.Service<PlatformControl, Control>()("test/PlatformControl") {}

/**
 * `Domain.InMemory` on the test's clock: its deadlines fire when the test
 * moves the clock (`advance`), and its commands are stamped with that time.
 * Its control tells the test when the platform is idle (`quiet`).
 */
const platformOnTestClock = Layer.unwrap(
  Effect.clockWith((clock) => {
    const platform = makePlatform({ now: () => clock.currentTimeMillisUnsafe() });
    return Effect.succeed(
      Layer.merge(platform.layer, Layer.succeed(PlatformControl, platform.control)),
    );
  }),
);

/** When every test starts: a Monday morning, UTC. */
const start = Date.parse("2026-11-30T09:00:00Z");

const world = (recorded: Recording, platform = platformOnTestClock) => {
  const server = pealInMemory();
  // The server, built apart: it hosts notifications too, and the test's own
  // host (on the test clock, with its people and transport) shares none of it.
  const peal = {
    clients: apart(
      Layer.mergeAll(
        server.clients,
        Layer.effect(AccessHost, Effect.context<AccessServices>()).pipe(
          Layer.provide(server.access),
        ),
      ),
    ),
  };
  const member = Layer.mergeAll(
    actingAs(system("notifications-test")),
    Layer.succeed(Audited, (effect) => effect),
  );
  const host = hostNotifications({
    shared: Layer.mergeAll(platform, MemoryNotificationsStores, MemoryPostIndex),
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
    // The same Layer as the host's: one platform, built once, whose control the test reads.
    platform,
    // Each Api's client in process, built over its own model's host: two
    // models in one context would leave the Api reading the last one's.
    Layer.effect(NotificationsHost, Effect.context<NotificationsServices>()).pipe(
      Layer.provide(host.notifications),
    ),
  ).pipe(Layer.provideMerge(NewAccountsSlot), Layer.provide(settings));
};

type ObservedWelcomeCommands = {
  readonly sent: Array<{
    readonly aggregate: string;
    readonly id: string;
    readonly commandId: string;
  }>;
  readonly scheduled: Array<{
    readonly aggregate: string;
    readonly id: string;
    readonly name: string;
  }>;
};

/**
 * Wraps the in-memory platform with DurableObjects' legacy-timer guard
 * (`armed === undefined && executed(name)` returns early without arming a
 * timer), so a `schedule` whose name collides with an already-committed
 * command receipt on the same aggregate silently drops its timer.
 */
const platformWithDurableObjectScheduleGuard = (observed: ObservedWelcomeCommands) =>
  Layer.unwrap(
    Effect.clockWith((clock) => {
      const inner = makePlatform({ now: () => clock.currentTimeMillisUnsafe() });
      const guarded = Layer.effect(
        Platform,
        Effect.gen(function* () {
          const platform = yield* Platform;

          const receipts = new Set<string>();
          const armed = new Map<string, { readonly commandId: string; readonly at: number }>();
          return Platform.of({
            ...platform,
            model: (hosted) =>
              Effect.map(platform.model(hosted), (modelHost) => ({
                ...modelHost,
                aggregate: (aggregate, kit) =>
                  Effect.map(modelHost.aggregate(aggregate, kit), (store) => ({
                    ...store,
                    send: (id, command, meta) =>
                      Effect.tap(store.send(id, command, meta), (result) =>
                        Effect.sync(() => {
                          observed.sent.push({
                            aggregate: aggregate.aggregateName,
                            id,
                            commandId: meta.commandId,
                          });
                          if (result._tag === "Accepted") {
                            receipts.add(`${aggregate.aggregateName}/${id}/${meta.commandId}`);
                          }
                        }),
                      ),
                    schedule: (id, name, command, meta, due) =>
                      Effect.suspend(() => {
                        observed.scheduled.push({ aggregate: aggregate.aggregateName, id, name });
                        const key = `${aggregate.aggregateName}/${id}/${name}`;
                        const existing = armed.get(key);
                        if (existing?.commandId === meta.commandId) {
                          return Effect.succeed(existing.at);
                        }
                        if (existing === undefined && receipts.has(key)) {
                          const at = clock.currentTimeMillisUnsafe();
                          armed.set(key, { commandId: meta.commandId, at });
                          return Effect.succeed(at);
                        }
                        return Effect.tap(store.schedule(id, name, command, meta, due), (at) =>
                          Effect.sync(() => {
                            armed.set(key, { commandId: meta.commandId, at });
                          }),
                        );
                      }),
                  })),
              })),
          });
        }),
      ).pipe(Layer.provide(inner.layer));
      return Effect.succeed(
        Layer.mergeAll(inner.layer, guarded, Layer.succeed(PlatformControl, inner.control)),
      );
    }),
  );

/** A person in their own session. */
const sessionOf = (userId: UserId) =>
  actingAs(person(userId, { _tag: "Session", secondFactor: false }));

/** The person's notifications Api, in process, over the notifications model's host alone. */
const asPerson = (userId: UserId) =>
  Effect.gen(function* () {
    const host = yield* NotificationsHost;
    const protocol = yield* NotificationsApi.pipe(
      Domain.protocolInProcess,
      Layer.build,
      Effect.provide(sessionOf(userId)),
      Effect.provide(host),
    );
    return yield* Effect.provide(NotificationsApi.client, protocol);
  });

/** The person's access Api, in process, over the access model's host alone. */
const asFounder = (userId: UserId) =>
  Effect.gen(function* () {
    const host = yield* AccessHost;
    const protocol = yield* AccessApi.pipe(
      Domain.protocolInProcess,
      Layer.build,
      Effect.provide(sessionOf(userId)),
      Effect.provide(host),
    );
    return yield* Effect.provide(AccessApi.client, protocol);
  });

/** A workspace with its owner, an editor and a banned editor. */
const setUp = Effect.gen(function* () {
  const founder = yield* asFounder(owner);
  yield* founder.CreateWorkspace(
    { workspaceId: ws, name: "Synthetic Studio", slug: slugOf(ws) },
    { consistency: "strong" },
  );
  const access = yield* AccessInternalApi.Client;
  yield* access.AddMember(
    { workspaceId: ws, userId: editor, role: "editor" },
    { consistency: "strong" },
  );
  yield* access.AddMember(
    { workspaceId: ws, userId: banned, role: "editor" },
    { consistency: "strong" },
  );
});

/**
 * Until the notifications platform is idle: nothing queued, and every run
 * (a policy, a saga's try) done or put off. A run waits on real promises
 * (an email's render), which no count of yields is sure to outlast on a
 * busy machine, and on the test clock (a read that waits for a projection's
 * batch, a second later). So the test asks the platform, a real
 * millisecond apart, and moves the clock a second whenever it stays busy
 * for a while, which only a wait on the clock needs. Once idle, every
 * deadline a run set (an email's window, a saga's next try) is on the
 * clock the test moves next.
 */
const quiet = Effect.gen(function* () {
  const control = yield* PlatformControl;
  for (let look = 1; !(yield* control.idle); look++) {
    if (look % 20 === 0) yield* TestClock.adjust("1 second");
    yield* TestClock.withLive(Effect.sleep("1 millis"));
  }
});

/** Lets the in-memory platform's deadlines, policies and projections run, until it is idle. */
const settle = Effect.gen(function* () {
  // The projections write in batches a second apart, on the test clock.
  for (let second = 0; second < 5; second++) {
    yield* quiet;
    yield* TestClock.adjust("1 second");
  }
  yield* quiet;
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
  it.effect(
    "tells a notice to its author in the app, then by email once its window closes, in one email",
    () =>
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
          assert.deepStrictEqual(
            listed.entries.map((row) => row.noticeId),
            [second, first],
          );
          const unreadBefore = yield* mine.Unread({ userId: owner });
          assert.deepStrictEqual(unreadBefore, { count: 2 });
          const sentBefore = yield* SubscriptionRef.get(recorded.sent);
          assert.deepStrictEqual(sentBefore, []);
          yield* advance("5 minutes");
          const sent = yield* sentAtLeast(recorded, 2);
          assert.deepStrictEqual(
            sent.map((email) => email.to),
            ["owner@peal.example", "owner@peal.example"],
          );
          assert.match(sent[0]?.html ?? "", /Synthetic Studio/u);
          assert.match(
            sent[0]?.text ?? "",
            /https:\/\/app\.peal\.example\/ws-notifications\/posts\/post-notify-/u,
          );
          yield* mine.MarkRead({ userId: owner, noticeId: first });
          yield* settle;
          const unreadAfter = yield* mine.Unread({ userId: owner });
          assert.deepStrictEqual(unreadAfter, { count: 1 });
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
        const counts = yield* Effect.forEach(
          [owner, editor, banned],
          (userId) => Effect.flatMap(asPerson(userId), (client) => client.Unread({ userId })),
          { concurrency: 1 },
        );
        assert.deepStrictEqual(
          counts.map((count) => count.count),
          [1, 1, 0],
        );
        yield* advance("5 minutes");
        const sent = yield* sentAtLeast(recorded, 2);
        assert.deepStrictEqual(sent.map((email) => email.to).toSorted(), [
          "editor@peal.example",
          "owner@peal.example",
        ]);
        // The editor reads French.
        assert.match(
          sent.find((email) => email.to === "editor@peal.example")?.text ?? "",
          /app\.peal\.example\/fr\//u,
        );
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
        // Settled, the try is refused and the next one put off: its deadline is on the clock.
        yield* advance("5 minutes");
        const refusals = yield* SubscriptionRef.get(recorded.refusals);
        assert.strictEqual(refusals, 1);
        const sentWhileRefused = yield* SubscriptionRef.get(recorded.sent);
        assert.deepStrictEqual(sentWhileRefused, []);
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
        const link =
          /<https:\/\/app\.peal\.example\/api\/notifications\/weekly-digest\/unsubscribe\/([^>]+)>/u.exec(
            email?.headers?.["List-Unsubscribe"] ?? "",
          );
        assert.isNotNull(link);
        const token = link?.[1] ?? "";
        const invalidUnsubscribe = yield* unsubscribe(`${token}x`);
        assert.isFalse(invalidUnsubscribe);
        const firstUnsubscribe = yield* unsubscribe(token);
        assert.isTrue(firstUnsubscribe);
        yield* settle;
        assert.isFalse((yield* mine.Choices.get(owner))?.email.weeklyDigest ?? true);
        assert.match(email?.idempotencyKey ?? "", new RegExp(`^weekly-digest:${owner}:`, "u"));
        // Turned on again, the old link stops nothing.
        yield* mine.ChoosePreferences({ userId: owner, email: { weeklyDigest: true } });
        const replayUnsubscribe = yield* unsubscribe(token);
        assert.isTrue(replayUnsubscribe);
        yield* settle;
        assert.isTrue((yield* mine.Choices.get(owner))?.email.weeklyDigest ?? false);
        const links = yield* DigestLinks;
        const decodedLink = yield* links.read(token);
        assert.isTrue(Option.isSome(decodedLink));
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );

  it.effect(
    "welcomes a new account once its address is confirmed, signed, from sign-in's hook",
    () =>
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
          assert.deepStrictEqual(
            sent.map((email) => [email.to, email.idempotencyKey]),
            [["owner@peal.example", `welcome:${owner}`]],
          );
          assert.match(sent[0]?.text ?? "", /Synthetic Signer/u);
          // Not confirmed: no welcome yet.
          yield* hook.created(newcomer);
          yield* settle;
          yield* advance("5 minutes");
          assert.strictEqual((yield* SubscriptionRef.get(recorded.sent)).length, 1);
        }).pipe(Effect.provide(world(recorded)), Effect.scoped);
      }),
  );

  it.effect(
    "uses distinct command ids for StartWelcome and WelcomeTiming's scheduled CheckWelcome so DurableObjects arms the timer",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(start);
        const recorded = yield* recording;
        const observed: ObservedWelcomeCommands = { sent: [], scheduled: [] };
        yield* Effect.gen(function* () {
          const hook = yield* NewAccounts;
          yield* hook.created(owner);
          yield* settle;
          const welcomeSent = observed.sent.find(
            (entry) => entry.aggregate === "Welcome" && entry.id === owner,
          );
          const welcomeScheduled = observed.scheduled.find(
            (entry) => entry.aggregate === "Welcome" && entry.id === owner,
          );
          assert.isDefined(welcomeSent);
          assert.isDefined(welcomeScheduled);
          assert.notStrictEqual(welcomeScheduled?.name, welcomeSent?.commandId);
          yield* advance("5 minutes");
          const sent = yield* sentAtLeast(recorded, 1);
          assert.deepStrictEqual(
            sent.map((email) => [email.to, email.idempotencyKey]),
            [["owner@peal.example", `welcome:${owner}`]],
          );
        }).pipe(
          Effect.provide(world(recorded, platformWithDurableObjectScheduleGuard(observed))),
          Effect.scoped,
        );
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
        const unreadInitial = yield* mine.Unread({ userId: owner });
        assert.deepStrictEqual(unreadInitial, { count: 1 });
        yield* advance("180 days");
        const unreadExpired = yield* mine.Unread({ userId: owner });
        assert.deepStrictEqual(unreadExpired, { count: 0 });
        assert.deepStrictEqual((yield* mine.List({ userId: owner }, {})).entries, []);
        yield* issue(5);
        yield* settle;
        const unreadReissued = yield* mine.Unread({ userId: owner });
        assert.deepStrictEqual(unreadReissued, { count: 0 });
      }).pipe(Effect.provide(world(recorded)), Effect.scoped);
    }),
  );
});
