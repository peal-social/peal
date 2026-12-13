import { isDeepStrictEqual } from "node:util";
import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import {
  Identifiers,
  Identity,
  Payments,
  accountSubject,
  identitySubject,
} from "peal-domain-legal/Hold/Identification";
import { InternalApi as LegalInternalApi } from "peal-domain-legal/InternalApi.api";
import type { Connection } from "peal-domain-legal/Journal/Connection";
import { Journal } from "peal-domain-legal/Journal/Journal";
import { MemberApi as LegalApi } from "peal-domain-legal/MemberApi.api";
import { RequestId } from "peal-domain-legal/Request/Request.id";
import { StaffApi as LegalStaffApi } from "peal-domain-legal/StaffApi.api";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { type Actor, member, person, staff, system } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { type CalendarDay, calendarDayOf } from "peal-domain-shared/CalendarDay";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryLinkIndex } from "peal-domain-short-links/Clicks/LinkIndex";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { ShortLinks, ShortLinksHandlers } from "peal-domain-short-links/ShortLinks.model";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { Memberships } from "../src/Auth/Memberships.ts";
import { JournalDays, JournalDaysLive } from "../src/Legal/JournalDays.ts";
import {
  type ContentApi,
  journaling,
  publishingContent,
  publishingServerContent,
} from "../src/Legal/Journaling.ts";
import { hostLegal } from "../src/Legal/LegalLive.ts";
import { LegalVault } from "../src/Legal/LegalVault.ts";
import { holdsLegalRole } from "../src/Legal/OfficerLive.ts";
import { LegalMemoryStores } from "../src/Legal/Stores.ts";
import { actingAs } from "./support.ts";

// The legal model, hosted as the server hosts it: Better Auth in memory
// (the officer's role is read from it), the model over Domain.InMemory with
// its own Vault and stores, its Apis called in process as staff, a person
// or the system, and the journal writer around a member-facing model's
// `Audited`. Synthetic people, addresses and ids only.

/** Sign-in asks the access model nothing here: nobody is a member of anything. */
const NoMemberships = Layer.succeed(Memberships, {
  isMember: () => Effect.succeed(false),
  invited: () => Effect.succeed(false),
});

const authLayer = () =>
  AuthLive(Memory(), {
    secret: inMemorySecret,
    requireEmailVerification: false,
    rateLimit: false,
  }).pipe(Layer.provide(NoMemberships));

/** The legal model hosted over fresh stores and a fresh Better Auth, with its internal client. */
const legalWorld = () => {
  const auth = authLayer();
  const shared = Layer.mergeAll(Domain.InMemory, LegalMemoryStores);
  const host = hostLegal(auth, shared);
  return Layer.mergeAll(
    host,
    shared,
    auth,
    LegalInternalApi.layerClientInProcess.pipe(Layer.provide(host)),
  );
};

// Each Api's client acting as `actor`, over the model the world hosts, as the session would make it.
const legalStaffAs = (actor: Actor) =>
  LegalStaffApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(LegalStaffApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );
const linksAs = (actor: Actor) =>
  ShortLinksApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(ShortLinksApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );

const staffClient = (staffId: string) => legalStaffAs(staff(staffId));

/** Gives an account its roles, as staff would, straight in Better Auth's store (comma-separated, as the admin plugin keeps them). */
const setRole = (userId: string, role: string) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* auth.auth;
    const context = yield* Effect.promise(() => instance.$context);
    yield* Effect.promise(() => context.internalAdapter.updateUser(userId, { role }));
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** An account in Better Auth with these roles, signed up as anyone is. */
const account = (name: string, role: string) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* auth.auth;
    const created = yield* Effect.promise(() =>
      instance.api.signUpEmail({
        body: {
          name,
          email: `${name}-${crypto.randomUUID()}@example.test`,
          password: "synthetic-password-for-tests",
        },
      }),
    );
    const userId = UserId.make(created.user.id);
    yield* setRole(userId, role);

    return userId;
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

const tagOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit)
    ? Option.match(Exit.findErrorOption(exit), {
        onNone: () => "defect",
        onSome: (error) => (error as { readonly _tag?: string })._tag ?? "unknown",
      })
    : "success";

describe("the legal role", () => {
  it("is staff's role and the legal role together, as Better Auth lists roles", () => {
    assert.isTrue(holdsLegalRole("admin,legal"));
    assert.isTrue(holdsLegalRole(" legal , admin "));
    assert.isFalse(holdsLegalRole("legal"));
    assert.isFalse(holdsLegalRole("admin"));
    assert.isFalse(holdsLegalRole("user"));
    assert.isFalse(holdsLegalRole(null));
  });

  it.live(
    "is read from Better Auth on every request: an officer answers, other staff, members and people find nothing",
    () =>
      Effect.gen(function* () {
        const officer = yield* account("officer-synthetic", "admin,legal");
        const desk = yield* account("desk-synthetic", "admin");
        const standing = yield* (yield* staffClient(officer)).Standing({});
        assert.deepStrictEqual(standing, { staffId: officer });
        const deskClient = yield* staffClient(desk);
        const deskExit = yield* Effect.exit(deskClient.Standing({}));
        assert.strictEqual(tagOf(deskExit), "NotOfficer");
        for (const actor of [
          member("ws-synthetic", ["organization:update"], officer),
          person(officer),
          system("server"),
        ]) {
          const actorClient = yield* legalStaffAs(actor);
          const actorExit = yield* Effect.exit(actorClient.Standing({}));
          assert.strictEqual(tagOf(actorExit), "NotOfficer");
        }
        // Its role taken away, the next request is refused: nothing is cached.
        yield* setRole(officer, "admin");
        const demotedClient = yield* staffClient(officer);
        const demotedExit = yield* Effect.exit(demotedClient.Standing({}));
        assert.strictEqual(tagOf(demotedExit), "NotOfficer");
      }).pipe(Effect.scoped, Effect.provide(legalWorld())),
  );
});

describe("a hold the access model's closure places", () => {
  const identityOf = (userId: UserId) => ({
    name: `Name of ${userId}`,
    email: `${userId}@Example.com`,
  });
  const signInsOf = (userId: UserId) => [{ provider: "google", accountId: `google-${userId}` }];
  const paymentsOf = (userId: UserId) => [`cus_synthetic_${userId}`];

  /** What the access model's closure sends first, before it erases anything of the account. */
  const placeHold = (userId: UserId, closedAt: DateTime.Utc) =>
    Effect.gen(function* () {
      const legal = yield* LegalInternalApi.Client;
      return yield* legal.PlaceHold(
        {
          userId,
          closedAt,
          identity: Identity.plain(identitySubject(userId), identityOf(userId)),
          identifiers: Identifiers.plain(accountSubject(userId), signInsOf(userId)),
          payments: Payments.plain(accountSubject(userId), paymentsOf(userId)),
        },
        { commandId: `hold:${userId}`, consistency: "strong" },
      );
    });

  /** An officer answers a request about `subject`, then reads what it hands over. */
  const answer = (
    officer: string,
    subject: { readonly email: string } | { readonly userId: UserId },
  ) =>
    Effect.gen(function* () {
      const legal = yield* staffClient(officer);
      const requestId = RequestId.make(`req-${crypto.randomUUID()}`);
      yield* legal.AnswerRequest(
        {
          requestId,
          authority: "Synthetic court",
          reference: `REF-${requestId}`,
          legalBasis: "Synthetic article",
          subject,
          covers: ["identity", "identifiers", "payments"],
        },
        { consistency: "strong" },
      );

      return (yield* legal.Answer({ requestId })).accounts.map((a) => ({
        ...a,
        closedAt: DateTime.formatIso(a.closedAt),
      }));
    });

  /** Answers again until what it hands over is `expected`: a term's deadline fires a moment after its time. */
  const answersSoon = (
    officer: string,
    subject: { readonly email: string } | { readonly userId: UserId },
    expected: ReadonlyArray<unknown>,
  ) =>
    answer(officer, subject).pipe(
      Effect.repeat({
        schedule: Schedule.spaced("20 millis"),
        until: (read) => isDeepStrictEqual(read, expected),
        times: 100,
      }),
      Effect.tap((read) => Effect.sync(() => assert.deepStrictEqual(read, expected))),
    );

  it.live(
    "outlives the erasure of everything the person has elsewhere, and goes only at its own terms",
    () =>
      Effect.gen(function* () {
        const officer = yield* account("officer-synthetic", "admin,legal");
        const sam = UserId.make("user-sam-synthetic");
        const closedAt = yield* DateTime.now;
        yield* placeHold(sam, closedAt);
        // Sent again, as a closure run twice would, at its own instant: refused
        // under the id the first used, it records nothing, and keeps the first closing.
        const again = yield* placeHold(sam, DateTime.add(closedAt, { days: 3 })).pipe(Effect.flip);
        assert.strictEqual(again._tag, "CommandIdReused");

        // Everything the person has elsewhere is erased: every other model's
        // Vault shreds their key, and an erasure that reached the legal
        // model's own keys by the person's id would find nothing of the hold.
        const elsewhere = yield* Effect.provide(
          Domain.Vault,
          Domain.VaultLive.pipe(
            Layer.provide(Layer.merge(Domain.MemoryKeyStore, Domain.NoKeyWrap)),
          ),
        );
        yield* elsewhere.shred(sam);
        yield* (yield* LegalVault).shred(sam);

        // Found by the address, compared as an inbox compares it (HoldLedger
        // projects asynchronously right after placeHold returns).
        yield* answersSoon(officer, { email: ` ${sam.toUpperCase()}@example.COM ` }, [
          {
            userId: sam,
            closedAt: DateTime.formatIso(closedAt),
            identity: identityOf(sam),
            identifiers: signInsOf(sam),
            payments: paymentsOf(sam),
          },
        ]);

        // Closed more than a year ago (a closure replayed after a restore): its
        // identifiers and payment references are gone at once, its identity stays.
        const alex = UserId.make("user-alex-synthetic");
        const yearAgo = DateTime.subtract(closedAt, { days: 400 });
        yield* placeHold(alex, yearAgo);
        yield* answersSoon(officer, { userId: alex }, [
          {
            userId: alex,
            closedAt: DateTime.formatIso(yearAgo),
            identity: identityOf(alex),
            identifiers: [],
            payments: [],
          },
        ]);

        // Closed more than five years ago: the hold is gone whole.
        const kim = UserId.make("user-kim-synthetic");
        yield* placeHold(kim, DateTime.subtract(closedAt, { years: 6 }));
        yield* answersSoon(officer, { userId: kim }, []);
      }).pipe(Effect.scoped, Effect.provide(legalWorld())),
  );
});

describe("the connection journal's writer", () => {
  const ws = WorkspaceId.make("ws-synthetic-content");
  const userId = UserId.make("user-synthetic-writer");
  const session = { _tag: "Session" as const, secondFactor: false };
  const writer = member(ws, ["organization:update"], userId, session);

  /** What the writer opened, instead of the legal model's internal client. */
  const openedDays = (opened: Ref.Ref<ReadonlyArray<CalendarDay>>) =>
    Layer.succeed(JournalDays, { open: (day) => Ref.update(opened, (days) => [...days, day]) });

  /** An `Audited` that records nothing: the writer goes around whatever the server's is. */
  const PassThrough = Layer.succeed(Audited, (effect) => effect);

  /**
   * A member-facing model (short links, standing in for a content model)
   * with the writer around its `Audited`, the legal stores, and Better
   * Auth's settings (`PUBLIC_URL`, `AUTH_IP_HEADERS`) from `settings`.
   */
  const contentWorld = (
    contentApis: ReadonlyArray<ContentApi>,
    settings: Record<string, string>,
    days: Layer.Layer<JournalDays>,
  ) => {
    const auth = authLayer();
    const shared = Layer.mergeAll(Domain.InMemory, LegalMemoryStores, MemoryLinkIndex);
    const audited = journaling(contentApis)(PassThrough).pipe(
      Layer.provide(Layer.mergeAll(shared, auth, days)),
    );
    const host = audited.pipe(
      Layer.provideMerge(ShortLinks.layer(ShortLinksHandlers)),
      Layer.provide(shared),
    );
    return Layer.mergeAll(host, shared).pipe(
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
    );
  };

  const on = { PEAL_LEGAL_RETENTION: "true", PUBLIC_URL: "https://peal.test" };

  const choose = (actor: Actor, headers: Record<string, string>) =>
    Effect.gen(function* () {
      const links = yield* linksAs(actor);
      return yield* Effect.exit(
        links.ChooseDefault({ workspaceId: ws, byDefault: true }, { headers }),
      );
    });

  const lines = (who: UserId | null) =>
    Effect.gen(function* () {
      const journal = yield* Journal;
      const now = yield* DateTime.now;
      if (who !== null) {
        const page = yield* journal.page(who, now, { after: Option.none(), take: 50 });

        return page.entries;
      }

      return yield* journal.find(
        { userIds: [], workspaceIds: [ws], since: Option.none(), until: now },
        now,
      );
    });

  it("journals publishing's commands by name: each one it names is one of the Api's", () => {
    const tags = new Set(PublishingApi.commands.map((command) => command.tag));
    assert.deepStrictEqual(
      publishingContent.filter((tag) => !tags.has(tag)),
      [],
    );
    const internal = new Set(PublishingInternalApi.commands.map((command) => command.tag));
    assert.deepStrictEqual(
      publishingServerContent.filter((tag) => !internal.has(tag)),
      [],
    );
  });

  it.live(
    "keeps one line per content command answered, under an id the server draws, and opens its day once",
    () =>
      Effect.gen(function* () {
        const opened = yield* Ref.make<ReadonlyArray<CalendarDay>>([]);
        yield* Effect.gen(function* () {
          const headers = { "x-forwarded-for": "2001:db8::7", "x-request-id": "req-synthetic-1" };
          const first = yield* choose(writer, headers);
          assert.strictEqual(tagOf(first), "success");
          const second = yield* choose(writer, headers);
          assert.strictEqual(tagOf(second), "success");
          const third = yield* choose(writer, { "x-request-id": "req-synthetic-2" });
          assert.strictEqual(tagOf(third), "success");
          const kept = yield* lines(userId);
          // A client's request id names no line: the same id sent twice is two lines.
          assert.strictEqual(new Set(kept.map(({ id }) => id)).size, 3);
          assert.isTrue(kept.every(({ id }) => !id.startsWith("req-")));
          const seen = {
            protocol: "https",
            signedInWith: "Session",
            keyId: null,
            userId,
            impersonatedBy: null,
            workspaceId: ws,
          } as const;
          assert.sameDeepMembers(
            kept.map(({ at: _, id: __, ...line }) => line),
            [
              { address: "2001:0db8:0000:0000:0000:0000:0000:0007", ...seen },
              { address: "2001:0db8:0000:0000:0000:0000:0000:0007", ...seen },
              { address: null, ...seen },
            ] satisfies ReadonlyArray<Omit<Connection, "at" | "id">>,
          );
          const now = yield* DateTime.now;
          const today = calendarDayOf(now);
          assert.isTrue((yield* Ref.get(opened)).every((day) => day === today));
        }).pipe(
          Effect.scoped,
          Effect.provide(contentWorld([ShortLinksApi], on, openedDays(opened))),
        );
      }),
  );

  it.live("names a key by its id and not its maker, and staff acting as someone by their id", () =>
    Effect.gen(function* () {
      const keyed = member(ws, ["organization:update"], userId, {
        _tag: "ApiKey",
        keyId: "key-synthetic-1",
      });
      const staffAs = member(ws, ["organization:update"], userId, {
        ...session,
        impersonatedBy: UserId.make("staff-synthetic"),
      });
      yield* choose(keyed, { "x-request-id": "req-key" });
      yield* choose(staffAs, { "x-request-id": "req-staff" });
      const kept = yield* lines(null);
      assert.deepInclude(
        kept.find((line) => line.keyId !== null),
        { signedInWith: "ApiKey", keyId: "key-synthetic-1", userId: null },
      );
      assert.deepInclude(
        kept.find((line) => line.keyId === null),
        { signedInWith: "Session", userId, impersonatedBy: UserId.make("staff-synthetic") },
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        contentWorld(
          [ShortLinksApi],
          on,
          openedDays(Ref.makeUnsafe<ReadonlyArray<CalendarDay>>([])),
        ),
      ),
    ),
  );

  it.live(
    "keeps nothing for a refused command, an actor made in process, a command of another Api, or with the setting off",
    () =>
      Effect.gen(function* () {
        const refused = member(ws, [], userId, session);
        const inProcess = member(ws, ["organization:update"], userId);
        const check = (
          contentApis: ReadonlyArray<ContentApi>,
          settings: Record<string, string>,
          actor: Actor,
          expected: string,
        ) =>
          Effect.gen(function* () {
            const outcome = yield* choose(actor, { "x-request-id": "req-nothing" });
            assert.strictEqual(tagOf(outcome), expected);
            const kept = yield* lines(null);
            assert.deepStrictEqual(kept, []);
          }).pipe(
            Effect.scoped,
            Effect.provide(
              contentWorld(
                contentApis,
                settings,
                openedDays(Ref.makeUnsafe<ReadonlyArray<CalendarDay>>([])),
              ),
            ),
          );
        yield* check([ShortLinksApi], on, refused, "MissingPermission");
        yield* check([ShortLinksApi], on, inProcess, "success");
        yield* check([], on, writer, "success");
        yield* check([[ShortLinksApi, ["NotThisOne"]]], on, writer, "success");
        yield* check([ShortLinksApi], { PUBLIC_URL: "https://peal.test" }, writer, "success");
      }),
  );

  it.live("what it keeps the person reads as their own, through the legal model's member Api", () =>
    Effect.gen(function* () {
      const auth = authLayer();
      const shared = Layer.mergeAll(Domain.InMemory, LegalMemoryStores, MemoryLinkIndex);
      const legal = hostLegal(auth, shared);
      // The days opened through the legal model's own internal client, as the server opens them.
      const days = JournalDaysLive.pipe(
        Layer.provide(LegalInternalApi.layerClientInProcess.pipe(Layer.provide(legal))),
      );
      const audited = journaling([ShortLinksApi])(PassThrough).pipe(
        Layer.provide(Layer.mergeAll(shared, auth, days)),
      );
      const links = audited.pipe(
        Layer.provideMerge(ShortLinks.layer(ShortLinksHandlers)),
        Layer.provide(shared),
      );
      // Each model's client over its own host, as the server builds them: one context holds one model.
      const world = Layer.mergeAll(
        ShortLinksApi.layerClientInProcess.pipe(
          Layer.provide(Layer.mergeAll(links, actingAs(writer))),
        ),
        LegalApi.layerClientInProcess.pipe(
          Layer.provide(Layer.mergeAll(legal, actingAs(person(userId)))),
        ),
      ).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(on))));
      yield* Effect.gen(function* () {
        yield* (yield* ShortLinksApi.Client).ChooseDefault(
          { workspaceId: ws, byDefault: true },
          { headers: { "x-forwarded-for": "203.0.113.9", "x-request-id": "req-own" } },
        );
        const own = yield* (yield* LegalApi.Client).Connections({});
        assert.deepStrictEqual(
          own.entries.map((line) => line.address),
          ["203.0.113.9"],
        );
      }).pipe(Effect.scoped, Effect.provide(world));
    }),
  );
});
