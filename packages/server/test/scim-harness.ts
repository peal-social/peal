import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import type { TestBrowser } from "./identity-harness.ts";
import { makeIdentityApp, readJson } from "./identity-harness.ts";

const TokenBody = Schema.Struct({ token: Schema.String });
const ScimUser = Schema.Struct({ active: Schema.Boolean, id: Schema.String });

const UserRow = Schema.Struct({
  email: Schema.String,
  emailVerified: Schema.Boolean,
  id: Schema.String,
});

const MembersBody = Schema.Struct({ members: Schema.Record(Schema.String, Schema.String) });

export const userResource = (email: string, extra: Readonly<Record<string, Schema.Json>> = {}) => ({
  active: true,
  displayName: "Directory Person",
  emails: [{ primary: true, value: email }],
  schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
  userName: email,
  ...extra,
});

export const patch = (...operations: readonly Schema.JsonObject[]) => ({
  Operations: operations,
  schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
});

/** A workspace whose owner can verify its domain and connect a directory. */
export const scimWorkspace = (
  postgres: string | undefined,
  config: Partial<ServerConfigValues> = {},
) =>
  Effect.gen(function* () {
    const app = yield* makeIdentityApp({
      config,
      ...(postgres !== undefined ? { postgresUrl: postgres } : {}),
    });
    const suffix = crypto.randomUUID().slice(0, 8);
    const domain = `directory-${suffix}.example`;

    return yield* Effect.promise(async () => {
      const owner = await app.signUpOwner(`owner@${domain}`, `scim-${suffix}`);
      const { browser, workspaceId } = owner;
      const verifyDomain = async () => {
        const saved = await app.putSaml(browser, workspaceId, { domain, enabled: false });
        await app.publishTxtAndVerify(browser, {
          domain,
          token: saved.verificationToken,
          workspaceId,
        });
      };
      const issueToken = async () => {
        const response = await app.rotateScimToken(browser, workspaceId);
        expect(response.status).toBe(200);

        return (await readJson(response, TokenBody)).token;
      };
      const create = async (
        email: string,
        {
          extra,
          token,
        }: { readonly extra?: Readonly<Record<string, Schema.Json>>; readonly token: string },
      ) => {
        const response = await app.scim("/Users", {
          body: userResource(email, extra),
          method: "POST",
          token,
        });
        expect(response.status).toBe(201);
        const user = await findUser(email);

        return { scimId: (await readJson(response, ScimUser)).id, userId: user?.id ?? "" };
      };
      const findUser = async (email: string) => {
        const row = await app.adapter.findOne<object>({
          model: "user",
          where: [{ field: "email", value: email }],
        });

        return row === null ? null : Schema.decodeUnknownSync(UserRow)(row);
      };
      const listedMembers = async () => {
        const response = await browser.send(`/v1/WorkspaceMembers/${workspaceId}`, {
          headers: { "x-peal-workspace-id": workspaceId },
        });
        expect(response.status).toBe(200);

        return (await readJson(response, MembersBody)).members;
      };
      /** Reads the list until it says this, because a view follows a change a moment later. */
      const expectListedMembers = async (expected: Readonly<Record<string, string>>) => {
        let listed = await listedMembers();
        for (let index = 0; index < 100 && !Bun.deepEquals(listed, expected); index += 1) {
          await Bun.sleep(20);
          listed = await listedMembers();
        }
        expect(listed).toEqual(expected);
      };
      const command = async (
        name: string,
        input: Readonly<Record<string, string>>,
        by: TestBrowser = browser,
      ) =>
        await by.send(`/v1/${name}`, {
          body: { input: { ...input, workspaceId } },
          headers: { "x-peal-workspace-id": workspaceId },
        });
      const roleOf = async (userId: string) =>
        (await app.membershipOf(workspaceId, userId))?.role ?? null;

      return {
        app,
        command,
        create,
        domain,
        expectListedMembers,
        findUser,
        issueToken,
        listedMembers,
        owner,
        roleOf,
        verifyDomain,
      };
    });
  });
