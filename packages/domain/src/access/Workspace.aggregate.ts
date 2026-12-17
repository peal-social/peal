import * as Domain from "@alchemy.run/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { WorkspaceRole } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  requireHumanOwner,
  requireSignedInHuman,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import {
  AcceptInvitation,
  ChangeMemberRole,
  CreateWorkspace,
  EmailAddress,
  EraseWorkspace,
  InvitationAccepted,
  InvitationNotFound,
  InvitationRevoked,
  InviteMember,
  LastOwnerRequired,
  MemberAlreadyExists,
  MemberInvited,
  MemberNotFound,
  MemberRemoved,
  MemberRoleChanged,
  RemoveMember,
  RenameWorkspace,
  RevokeInvitation,
  WorkspaceAlreadyExists,
  WorkspaceCreated,
  WorkspaceErased,
  WorkspaceName,
  WorkspaceNotActive,
  WorkspaceRenamed,
  WorkspaceSlug,
} from "./Workspace.command.ts";

export const PendingInvitation = Schema.Struct({
  email: EmailAddress,
  role: WorkspaceRole,
});

export const WorkspaceState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    invitations: Schema.Record(Schema.String, PendingInvitation),
    members: Schema.Record(Schema.String, WorkspaceRole),
    name: WorkspaceName,
    slug: WorkspaceSlug,
    timeZone: TimeZone,
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Erased", {}),
]);
export type WorkspaceState = typeof WorkspaceState.Type;

type ActiveWorkspace = Extract<WorkspaceState, { readonly _tag: "Active" }>;

const ownerCount = (members: Readonly<Record<string, WorkspaceRole>>): number =>
  Object.values(members).filter((role) => role === "owner").length;

const activeState = (state: WorkspaceState): Effect.Effect<ActiveWorkspace, WorkspaceNotActive> =>
  state._tag === "Active" ? Effect.succeed(state) : Effect.fail(new WorkspaceNotActive());

export class Workspace extends Domain.Aggregate("Workspace", {
  commands: [
    CreateWorkspace,
    RenameWorkspace,
    InviteMember,
    AcceptInvitation,
    RevokeInvitation,
    ChangeMemberRole,
    RemoveMember,
    EraseWorkspace,
  ],
  decide: {
    AcceptInvitation: Effect.fn(function* (state, cmd) {
      const actor = yield* requireSignedInHuman("accept an invitation");

      if (actor._tag !== "System" && actor.userId !== cmd.userId) {
        return yield* new Forbidden({ reason: "Cannot accept an invitation for another user." });
      }

      if (actor._tag !== "System") {
        if (
          actor.emailVerified !== true ||
          actor.email === undefined ||
          actor.email.trim().length === 0
        ) {
          return yield* new Forbidden({
            reason: "A verified session email is required to accept a workspace invitation.",
          });
        }
      }

      const active = yield* activeState(state);
      const pending = active.invitations[cmd.invitationId];

      if (pending === undefined) {
        return yield* new InvitationNotFound();
      }

      const expectedEmail = pending.email.trim().toLowerCase();
      const authenticatedEmail =
        actor._tag === "System"
          ? cmd.email.trim().toLowerCase()
          : (actor.email ?? "").trim().toLowerCase();

      if (
        expectedEmail !== authenticatedEmail ||
        expectedEmail !== cmd.email.trim().toLowerCase()
      ) {
        return yield* new Forbidden({
          reason: "Invitation email does not match the accepting user.",
        });
      }

      if (active.members[cmd.userId] !== undefined) {
        return yield* new MemberAlreadyExists();
      }

      return [
        new InvitationAccepted({
          email: pending.email,
          invitationId: cmd.invitationId,
          role: pending.role,
          userId: cmd.userId,
        }),
      ];
    }),
    ChangeMemberRole: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "change member roles");
      const active = yield* activeState(state);
      const currentRole = active.members[cmd.userId];

      if (currentRole === undefined) {
        return yield* new MemberNotFound();
      }

      if (currentRole === cmd.role) {
        return [];
      }

      if (currentRole === "owner" && ownerCount(active.members) <= 1) {
        return yield* new LastOwnerRequired();
      }

      return [new MemberRoleChanged({ role: cmd.role, userId: cmd.userId })];
    }),
    CreateWorkspace: Effect.fn(function* (state, cmd) {
      const actor = yield* requireSignedInHuman("create a workspace");

      if (actor._tag !== "System" && actor.userId !== cmd.ownerId) {
        return yield* new Forbidden({ reason: "Workspace owner must be the signed-in user." });
      }

      if (state._tag !== "Absent") {
        return yield* new WorkspaceAlreadyExists();
      }

      const ownerEmail =
        actor._tag === "Member" || actor._tag === "Person" ? actor.email : undefined;
      let ownerSecondFactor: boolean | undefined;
      if (actor._tag === "Person") {
        ownerSecondFactor = actor.via.secondFactor;
      } else if (actor._tag === "Member" && actor.via._tag === "Session") {
        ownerSecondFactor = actor.via.secondFactor;
      }

      return [
        new WorkspaceCreated({
          name: cmd.name,
          ...(ownerEmail !== undefined && ownerEmail.length > 0 ? { ownerEmail } : {}),
          ownerId: cmd.ownerId,
          ...(ownerSecondFactor !== undefined ? { ownerSecondFactor } : {}),
          slug: cmd.slug,
          timeZone: cmd.timeZone,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    EraseWorkspace: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(cmd.workspaceId, "erase this workspace");

      if (state._tag === "Erased") {
        return [];
      }

      yield* activeState(state);
      const erasedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [new WorkspaceErased({ erasedBy, workspaceId: cmd.workspaceId })];
    }),
    InviteMember: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(cmd.workspaceId, "invite members");
      const active = yield* activeState(state);

      if (active.invitations[cmd.invitationId] !== undefined) {
        return [];
      }

      const invitedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");
      const inviterEmail = actor._tag === "Member" ? actor.email : undefined;

      return [
        new MemberInvited({
          email: cmd.email,
          invitationId: cmd.invitationId,
          invitedBy,
          ...(inviterEmail !== undefined && inviterEmail.length > 0 ? { inviterEmail } : {}),
          role: cmd.role,
          workspaceName: active.name,
        }),
      ];
    }),
    RemoveMember: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "remove members");
      const active = yield* activeState(state);
      const currentRole = active.members[cmd.userId];

      if (currentRole === undefined) {
        return yield* new MemberNotFound();
      }

      if (currentRole === "owner" && ownerCount(active.members) <= 1) {
        return yield* new LastOwnerRequired();
      }

      return [new MemberRemoved({ userId: cmd.userId })];
    }),
    RenameWorkspace: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:manage");
      const active = yield* activeState(state);
      const nextSlug = cmd.slug ?? active.slug;

      if (
        active.name === cmd.name &&
        active.slug === nextSlug &&
        active.timeZone === cmd.timeZone
      ) {
        return [];
      }

      return [
        new WorkspaceRenamed({
          name: cmd.name,
          ...(cmd.slug !== undefined ? { slug: cmd.slug } : {}),
          timeZone: cmd.timeZone,
        }),
      ];
    }),
    RevokeInvitation: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "revoke invitations");
      const active = yield* activeState(state);

      if (active.invitations[cmd.invitationId] === undefined) {
        return yield* new InvitationNotFound();
      }

      return [new InvitationRevoked({ invitationId: cmd.invitationId })];
    }),
  },
  evolve: {
    InvitationAccepted: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            invitations: Record.remove(state.invitations, event.invitationId),
            members: { ...state.members, [event.userId]: event.role },
          }
        : state,
    InvitationRevoked: (state, event) =>
      state._tag === "Active"
        ? { ...state, invitations: Record.remove(state.invitations, event.invitationId) }
        : state,
    MemberInvited: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            invitations: {
              ...state.invitations,
              [event.invitationId]: { email: event.email, role: event.role },
            },
          }
        : state,
    MemberRemoved: (state, event) =>
      state._tag === "Active"
        ? { ...state, members: Record.remove(state.members, event.userId) }
        : state,
    MemberRoleChanged: (state, event) =>
      state._tag === "Active"
        ? { ...state, members: { ...state.members, [event.userId]: event.role } }
        : state,
    WorkspaceCreated: (_, event) => ({
      _tag: "Active" as const,
      invitations: {},
      members: { [event.ownerId]: "owner" as const },
      name: event.name,
      slug: event.slug,
      timeZone: event.timeZone,
      workspaceId: event.workspaceId,
    }),
    WorkspaceErased: () => ({ _tag: "Erased" as const }),
    WorkspaceRenamed: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            name: event.name,
            slug: event.slug ?? state.slug,
            timeZone: event.timeZone,
          }
        : state,
  },
  id: WorkspaceId,
  initial: { _tag: "Absent" },
  invariants: {
    ActiveWorkspaceAlwaysHasOwner: (state) =>
      state._tag !== "Active" || ownerCount(state.members) >= 1,
  },
  keyOf: (cmd) => cmd.workspaceId,
  reply: {
    CreateWorkspace: (state) => ({
      workspaceId: state._tag === "Active" ? state.workspaceId : WorkspaceId.make("absent"),
    }),
  },
  state: WorkspaceState,
  transitions: {
    ErasedWorkspaceStaysErased: ({ after, before }) =>
      before._tag !== "Erased" || after._tag === "Erased",
  },
}) {}
