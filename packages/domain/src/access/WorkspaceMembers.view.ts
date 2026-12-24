import * as Domain from "@alchemy.run/domain";
import { WorkspaceRole } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import {
  PendingInvitation,
  removeInvitation,
  removeInvitations,
  Workspace,
} from "./Workspace.aggregate.ts";
import { WorkspaceName, WorkspaceSlug } from "./Workspace.command.ts";

export const WorkspaceMembersViewState = Schema.Struct({
  erased: Schema.Boolean,
  invitations: Schema.Record(Schema.String, PendingInvitation),
  members: Schema.Record(Schema.String, WorkspaceRole),
  name: Schema.NullOr(WorkspaceName),
  slug: Schema.NullOr(WorkspaceSlug),
  timeZone: Schema.NullOr(TimeZone),
});

export class WorkspaceMembers extends Domain.View("WorkspaceMembers", {
  events: [],
  evolve: {
    InvitationAccepted: (view, event) => ({
      ...view,
      invitations: removeInvitations(
        removeInvitation(view.invitations, event.invitationId),
        event.withdrawnInvitationIds,
      ),
      members: { ...view.members, [event.userId]: event.role },
    }),
    InvitationRevoked: (view, event) => ({
      ...view,
      invitations: removeInvitation(view.invitations, event.invitationId),
    }),
    MemberInvited: (view, event, { at }) => ({
      ...view,
      invitations: {
        ...view.invitations,
        [event.invitationId]: { email: event.email, invitedAt: at, role: event.role },
      },
    }),
    MemberProvisioned: (view, event) => ({
      ...view,
      members: { ...view.members, [event.userId]: event.role },
    }),
    MemberRemoved: (view, event) => ({
      ...view,
      invitations: removeInvitations(view.invitations, event.withdrawnInvitationIds),
      members: Record.remove(view.members, event.userId),
    }),
    MemberRoleChanged: (view, event) => ({
      ...view,
      members: { ...view.members, [event.userId]: event.role },
    }),
    WorkspaceCreated: (_, event) => ({
      erased: false,
      invitations: {},
      members: { [event.ownerId]: "owner" as const },
      name: event.name,
      slug: event.slug,
      timeZone: event.timeZone,
    }),
    WorkspaceErased: () => ({
      erased: true,
      invitations: {},
      members: {},
      name: null,
      slug: null,
      timeZone: null,
    }),
    WorkspaceRenamed: (view, event) => ({
      ...view,
      name: event.name,
      timeZone: event.timeZone,
    }),
  },
  from: [Workspace],
  initial: {
    erased: false,
    invitations: {},
    members: {},
    name: null,
    slug: null,
    timeZone: null,
  },
  key: Workspace,
  middleware: [Session],
  rejects: [Forbidden],
  state: WorkspaceMembersViewState,
}) {}

export const WorkspaceMembersLive = WorkspaceMembers.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key.id, "workspace:read", "workspace:read");
    }),
  ),
);
