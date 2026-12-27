import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { TestBrowser } from "./identity-harness.ts";
import { PASSWORD, readJson } from "./identity-harness.ts";
import { patch, scimWorkspace } from "./scim-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const InvitationsBody = Schema.Struct({
  invitations: Schema.Record(Schema.String, Schema.Struct({ email: Schema.String })),
});

/** A workspace, and a second person with a confirmed address who can be invited to it. */
const teamWorkspace = (postgres: string | undefined) =>
  Effect.gen(function* () {
    const team = yield* scimWorkspace(postgres);
    const { app, command, domain, owner } = team;
    const ana = yield* Effect.promise(async () => {
      const person = await app.signUp(`ana@${domain}`);
      await app.adapter.update({
        model: "user",
        update: { emailVerified: true },
        where: [{ field: "id", value: person.userId }],
      });

      return person;
    });
    const invite = async (invitationId: string, email = ana.email) => {
      const response = await command("InviteMember", { email, invitationId, role: "owner" });
      expect(response.status).toBe(200);
    };
    const accept = async (invitationId: string) =>
      (
        await command(
          "AcceptInvitation",
          { email: ana.email, invitationId, userId: ana.userId },
          ana.browser,
        )
      ).status;
    const pendingInvitations = async () => {
      const response = await owner.browser.send(`/v1/WorkspaceMembers/${owner.workspaceId}`, {
        headers: { "x-peal-workspace-id": owner.workspaceId },
      });

      return Object.keys((await readJson(response, InvitationsBody)).invitations);
    };
    const deleteAccount = async (browser: TestBrowser) =>
      (await browser.send("/api/auth/delete-user", { body: { password: PASSWORD } })).status;

    return { ...team, accept, ana, deleteAccount, invite, pendingInvitations };
  });

const suite = (postgres: string | undefined) => {
  it.live("someone removed cannot come back with another invitation", () =>
    Effect.gen(function* () {
      const team = yield* teamWorkspace(postgres);
      const { accept, ana, command, expectListedMembers, invite, owner, roleOf } = team;
      yield* Effect.promise(async () => {
        await invite("inv_first");
        await invite("inv_resent", ana.email.toUpperCase());
        expect(await accept("inv_first")).toBe(200);
        // Sent by mistake to someone who is a member already.
        await invite("inv_extra");
        await invite("inv_someone_else", "someone.else@peal.example");

        expect((await command("RemoveMember", { userId: ana.userId })).status).toBe(200);
        expect(await accept("inv_resent")).not.toBe(200);
        expect(await accept("inv_extra")).not.toBe(200);
        expect(await roleOf(ana.userId)).toBeNull();
        await expectListedMembers({ [owner.userId]: "owner" });
        expect(await team.pendingInvitations()).toEqual(["inv_someone_else"]);

        await invite("inv_back");
        expect(await accept("inv_back")).toBe(200);
        expect(await roleOf(ana.userId)).toBe("owner");
      });
    }).pipe(Effect.scoped),
  );

  it.live("someone deactivated by the directory loses their invitations too", () =>
    Effect.gen(function* () {
      const team = yield* teamWorkspace(postgres);
      const { app, domain, invite, owner, pendingInvitations } = team;
      yield* Effect.promise(async () => {
        await team.verifyDomain();
        const token = await team.issueToken();
        const email = `synced@${domain}`;
        await invite("inv_before_sync", email);
        const { scimId, userId } = await team.create(email, { token });
        await team.expectListedMembers({ [owner.userId]: "owner", [userId]: "editor" });

        const off = patch({ op: "replace", path: "active", value: false });
        expect(
          (await app.scim(`/Users/${scimId}`, { body: off, method: "PATCH", token })).status,
        ).toBe(200);
        await team.expectListedMembers({ [owner.userId]: "owner" });
        expect(await pendingInvitations()).toEqual([]);
      });
    }).pipe(Effect.scoped),
  );

  it.live("a co-owner who deleted their account no longer counts as an owner", () =>
    Effect.gen(function* () {
      const team = yield* teamWorkspace(postgres);
      const { ana, command, invite, owner, roleOf } = team;
      yield* Effect.promise(async () => {
        await invite("inv_owner");
        expect(await team.accept("inv_owner")).toBe(200);
        expect(await team.deleteAccount(ana.browser)).toBe(200);
        await team.expectListedMembers({ [owner.userId]: "owner" });

        const { userId } = owner;
        for (const [name, input] of [
          ["ChangeMemberRole", { role: "editor", userId }],
          ["RemoveMember", { userId }],
        ] as const) {
          const refused = await command(name, input);
          expect(refused.status).not.toBe(200);
          expect(await refused.text()).toContain("LastOwnerRequired");
        }
        expect(await roleOf(userId)).toBe("owner");
      });
    }).pipe(Effect.scoped),
  );

  it.live("keeps the account of someone the workspace counts as its last owner", () =>
    Effect.gen(function* () {
      const team = yield* teamWorkspace(postgres);
      const { ana, app, owner, roleOf } = team;
      yield* Effect.promise(async () => {
        // The other owner stepped down a moment ago, and their row doesn't say so yet.
        await app.saveMembership({
          email: ana.email,
          mfaEnabled: false,
          name: "Synthetic Person",
          role: "owner",
          userId: ana.userId,
          workspaceId: owner.workspaceId,
        });

        expect(await team.deleteAccount(owner.browser)).toBe(409);
        expect((await owner.browser.session()).authenticated).toBe(true);
        expect(await roleOf(owner.userId)).toBe("owner");
        await team.expectListedMembers({ [owner.userId]: "owner" });
      });
    }).pipe(Effect.scoped),
  );
};

describe("people who leave a workspace", () => suite(undefined));

describe.skipIf(!postgresUrl)("people who leave a workspace, on PostgreSQL", () => {
  suite(postgresUrl);
});
