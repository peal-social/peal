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
      const ws = yield* scimWorkspace(postgres);
      const { app, create, domain, findUser, issueToken, verifyDomain } = ws;
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const { scimId, userId } = await create(
          token,
          `Person@${domain.toUpperCase()}`.toLowerCase(),
        );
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
          const res = await app.scim(token, "POST", "/Users", resource);
          expect([400, 403]).toContain(res.status);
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
          const res = await app.scim(token, method, `/Users/${scimId}`, body);
          expect(res.status).toBe(403);
          expect((await readJson(res, ScimError)).detail).toContain(domain);
        }
        expect(await findUser(outside)).toBeNull();
        expect(await ws.roleOf(userId)).toBe("editor");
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
        const { scimId, userId } = await create(token, email, { externalId: "person-1" });
        await app.newBrowser().send("/api/auth/send-verification-email", { body: { email } });
        await app.openVerificationMail(email, app.newBrowser());
        const expected = { email, emailVerified: true, id: userId };
        expect(await findUser(email)).toEqual(expected);

        const renamed = `renamed@${domain}`;
        const put = await app.scim(
          token,
          "PUT",
          `/Users/${scimId}`,
          userResource(renamed, { externalId: "person-1" }),
        );
        expect(put.status).toBe(200);
        expect(await findUser(email)).toEqual(expected);

        const patched = await app.scim(
          token,
          "PATCH",
          `/Users/${scimId}`,
          patch({ op: "replace", path: "emails.value", value: `again@${domain}` }),
        );
        expect(patched.status).toBe(200);
        expect(await findUser(email)).toEqual(expected);

        // Deleting the directory entry and adding it back under the same external id.
        expect((await app.scim(token, "DELETE", `/Users/${scimId}`)).status).toBe(204);
        const readded = await app.scim(
          token,
          "POST",
          "/Users",
          userResource(renamed, { externalId: "person-1" }),
        );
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
        listedMembers,
        owner,
        roleOf,
        verifyDomain,
      } = yield* scimWorkspace(postgres);
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const { scimId, userId } = await create(token, `person@${domain}`);
        expect(await listedMembers()).toEqual({ [owner.userId]: "owner", [userId]: "editor" });
        expect(await roleOf(userId)).toBe("editor");

        expect((await command("ChangeMemberRole", { role: "approver", userId })).status).toBe(200);
        expect(await roleOf(userId)).toBe("approver");
        const synced = await app.scim(
          token,
          "PATCH",
          `/Users/${scimId}`,
          patch({ op: "replace", path: "displayName", value: "New Name" }),
        );
        expect(synced.status).toBe(200);
        expect(await roleOf(userId)).toBe("approver");

        expect((await command("RemoveMember", { userId })).status).toBe(200);
        expect(await roleOf(userId)).toBeNull();
        expect(await listedMembers()).toEqual({ [owner.userId]: "owner" });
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
        listedMembers,
        owner,
        roleOf,
        verifyDomain,
      } = yield* scimWorkspace(postgres);
      yield* Effect.promise(async () => {
        await verifyDomain();
        const token = await issueToken();
        const first = await create(token, `first@${domain}`);
        const second = await create(token, `second@${domain}`);
        const off = patch({ op: "replace", path: "active", value: false });

        // Removing access keeps working while the domain is waiting for a new check.
        await app.putSaml(owner.browser, owner.workspaceId, {
          ...makeIdentityProvider("idp.example").samlSettings,
          enabled: false,
        });
        const blocked = await app.scim(
          token,
          "PATCH",
          `/Users/${first.scimId}`,
          patch({ op: "replace", path: "displayName", value: "Still Here" }),
        );
        expect(blocked.status).toBe(403);
        expect((await app.scim(token, "PATCH", `/Users/${first.scimId}`, off)).status).toBe(200);
        expect((await app.scim(token, "DELETE", `/Users/${second.scimId}`)).status).toBe(204);
        expect(await listedMembers()).toEqual({ [owner.userId]: "owner" });
        expect(await roleOf(first.userId)).toBeNull();
        expect(await roleOf(second.userId)).toBeNull();

        // The directory cannot leave the workspace without an owner.
        await verifyDomain();
        const last = await create(token, `last@${domain}`);
        await command("ChangeMemberRole", { role: "owner", userId: last.userId });
        await command("ChangeMemberRole", { role: "editor", userId: owner.userId });
        const refused = await app.scim(token, "PATCH", `/Users/${last.scimId}`, off);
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
        listedMembers,
        owner,
        roleOf,
        verifyDomain,
      } = yield* scimWorkspace(postgres);
      const userId = yield* Effect.promise(async () => {
        await verifyDomain();
        const person = await create(await issueToken(), `earlier@${domain}`);
        // Earlier versions wrote only the membership row, so the workspace itself had no such member.
        const row = await app.membershipOf(owner.workspaceId, person.userId);
        await command("RemoveMember", { userId: person.userId });
        if (row !== null) {
          await app.saveMembership(row);
        }
        expect(await listedMembers()).toEqual({ [owner.userId]: "owner" });

        return person.userId;
      });

      yield* app.startServer();
      yield* Effect.promise(async () => {
        for (let i = 0; i < 100 && (await listedMembers())[userId] === undefined; i += 1) {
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
