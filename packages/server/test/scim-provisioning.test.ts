import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeIdentityProvider, readJson } from "./identity-harness.ts";
import { patch, scimWorkspace, userResource } from "./scim-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const ScimError = Schema.Struct({ detail: Schema.String, schemas: Schema.Array(Schema.String) });

const suite = (postgres: string | undefined) => {
  it.live("needs a verified domain before directory sync can be turned on", () =>
    Effect.gen(function* () {
      const { app, domain, issueToken, owner, verifyDomain } = yield* scimWorkspace(postgres);
      yield* Effect.promise(async () => {
        const { browser, workspaceId } = owner;
        const toggle = async (enabled: boolean) =>
          (await browser.send(`/api/enterprise/${workspaceId}/scim/toggle`, { body: { enabled } }))
            .status;

        expect((await app.rotateScimToken(browser, workspaceId)).status).toBe(409);
        expect(await toggle(true)).toBe(409);
        await app.putSaml(browser, workspaceId, { domain, enabled: false });
        expect((await app.rotateScimToken(browser, workspaceId)).status).toBe(409);

        await verifyDomain();
        await issueToken();
        expect(await toggle(false)).toBe(200);
        expect(await toggle(true)).toBe(200);
      });
    }).pipe(Effect.scoped),
  );

  it.live("refuses every write that puts an address outside the verified domain", () =>
    Effect.gen(function* () {
      const workspace = yield* scimWorkspace(postgres);
      const { app, create, domain, findUser, issueToken, verifyDomain } = workspace;
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const { scimId, userId } = await create(`Person@${domain.toUpperCase()}`.toLowerCase(), {
          token,
        });
        const outside = `victim-${userId.slice(0, 8).toLowerCase()}@elsewhere.example`;

        const creates = [
          userResource(outside),
          userResource(outside, { active: false }),
          userResource(outside, { externalId: "ext-1" }),
          userResource(outside.toUpperCase()),
          userResource(`x@sub.${domain}`),
          userResource(`${outside},x@${domain}`),
          { schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: outside },
          { ...userResource(outside), userName: `person2@${domain}` },
        ];
        for (const resource of creates) {
          const response = await app.scim("/Users", { body: resource, method: "POST", token });
          expect([400, 403]).toContain(response.status);
        }
        expect(await findUser(outside)).toBeNull();

        const updates: readonly (readonly [string, Schema.Json])[] = [
          ["PUT", userResource(outside)],
          ["PUT", { ...userResource(outside), userName: `person@${domain}` }],
          [
            "PATCH",
            patch({ op: "replace", path: "emails", value: [{ primary: true, value: outside }] }),
          ],
          [
            "PATCH",
            patch({ op: "replace", path: "emails[primary eq true].value", value: outside }),
          ],
          ["PATCH", patch({ op: "Replace", path: "EMAILS.Value", value: outside })],
          [
            "PATCH",
            patch({ op: "replace", value: { emails: [{ primary: true, value: outside }] } }),
          ],
          [
            "PATCH",
            patch({
              op: "replace",
              path: "urn:ietf:params:scim:schemas:core:2.0:User:emails.value",
              value: outside,
            }),
          ],
        ];
        for (const [method, body] of updates) {
          const response = await app.scim(`/Users/${scimId}`, { body, method, token });
          expect(response.status).toBe(403);
          expect((await readJson(response, ScimError)).detail).toContain(domain);
        }
        expect(await findUser(outside)).toBeNull();
        expect(await workspace.roleOf(userId)).toBe("editor");
      });
    }).pipe(Effect.scoped),
  );

  it.live("never changes the address someone signs in with", () =>
    Effect.gen(function* () {
      const { app, create, domain, findUser, issueToken, verifyDomain } =
        yield* scimWorkspace(postgres);
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const email = `person@${domain}`;
        const { scimId, userId } = await create(email, {
          extra: { externalId: "person-1" },
          token,
        });
        await app.newBrowser().send("/api/auth/send-verification-email", { body: { email } });
        await app.openVerificationMail(email, app.newBrowser());
        const expected = { email, emailVerified: true, id: userId };
        expect(await findUser(email)).toEqual(expected);

        const renamed = `renamed@${domain}`;
        const put = await app.scim(`/Users/${scimId}`, {
          body: userResource(renamed, { externalId: "person-1" }),
          method: "PUT",
          token,
        });
        expect(put.status).toBe(200);
        expect(await findUser(email)).toEqual(expected);

        const patched = await app.scim(`/Users/${scimId}`, {
          body: patch({ op: "replace", path: "emails.value", value: `again@${domain}` }),
          method: "PATCH",
          token,
        });
        expect(patched.status).toBe(200);
        expect(await findUser(email)).toEqual(expected);

        // Deleting the directory entry and adding it back under the same external id.
        expect((await app.scim(`/Users/${scimId}`, { method: "DELETE", token })).status).toBe(204);
        const readded = await app.scim("/Users", {
          body: userResource(renamed, { externalId: "person-1" }),
          method: "POST",
          token,
        });
        expect(readded.status).toBe(201);
        expect(await findUser(email)).toEqual(expected);
        expect(await findUser(renamed)).toBeNull();
      });
    }).pipe(Effect.scoped),
  );

  it.live("lists provisioned members so an owner can demote and remove them", () =>
    Effect.gen(function* () {
      const {
        app,
        command,
        create,
        domain,
        issueToken,
        expectListedMembers,
        owner,
        roleOf,
        verifyDomain,
      } = yield* scimWorkspace(postgres);
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const { scimId, userId } = await create(`person@${domain}`, { token });
        await expectListedMembers({ [owner.userId]: "owner", [userId]: "editor" });
        expect(await roleOf(userId)).toBe("editor");

        expect((await command("ChangeMemberRole", { role: "approver", userId })).status).toBe(200);
        expect(await roleOf(userId)).toBe("approver");
        const synced = await app.scim(`/Users/${scimId}`, {
          body: patch({ op: "replace", path: "displayName", value: "New Name" }),
          method: "PATCH",
          token,
        });
        expect(synced.status).toBe(200);
        expect(await roleOf(userId)).toBe("approver");

        expect((await command("RemoveMember", { userId })).status).toBe(200);
        expect(await roleOf(userId)).toBeNull();
        await expectListedMembers({ [owner.userId]: "owner" });
      });
    }).pipe(Effect.scoped),
  );

  it.live("deactivating or deleting someone in the directory removes the member", () =>
    Effect.gen(function* () {
      const {
        app,
        command,
        create,
        domain,
        issueToken,
        expectListedMembers,
        owner,
        roleOf,
        verifyDomain,
      } = yield* scimWorkspace(postgres);
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const first = await create(`first@${domain}`, { token });
        const second = await create(`second@${domain}`, { token });
        const off = patch({ op: "replace", path: "active", value: false });

        // Removing access keeps working while the domain is waiting for a new check.
        await app.putSaml(owner.browser, owner.workspaceId, {
          ...makeIdentityProvider("idp.example").samlSettings,
          enabled: false,
        });
        const blocked = await app.scim(`/Users/${first.scimId}`, {
          body: patch({ op: "replace", path: "displayName", value: "Still Here" }),
          method: "PATCH",
          token,
        });
        expect(blocked.status).toBe(403);
        expect(
          (await app.scim(`/Users/${first.scimId}`, { body: off, method: "PATCH", token })).status,
        ).toBe(200);
        expect(
          (await app.scim(`/Users/${second.scimId}`, { method: "DELETE", token })).status,
        ).toBe(204);
        await expectListedMembers({ [owner.userId]: "owner" });
        expect(await roleOf(first.userId)).toBeNull();
        expect(await roleOf(second.userId)).toBeNull();

        // The directory cannot leave the workspace without an owner.
        await verifyDomain();
        const last = await create(`last@${domain}`, { token });
        await command("ChangeMemberRole", { role: "owner", userId: last.userId });
        await command("ChangeMemberRole", { role: "editor", userId: owner.userId });
        const refused = await app.scim(`/Users/${last.scimId}`, {
          body: off,
          method: "PATCH",
          token,
        });
        expect(refused.status).toBe(409);
        expect(await roleOf(last.userId)).toBe("owner");
      });
    }).pipe(Effect.scoped),
  );

  it.live("lists members provisioned before this version after a restart", () =>
    Effect.gen(function* () {
      const {
        app,
        command,
        create,
        domain,
        issueToken,
        expectListedMembers,
        listedMembers,
        owner,
        roleOf,
        verifyDomain,
      } = yield* scimWorkspace(postgres);
      const userId = yield* Effect.promise(async () => {
        await verifyDomain();
        const person = await create(`earlier@${domain}`, { token: await issueToken() });
        // Earlier versions wrote only the membership row, so the workspace itself had no such member.
        const row = await app.membershipOf(owner.workspaceId, person.userId);
        await command("RemoveMember", { userId: person.userId });
        if (row !== null) {
          await app.saveMembership(row);
        }
        await expectListedMembers({ [owner.userId]: "owner" });

        return person.userId;
      });

      yield* app.startServer();
      yield* Effect.promise(async () => {
        for (
          let index = 0;
          index < 100 && (await listedMembers())[userId] === undefined;
          index += 1
        ) {
          await Bun.sleep(50);
        }
        expect((await listedMembers())[userId]).toBe("editor");
        expect((await command("RemoveMember", { userId })).status).toBe(200);
        expect(await roleOf(userId)).toBeNull();
      });
    }).pipe(Effect.scoped),
  );
};

describe("SCIM provisioning", () => {
  suite(undefined);
});

describe.skipIf(!postgresUrl)("SCIM provisioning on PostgreSQL", () => {
  suite(postgresUrl);
});
