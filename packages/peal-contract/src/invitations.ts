import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { AlreadyMember } from "./already-member.ts";
import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { InvitationNotFound } from "./invitation-not-found.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { RoleSchema } from "./role.ts";
import { TooManyInvitations } from "./too-many-invitations.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

export const InvitationSchema = Schema.Struct({
  createdAt: InstantSchema.annotateKey({
    description: "When the invitation was sent, in UTC (ISO 8601).",
  }),
  email: Schema.String.annotate({ format: "email" }).annotateKey({
    description: "The address the invitation was sent to.",
  }),
  expiresAt: InstantSchema.annotateKey({
    description:
      "When the invitation's link stops working, in UTC (ISO 8601). An invitation past it stays pending until it is sent again or revoked.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The invitation's id.",
  }),
  inviterId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The user id of the member who sent the invitation.",
  }),
  role: Schema.String.annotateKey({
    description:
      "The role the invitee gets on joining: `owner`, `admin`, `editor`, `contributor` or `viewer`.",
  }),
}).annotate({
  description:
    "An invitation to join the workspace, still waiting for an answer.",
  identifier: "Invitation",
});

export type Invitation = typeof InvitationSchema.Type;

// An address, as far as a request can tell: the sign-in service checks it
// further, and the email it sends settles it.
const EmailAddressSchema = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u, {
    expected: "an email address",
  })
);

export const NewInvitationSchema = Schema.Struct({
  email: EmailAddressSchema.annotate({ format: "email" }).annotateKey({
    description:
      "The address to invite, 254 characters at most. Peal emails the invitation's link there.",
  }),
  role: RoleSchema.annotateKey({
    description:
      "The role the invitee gets on joining. Only owners invite owners.",
  }),
}).annotate({
  description: "Whom to invite, and the role they get on joining.",
  identifier: "NewInvitation",
});

export type NewInvitation = typeof NewInvitationSchema.Type;

/**
 * Who is invited to a workspace. Accepting and declining an invitation go
 * through the sign-in service's organization routes, under /api/auth, as
 * the invitee, from the link the invitation emailed.
 */
export class InvitationsApi extends HttpApiGroup.make("workspace.invitations")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden],
      headers: workspaceHeaders,

      success: Schema.Array(InvitationSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's pending invitations, oldest first, expired ones included. Needs invitation:create, as an invitation's id opens its link, and a member rather than an API key; invitations to the owner role are listed to owners only.",
        externalDocs: docsLink("/guides/workspace", "Workspace settings"),
        summary: "List invitations",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        AlreadyMember,
        TooManyInvitations,
        PlanLimitReached,
        HttpApiError.BadRequest,
      ],
      headers: workspaceHeaders,

      payload: NewInvitationSchema,
      success: InvitationSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Invites someone to the workspace with a role: Peal emails them a link that works for 7 days, in their language when they have an account, in the inviter's otherwise. A pending invitation to the same address is revoked, and its link stops working. Only owners invite owners. On a server that bills, the members and the other pending invitations must leave room in the workspace's plan (PlanLimitReached). Needs invitation:create, and a member in person: not an API key, nor staff impersonating one.",
        externalDocs: docsLink("/guides/workspace", "Workspace settings"),
        summary: "Invite someone",
      })
    ),
    HttpApiEndpoint.delete("revoke", "/:invitationId", {
      error: [Forbidden, InvitationNotFound],
      headers: workspaceHeaders,
      params: {
        invitationId: Schema.String.annotate({
          description:
            "The invitation's id, as `workspace.invitations.list` answers it.",
          format: "uuid",
        }),
      },
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Revokes a pending invitation of the workspace: its link stops working at once. Needs invitation:cancel, and a member in person: not an API key, nor staff impersonating one.",
        summary: "Revoke an invitation",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/workspace/invitations") {}
