import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { pipe } from "effect/Function";
import * as Schema from "effect/Schema";
import type { TestBrowser } from "./identity-harness.ts";
import {
  APP_URL,
  makeIdentityApp,
  makeIdentityProvider,
  PASSWORD,
  readJson,
} from "./identity-harness.ts";
import { patch, scimWorkspace, userResource } from "./scim-harness.ts";
import { readUntil } from "./support/domain-rows.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const SubjectRow = Schema.Struct({ profileSourceId: Schema.NullOr(Schema.String) });
const LinkClaims = Schema.fromJsonString(Schema.Struct({ exp: Schema.Finite, iat: Schema.Finite }));

const StateBody = Schema.Struct({
  members: Schema.Array(
    Schema.Struct({ email: Schema.String, id: Schema.String, name: Schema.String }),
  ),
});

type ScimWorkspace = Effect.Success<ReturnType<typeof scimWorkspace>>;

/** Turns on SAML for the workspace's domain, with an identity provider the test controls. */
const enableSaml = async ({ app, domain, owner }: ScimWorkspace) => {
  const idp = makeIdentityProvider(`idp.${domain}`);
  const saved = await app.putSaml(owner.browser, owner.workspaceId, {
    ...idp.samlSettings,
    domain,
    enabled: true,
  });
  await app.publishTxtAndVerify(owner.browser, {
    domain,
    token: saved.verificationToken,
    workspaceId: owner.workspaceId,
  });

  return idp;
};

/** Every confirmation link Peal mailed to `email`, oldest first. */
const linksTo = async ({ app }: ScimWorkspace, email: string) =>
  pipe(
    await app.sentMail(),
    Array.filter(({ to }) => to === email),
    Array.map((mail) => mail.email),
    Array.filter((message) => message.kind === "verifyEmail"),
    Array.map(({ verifyUrl }) => verifyUrl),
  );

/** Someone the directory just added, on a server where passwords need a confirmed address. */
const newPerson = (postgres: string | undefined) =>
  Effect.gen(function* () {
    const workspace = yield* scimWorkspace(postgres, { nodeEnv: "production" });

    return yield* Effect.promise(async () => {
      await workspace.verifyDomain();
      const email = `person@${workspace.domain}`;
      const { userId } = await workspace.create(email, { token: await workspace.issueToken() });
      const signUp = async (browser: TestBrowser, password: string) => {
        const response = await browser.send("/api/auth/sign-up/email", {
          body: { email, name: "Ana", password },
        });
        expect(response.status).toBe(200);
      };
      const signIn = async (browser: TestBrowser, password: string) =>
        (await browser.send("/api/auth/sign-in/email", { body: { email, password } })).status;
      const openLink = async (browser: TestBrowser, link: string | undefined) => {
        const { pathname, search } = new URL(link ?? "");

        return (await browser.send(`${pathname}${search}`)).headers.get("location");
      };

      return {
        ...workspace,
        email,
        links: () => linksTo(workspace, email),
        openLink,
        signIn,
        signUp,
        userId,
      };
    });
  });

const groupResource = (displayName: string, scimId: string) => ({
  displayName,
  members: [{ value: scimId }],
  schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
});

/** A directory that has sent people and a group, with one person deleted again. */
const filledDirectory = (postgres: string | undefined) =>
  Effect.gen(function* () {
    const workspace = yield* scimWorkspace(postgres);

    return yield* Effect.promise(async () => {
      const { app, create, domain, issueToken, owner } = workspace;
      const { workspaceId } = owner;
      await workspace.verifyDomain();
      const token = await issueToken();
      const invited = `invited@${domain}`;
      const confirmed = `confirmed@${domain}`;
      const left = `left@${domain}`;
      const unclaimedLeft = `unclaimed-left@${domain}`;
      const { scimId, userId: invitedId } = await create(invited, { token });
      const { userId: confirmedId } = await create(confirmed, { token });
      const { scimId: leftScimId } = await create(left, { extra: { externalId: "left-1" }, token });
      const { scimId: unclaimedLeftScimId } = await create(unclaimedLeft, {
        extra: {
          externalId: "unclaimed-left-1",
        },
        token,
      });
      await app.openVerificationMail(confirmed, app.newBrowser());
      await app.openVerificationMail(left, app.newBrowser());
      expect((await app.scim(`/Users/${leftScimId}`, { method: "DELETE", token })).status).toBe(
        204,
      );
      expect(
        (await app.scim(`/Users/${unclaimedLeftScimId}`, { method: "DELETE", token })).status,
      ).toBe(204);
      const group = await app.scim("/Groups", {
        body: groupResource("Team", scimId),
        method: "POST",
        token,
      });
      expect(group.status).toBe(201);
      const domainWhere = [{ field: "provisioningDomainId", value: workspaceId }];
      const connection = [{ field: "connectionId", value: `scim_${workspaceId}` }];
      const people = [
        { field: "userId", operator: "in" as const, value: [invitedId, confirmedId] },
      ];
      /** Rows left of each kind. */
      const rows = async () => ({
        bindings: await app.adapter.count({ model: "scimConnectionBinding", where: domainWhere }),
        groupMembers: await app.adapter.count({ model: "scimGroupMember", where: connection }),
        groups: await app.adapter.count({ model: "scimGroup", where: domainWhere }),
        people: await app.adapter.count({ model: "scimUser", where: domainWhere }),
        subjects: await app.adapter.count({ model: "scimSubject", where: people }),
        tombstones: await app.adapter.count({
          model: "scimIdentityTombstone",
          where: domainWhere,
        }),
      });
      /** Who still has a Peal account. */
      const accounts = async () => {
        const found = await Promise.all(
          [invited, confirmed, left, unclaimedLeft].map(workspace.findUser),
        );

        return found.map((user) => user !== null);
      };

      return { ...workspace, accounts, rows };
    });
  });

const FILLED = { bindings: 1, groupMembers: 1, groups: 1, people: 2, subjects: 2, tombstones: 1 };
const EMPTY = { bindings: 0, groupMembers: 0, groups: 0, people: 0, subjects: 0, tombstones: 0 };

const off = patch({ op: "replace", path: "active", value: false });

const suite = (postgres: string | undefined) => {
  it.live("deletes what a directory sent when its workspace is deleted", () =>
    Effect.gen(function* () {
      // Each has a server of its own, and only the one that started last may delete domain objects.
      const kept = yield* filledDirectory(postgres);
      const erased = yield* filledDirectory(postgres);
      yield* Effect.promise(async () => {
        expect(await erased.rows()).toEqual(FILLED);
      });

      yield* erased.app.eraseWorkspace(erased.owner.workspaceId);

      yield* Effect.promise(async () => {
        expect(await erased.rows()).toEqual(EMPTY);
        // Confirmed users keep their Peal accounts; unclaimed invited & deleted users do not.
        expect(await erased.accounts()).toEqual([false, true, true, false]);
        expect(await kept.rows()).toEqual(FILLED);
        expect(await kept.accounts()).toEqual([true, true, true, false]);
      });
    }).pipe(Effect.scoped),
  );

  it.live("keeps the account of someone who uses it outside the deleted workspace", () =>
    Effect.gen(function* () {
      const { app, create, domain, findUser, issueToken, owner, verifyDomain } =
        yield* scimWorkspace(postgres);
      const [guest, signedUp] = yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const emails = [`guest@${domain}`, `signed-up@${domain}`] as const;
        const { userId } = await create(emails[0], { token });
        await app.saveMembership({
          email: emails[0],
          mfaEnabled: false,
          name: "Guest",
          role: "editor",
          userId,
          workspaceId: `ws_other_${userId}`,
        });
        const { userId: signedUpId } = await create(emails[1], { token });
        await app.adapter.create({
          data: {
            accountId: signedUpId,
            createdAt: new Date(),
            providerId: "credential",
            updatedAt: new Date(),
            userId: signedUpId,
          },
          model: "account",
        });

        return emails;
      });

      yield* app.eraseWorkspace(owner.workspaceId);

      yield* Effect.promise(async () => {
        expect(await findUser(guest)).not.toBeNull();
        expect(await findUser(signedUp)).not.toBeNull();
      });
    }).pipe(Effect.scoped),
  );

  it.live("removes someone whose new directory address belongs to another account", () =>
    Effect.gen(function* () {
      const workspace = yield* scimWorkspace(postgres);
      const { app, create, domain, expectListedMembers, findUser, issueToken, owner, roleOf } =
        workspace;
      yield* Effect.promise(async () => {
        await workspace.verifyDomain();
        const token = await issueToken();
        const updates = [
          (scimId: string) => app.scim(`/Users/${scimId}`, { body: off, method: "PATCH", token }),
          (scimId: string, resource: ReturnType<typeof userResource>) =>
            app.scim(`/Users/${scimId}`, {
              body: { ...resource, active: false },
              method: "PUT",
              token,
            }),
        ];
        for (const [index, deactivate] of updates.entries()) {
          const email = `person${String(index)}@${domain}`;
          const { scimId, userId } = await create(email, { token });
          const renamed = userResource(`renamed${String(index)}@${domain}`);
          const rename = await app.scim(`/Users/${scimId}`, {
            body: renamed,
            method: "PUT",
            token,
          });
          expect(rename.status).toBe(200);
          await app.signUp(renamed.userName);

          // An ordinary update still goes through, and so does the one that removes access.
          const update = await app.scim(`/Users/${scimId}`, {
            body: {
              ...renamed,
              displayName: "New Name",
            },
            method: "PUT",
            token,
          });
          expect(update.status).toBe(200);
          expect((await app.membershipOf(owner.workspaceId, userId))?.name).toBe("New Name");
          expect((await deactivate(scimId, renamed)).status).toBe(200);
          expect(await roleOf(userId)).toBeNull();
          await expectListedMembers({ [owner.userId]: "owner" });
          expect((await findUser(email))?.id).toBe(userId);
        }
      });
    }).pipe(Effect.scoped),
  );

  it.live(
    "finishes more parallel writes than there are database connections",
    () =>
      Effect.gen(function* () {
        const { app, domain, issueToken, listedMembers, verifyDomain } =
          yield* scimWorkspace(postgres);
        const token = yield* Effect.promise(async () => {
          await verifyDomain();

          return await issueToken();
        });
        const writes = yield* Effect.forEach(
          globalThis.Array.from({ length: 24 }, (_, index) => `parallel${String(index)}@${domain}`),
          (email) =>
            Effect.promise(() =>
              app.scim("/Users", { body: userResource(email), method: "POST", token }),
            ),
          { concurrency: "unbounded" },
        ).pipe(Effect.forkScoped({ startImmediately: true }));
        const session = yield* Effect.promise(() => app.newBrowser().send("/api/session"));
        expect(session.status).toBe(200);
        const answers = yield* Fiber.join(writes);
        expect(new Set(answers.map((response) => response.status))).toEqual(new Set([201]));
        // The list follows the writes a moment later.
        const listed = yield* readUntil(
          Effect.promise(listedMembers),
          (members) => Object.keys(members).length === 25,
        );
        expect(Object.keys(listed)).toHaveLength(25);
      }).pipe(Effect.scoped),
    20_000,
  );

  it.live("gives owners the name and address of every member, and nobody else", () =>
    Effect.gen(function* () {
      const { app, command, create, domain, issueToken, owner, verifyDomain } =
        yield* scimWorkspace(postgres);
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const email = `person@${domain}`;
        const { userId } = await create(email, { extra: { displayName: "Ana Synthetic" }, token });
        const membersSeenBy = async (browser: typeof owner.browser) => {
          const response = await browser.send(`/api/enterprise/${owner.workspaceId}/state`, {
            headers: { "x-peal-workspace-id": owner.workspaceId },
          });
          expect(response.status).toBe(200);

          return (await readJson(response, StateBody)).members;
        };
        expect(await membersSeenBy(owner.browser)).toContainEqual({
          email,
          id: userId,
          name: "Ana Synthetic",
        });

        const person = app.newBrowser();
        await app.openVerificationMail(email, person);
        expect((await person.session()).user?.id).toBe(userId);
        expect(await membersSeenBy(person)).toEqual([]);
        await command("ChangeMemberRole", { role: "owner", userId });
        expect(await membersSeenBy(person)).toHaveLength(2);
      });
    }).pipe(Effect.scoped),
  );

  it.live("mails new people a link, after which SAML signs them in", () =>
    Effect.gen(function* () {
      const workspace = yield* scimWorkspace(postgres);
      const { app, create, domain, issueToken, owner } = workspace;
      yield* Effect.promise(async () => {
        const idp = await enableSaml(workspace);
        const token = await issueToken();
        const email = `person@${domain}`;
        const { userId } = await create(email, { token });
        const subject = { email, nameId: "person-1" };
        const early = app.newBrowser();
        await idp.signIn(early, owner.workspaceId, subject);
        expect((await early.session()).authenticated).toBe(false);

        const inbox = app.newBrowser();
        await app.openVerificationMail(email, inbox);
        const first = await inbox.session();
        expect(first.user).toMatchObject({ emailVerified: true, id: userId });
        expect(first.workspaces.map((item) => item.id)).toEqual([owner.workspaceId]);
        const later = app.newBrowser();
        await idp.signIn(later, owner.workspaceId, subject);
        expect((await later.session()).user?.id).toBe(userId);

        // People often read the mail a day or more after an admin adds them.
        const { searchParams } = new URL((await linksTo(workspace, email))[0] ?? "");
        const [, claims = ""] = (searchParams.get("token") ?? "").split(".");
        const { exp, iat } = Schema.decodeSync(LinkClaims)(
          Buffer.from(claims, "base64url").toString(),
        );
        expect(exp - iat).toBe(7 * 24 * 60 * 60);

        // The answer to the directory may leave out everything but the entry's id.
        const brief = `brief@${domain}`;
        const path = "/Users?attributes=userName";
        expect(
          (await app.scim(path, { body: userResource(brief), method: "POST", token })).status,
        ).toBe(201);
        expect(await linksTo(workspace, brief)).toHaveLength(1);
      });
    }).pipe(Effect.scoped),
  );

  it.live("mails someone added as inactive once the directory activates them", () =>
    Effect.gen(function* () {
      const workspace = yield* scimWorkspace(postgres);
      const { app, create, domain, issueToken, owner } = workspace;
      yield* Effect.promise(async () => {
        await workspace.verifyDomain();
        const token = await issueToken();
        const on = patch({ op: "replace", path: "active", value: true });
        const starts = [
          { body: () => on, method: "PATCH", path: "" },
          { body: userResource, method: "PUT", path: "" },
          { body: () => on, method: "PATCH", path: "?attributes=userName" },
        ] as const;
        for (const [index, start] of starts.entries()) {
          const email = `late${String(index)}@${domain}`;
          const { scimId } = await create(email, { extra: { active: false }, token });
          const send = (method: "PATCH" | "PUT", body: Schema.JsonObject, query = "") =>
            app.scim(`/Users/${scimId}${query}`, { body, method, token });
          const update = { ...userResource(email), active: false, displayName: "Not Yet" };
          expect((await send("PUT", update)).status).toBe(200);
          expect(await linksTo(workspace, email)).toHaveLength(0);

          // An activation that is refused mails nobody.
          const outside = userResource("late@outside.example");
          expect((await send("PUT", outside)).status).toBe(403);
          expect(await linksTo(workspace, email)).toHaveLength(0);

          expect((await send(start.method, start.body(email), start.path)).status).toBe(200);
          expect(await linksTo(workspace, email)).toHaveLength(1);

          // Later updates don't mail them again.
          expect((await send(start.method, start.body(email), start.path)).status).toBe(200);
          expect((await send("PUT", { ...userResource(email), title: "Lead" })).status).toBe(200);
          expect(await linksTo(workspace, email)).toHaveLength(1);

          const inbox = app.newBrowser();
          await app.openVerificationMail(email, inbox);
          expect((await inbox.session()).workspaces.map((item) => item.id)).toEqual([
            owner.workspaceId,
          ]);

          // Nor does coming back once their address is confirmed.
          expect((await send("PATCH", off)).status).toBe(200);
          expect((await send("PATCH", on)).status).toBe(200);
          expect(await linksTo(workspace, email)).toHaveLength(1);
        }
      });
    }).pipe(Effect.scoped),
  );

  it.live("creates no second account when SAML asserts a renamed address", () =>
    Effect.gen(function* () {
      const workspace = yield* scimWorkspace(postgres);
      const { app, create, domain, findUser, issueToken, owner } = workspace;
      yield* Effect.promise(async () => {
        const idp = await enableSaml(workspace);
        const token = await issueToken();
        const { scimId } = await create(`person@${domain}`, { token });
        const renamed = `Renamed@${domain}`;
        await app.scim(`/Users/${scimId}`, { body: userResource(renamed), method: "PUT", token });

        const browser = app.newBrowser();
        const response = await idp.signIn(browser, owner.workspaceId, {
          email: renamed.toLowerCase(),
          nameId: "person-1",
        });
        expect(response.headers.get("location")).toContain("error=email_changed_in_directory");
        expect((await browser.session()).authenticated).toBe(false);
        expect(await findUser(renamed.toLowerCase())).toBeNull();
      });
    }).pipe(Effect.scoped),
  );

  it.live("lets someone from the directory choose a password by signing up", () =>
    Effect.gen(function* () {
      const { app, create, domain, issueToken, owner, verifyDomain } = yield* scimWorkspace(
        postgres,
        { nodeEnv: "production" },
      );
      yield* Effect.promise(async () => {
        await verifyDomain();
        const email = `person@${domain}`;
        const { userId } = await create(email, { token: await issueToken() });
        const browser = app.newBrowser();
        const signedUp = await browser.send("/api/auth/sign-up/email", {
          body: { email, name: "Ana", password: PASSWORD },
        });
        expect(signedUp.status).toBe(200);
        await app.openVerificationMail(email, browser);

        const other = app.newBrowser();
        const response = await other.send("/api/auth/sign-in/email", {
          body: { email, password: PASSWORD },
        });
        expect(response.status).toBe(200);
        const session = await other.session();
        expect(session.user?.id).toBe(userId);
        expect(session.workspaces.map((item) => item.id)).toEqual([owner.workspaceId]);
      });
    }).pipe(Effect.scoped),
  );

  for (const [mail, which] of [
    ["the directory's mail", 0],
    ["the sign-up mail", 1],
  ] as const) {
    it.live(`keeps a password chosen elsewhere when ${mail} opens in another browser`, () =>
      Effect.gen(function* () {
        const person = yield* newPerson(postgres);
        const { app, links, openLink, signIn, signUp, userId } = person;
        yield* Effect.promise(async () => {
          const laptop = app.newBrowser();
          await signUp(laptop, PASSWORD);
          const phone = app.newBrowser();
          expect(await openLink(phone, (await links())[which])).toBe(
            `${APP_URL}/login?confirm=email`,
          );
          expect((await phone.session()).authenticated).toBe(false);
          // Nothing is confirmed yet, and only the browser that opened the link can go on.
          expect(await signIn(laptop, PASSWORD)).toBe(401);
          expect(await signIn(phone, "NotThePassword!1")).toBe(401);

          expect(await signIn(phone, PASSWORD)).toBe(200);
          expect((await phone.session()).user).toMatchObject({ emailVerified: true, id: userId });
          expect(await signIn(laptop, PASSWORD)).toBe(200);
        });
      }).pipe(Effect.scoped),
    );
  }

  it.live("never lets in a password someone else chose for a person from the directory", () =>
    Effect.gen(function* () {
      const { app, links, openLink, signIn, signUp } = yield* newPerson(postgres);
      yield* Effect.promise(async () => {
        const stranger = app.newBrowser();
        await signUp(stranger, "SomeoneElse!2026");
        const inbox = app.newBrowser();
        await openLink(inbox, (await links())[0]);
        expect((await inbox.session()).authenticated).toBe(false);

        // The page says what to do: create the account with your own password.
        await signUp(inbox, PASSWORD);
        await signUp(stranger, "SomeoneElse!2026");
        await openLink(inbox, (await links()).at(-1));
        expect((await inbox.session()).user?.emailVerified).toBe(true);
        expect(await signIn(stranger, "SomeoneElse!2026")).toBe(401);
        expect(await signIn(app.newBrowser(), PASSWORD)).toBe(200);
      });
    }).pipe(Effect.scoped),
  );

  it.live("confirms from the directory's mail alone once a sign-up was left unfinished", () =>
    Effect.gen(function* () {
      const { app, links, openLink, signIn, signUp, userId } = yield* newPerson(postgres);
      yield* Effect.promise(async () => {
        const stranger = app.newBrowser();
        await signUp(stranger, "SomeoneElse!2026");
        await app.adapter.updateMany({
          model: "verification",
          update: { expiresAt: new Date(Date.now() - 1000) },
          where: [{ field: "identifier", value: `signup-password-${userId}` }],
        });
        const inbox = app.newBrowser();
        await openLink(inbox, (await links())[0]);
        expect((await inbox.session()).user).toMatchObject({ emailVerified: true, id: userId });
        expect(await signIn(stranger, "SomeoneElse!2026")).toBe(401);
      });
    }).pipe(Effect.scoped),
  );
};

describe("SCIM lifecycle", () => {
  suite(undefined);
});

describe.skipIf(!postgresUrl)("SCIM lifecycle on PostgreSQL", () => {
  suite(postgresUrl);

  it.live("deletes at startup what an earlier version left of deleted workspaces", () =>
    Effect.gen(function* () {
      const erased = yield* filledDirectory(postgresUrl);
      const kept = yield* filledDirectory(postgresUrl);
      yield* erased.app.store.deleteWorkspaceData(erased.owner.workspaceId);
      yield* Effect.promise(async () => {
        expect(await erased.rows()).toEqual(FILLED);
      });

      yield* makeIdentityApp({ postgresUrl: postgresUrl ?? "" });

      yield* Effect.promise(async () => {
        expect(await erased.rows()).toEqual(EMPTY);
        expect(await erased.accounts()).toEqual([false, true, true, false]);
        expect(await kept.rows()).toEqual(FILLED);
      });
    }).pipe(Effect.scoped),
  );

  it.live("takes accounts created by earlier versions out of the directory's hands", () =>
    Effect.gen(function* () {
      const workspace = yield* scimWorkspace(postgresUrl);
      const { app, create, domain, findUser, issueToken, roleOf } = workspace;
      const email = `person@${domain}`;
      const renamed = {
        ...userResource(`renamed@${domain}`),
        externalId: "person-1",
      };
      const { scimId, token, userId } = yield* Effect.promise(async () => {
        await workspace.verifyDomain();
        const issued = await issueToken();
        const person = await create(email, { extra: { externalId: "person-1" }, token: issued });
        await app.openVerificationMail(email, app.newBrowser());
        await app.signUp(renamed.userName);
        await app.adapter.update({
          model: "scimSubject",
          update: { profileSourceId: person.scimId },
          where: [{ field: "userId", value: person.userId }],
        });

        return { ...person, token: issued };
      });
      const restart = makeIdentityApp({ postgresUrl: postgresUrl ?? "" });

      yield* restart;
      yield* Effect.promise(async () => {
        const row = await app.adapter.findOne<object>({
          model: "scimSubject",
          where: [{ field: "userId", value: userId }],
        });
        expect(Schema.decodeUnknownSync(SubjectRow)(row).profileSourceId).toBeNull();
        const update = await app.scim(`/Users/${scimId}`, { body: renamed, method: "PUT", token });
        expect(update.status).toBe(200);
        expect((await app.scim(`/Users/${scimId}`, { method: "DELETE", token })).status).toBe(204);
        await app.adapter.update({
          model: "scimIdentityTombstone",
          update: { profile: "manage" },
          where: [{ field: "userId", value: userId }],
        });
      });
      yield* restart;
      yield* Effect.promise(async () => {
        expect((await app.scim("/Users", { body: renamed, method: "POST", token })).status).toBe(
          201,
        );
        expect(await roleOf(userId)).toBe("editor");
        expect((await findUser(email))?.id).toBe(userId);
      });
    }).pipe(Effect.scoped),
  );
});
