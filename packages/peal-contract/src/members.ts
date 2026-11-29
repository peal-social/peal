import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const ifRole = (role: string) =>
  count.annotateKey({
    description: `How many would stop working if the member became ${role}.`,
  });

export const ApiKeysAtStakeSchema = Schema.Struct({
  removal: count.annotateKey({
    description: "How many would stop working if the member were removed.",
  }),
  roles: Schema.Struct({
    admin: ifRole("an admin"),
    contributor: ifRole("a contributor"),
    editor: ifRole("an editor"),
    owner: ifRole("an owner"),
    viewer: ifRole("a viewer"),
  }).annotateKey({
    description:
      "By role, how many would stop working if the member's role became that one: a key whose permissions the new role does not hold is revoked.",
  }),
}).annotate({
  description:
    "How many of the API keys a member made would stop working if they were removed or given another role. Keys made before Peal recorded their maker are not counted, as they stay.",
  identifier: "ApiKeysAtStake",
});

export type ApiKeysAtStake = typeof ApiKeysAtStakeSchema.Type;

export const WorkspaceMemberSchema = Schema.Struct({
  apiKeysAtStake: Schema.optionalKey(ApiKeysAtStakeSchema).annotateKey({
    description:
      "What removing the member or changing their role would revoke of the API keys they made. Only a reader who may manage members (member:update) gets it.",
  }),
  email: Schema.String.annotate({ format: "email" }).annotateKey({
    description: "The member's email address.",
  }),
  joinedAt: InstantSchema.annotateKey({
    description: "When the member joined the workspace, in UTC (ISO 8601).",
  }),
  name: Schema.String.annotateKey({ description: "The member's name." }),
  role: Schema.String.annotateKey({
    description:
      "The member's role in the workspace: `owner`, `admin`, `editor`, `contributor` or `viewer`.",
  }),
  twoStepEnabled: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Whether the member's account has two-step verification on. Only a reader who may manage members (member:update) gets it.",
  }),
  userId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the member's user account.",
  }),
}).annotate({
  description: "Someone who belongs to the workspace, with their role there.",
  identifier: "WorkspaceMember",
});

export type WorkspaceMember = typeof WorkspaceMemberSchema.Type;

/**
 * Who belongs to a workspace. Changing a member's role and removing a
 * member go through the sign-in service's organization routes, under
 * /api/auth.
 */
export class MembersApi extends HttpApiGroup.make("workspace.members")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden],
      headers: workspaceHeaders,

      success: Schema.Array(WorkspaceMemberSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's members, in the order they joined, with their name, email address and role, and, to a member who may manage members (member:update), whether each one's account has two-step verification on and how many of the API keys they made would stop working if they were removed or given another role. Every member may see them, as the workspace's settings show them; an API key may not, as members' addresses are not a script's to read.",
        externalDocs: docsLink("/guides/workspace", "Workspace settings"),
        summary: "List members",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/workspace/members") {}
