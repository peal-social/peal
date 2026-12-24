import * as Domain from "@alchemy.run/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { WorkspaceRole } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  requireHumanOwner,
  requireSignedInHuman,
  requireSystem,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { MemberAddress } from "./MemberAddress.ts";
import {
  AcceptInvitation,
  ChangeMemberRole,
  CreateWorkspace,
  EmailAddress,
  EraseWorkspace,
  InvitationAccepted,
  InvitationId,
  InvitationNotFound,
  InvitationRevoked,
  InviteMember,
  LastOwnerRequired,
  MemberAlreadyExists,
  MemberInvited,
  MemberNotFound,
  MemberProvisioned,
  MemberRemoved,
  MemberRoleChanged,
  ProvisionMember,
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
  /** Missing on invitations sent before Peal kept the date. Those have expired. */
  invitedAt: Schema.optionalKey(Schema.DateTimeUtc),
  role: WorkspaceRole,
});
export type PendingInvitation = typeof PendingInvitation.Type;

/** How long an invitation can be accepted. */
export const invitationDays = 14;

/** When an invitation stops working, or `null` if it is too old to say. */
export const invitationExpiry = ({ invitedAt }: PendingInvitation): DateTime.Utc | null =>
  invitedAt === undefined ? null : DateTime.add(invitedAt, { days: invitationDays });

/** Whether the invitation is there and can still be accepted. */
export const hasOpenInvitation = (
  invitations: Readonly<Record<string, PendingInvitation>>,
  invitationId: string,
  now: DateTime.Utc,
): boolean => {
  const invitation = invitations[invitationId];
  const expiresAt = invitation === undefined ? null : invitationExpiry(invitation);

  return expiresAt !== null && DateTime.isGreaterThan(expiresAt, now);
};

const normalizedEmail = (email: string): string => email.trim().toLowerCase();

/**
 * The invitations sent to `email`. They end with the membership: one that outlived it would let
 * someone back in after an owner removed them.
 */
export const invitationsTo = (
  invitations: Readonly<Record<string, PendingInvitation>>,
  email: string | null,
): readonly InvitationId[] => {
  const sentTo = email === null ? null : normalizedEmail(email);

  return Object.entries(invitations).flatMap(([id, invitation]) =>
    normalizedEmail(invitation.email) === sentTo ? [InvitationId.make(id)] : [],
  );
};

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

export const ownerCount = (members: Readonly<Record<string, WorkspaceRole>>): number => {
  let count = 0;

  for (const id of Object.keys(members)) {
    if (members[id] === "owner") {
      count += 1;
    }
  }

  return count;
};

export const createOwnerMembers = (ownerId: UserId): Readonly<Record<string, WorkspaceRole>> => ({
  [ownerId]: "owner",
});

export const hasInvitation = (
  invitations: Readonly<Record<string, PendingInvitation>>,
  invitationId: string,
): boolean => invitations[invitationId] !== undefined;

export const putInvitation = (
  invitations: Readonly<Record<string, PendingInvitation>>,
  invitationId: string,
  invitation: PendingInvitation,
) => ({
  ...invitations,
  [invitationId]: invitation,
});

export const removeInvitation = (
  invitations: Readonly<Record<string, PendingInvitation>>,
  invitationId: string,
): Readonly<Record<string, PendingInvitation>> => Record.remove(invitations, invitationId);

export const removeInvitations = (
  invitations: Readonly<Record<string, PendingInvitation>>,
  invitationIds: readonly string[] = [],
): Readonly<Record<string, PendingInvitation>> =>
  Record.filter(invitations, (_, id) => !invitationIds.includes(id));

export const hasMember = (
  members: Readonly<Record<string, WorkspaceRole>>,
  userId: string,
): boolean => members[userId] !== undefined;

export const memberHasRole = (
  members: Readonly<Record<string, WorkspaceRole>>,
  userId: string,
  role: WorkspaceRole,
): boolean => members[userId] === role;

export const putMemberRole = (
  members: Readonly<Record<string, WorkspaceRole>>,
  userId: string,
  role: WorkspaceRole,
) => ({
  ...members,
  [userId]: role,
});

export const removeMemberEntry = (
  members: Readonly<Record<string, WorkspaceRole>>,
  userId: string,
): Readonly<Record<string, WorkspaceRole>> => Record.remove(members, userId);

const activeState = (state: WorkspaceState): Effect.Effect<ActiveWorkspace, WorkspaceNotActive> =>
  state._tag === "Active" ? Effect.succeed(state) : Effect.fail(new WorkspaceNotActive());

export class Workspace extends Domain.Aggregate("Workspace", {
  commands: [
    CreateWorkspace,
    RenameWorkspace,
    InviteMember,
    AcceptInvitation,
    RevokeInvitation,
    ProvisionMember,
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

      const expectedEmail = normalizedEmail(pending.email);
      const commandEmail = normalizedEmail(cmd.email);
      const authenticatedEmail =
        actor._tag === "System" ? commandEmail : normalizedEmail(actor.email ?? "");

      if (expectedEmail !== authenticatedEmail || expectedEmail !== commandEmail) {
        return yield* new Forbidden({
          reason: "Invitation email does not match the accepting user.",
        });
      }

      if (active.members[cmd.userId] !== undefined) {
        return yield* new MemberAlreadyExists();
      }

      const now = yield* DateTime.now;
      if (!hasOpenInvitation(active.invitations, cmd.invitationId, now)) {
        return yield* new Forbidden({
          reason: "This invitation has expired. Ask a workspace owner for a new one.",
        });
      }

      const others = removeInvitation(active.invitations, cmd.invitationId);

      return [
        new InvitationAccepted({
          invitationId: cmd.invitationId,
          role: pending.role,
          userId: cmd.userId,
          withdrawnInvitationIds: invitationsTo(others, pending.email),
        }),
      ];
    }),
    ChangeMemberRole: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "change member roles");
      const active = yield* activeState(state);

      if (!hasMember(active.members, cmd.userId)) {
        return yield* new MemberNotFound();
      }

      if (memberHasRole(active.members, cmd.userId, cmd.role)) {
        return [];
      }

      if (memberHasRole(active.members, cmd.userId, "owner") && ownerCount(active.members) <= 1) {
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

      return [
        new WorkspaceCreated({
          name: cmd.name,
          ownerId: cmd.ownerId,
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

      const now = yield* DateTime.now;
      if (hasOpenInvitation(active.invitations, cmd.invitationId, now)) {
        return [];
      }

      const invitedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new MemberInvited({
          email: cmd.email,
          invitationId: cmd.invitationId,
          invitedBy,
          role: cmd.role,
        }),
      ];
    }),
    ProvisionMember: Effect.fn(function* (state, cmd) {
      yield* requireSystem("provision workspace members");
      const active = yield* activeState(state);

      if (hasMember(active.members, cmd.userId)) {
        return [];
      }

      return [new MemberProvisioned({ role: cmd.role, userId: cmd.userId })];
    }),
    RemoveMember: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "remove members");
      const active = yield* activeState(state);

      // Accepted, so that removing someone again finishes a removal whose sync failed.
      if (!hasMember(active.members, cmd.userId)) {
        return [];
      }

      if (memberHasRole(active.members, cmd.userId, "owner") && ownerCount(active.members) <= 1) {
        return yield* new LastOwnerRequired();
      }

      const { email } = yield* MemberAddress;

      return [
        new MemberRemoved({
          userId: cmd.userId,
          withdrawnInvitationIds: invitationsTo(active.invitations, email),
        }),
      ];
    }),
    RenameWorkspace: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:manage");
      const active = yield* activeState(state);

      if (active.name === cmd.name && active.timeZone === cmd.timeZone) {
        return [];
      }

      return [new WorkspaceRenamed({ name: cmd.name, timeZone: cmd.timeZone })];
    }),
    RevokeInvitation: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "revoke invitations");
      const active = yield* activeState(state);

      if (!hasInvitation(active.invitations, cmd.invitationId)) {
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
            invitations: removeInvitations(
              removeInvitation(state.invitations, event.invitationId),
              event.withdrawnInvitationIds,
            ),
            members: putMemberRole(state.members, event.userId, event.role),
          }
        : state,
    InvitationRevoked: (state, event) =>
      state._tag === "Active"
        ? { ...state, invitations: removeInvitation(state.invitations, event.invitationId) }
        : state,
    MemberInvited: (state, event, { at }) =>
      state._tag === "Active"
        ? {
            ...state,
            invitations: putInvitation(state.invitations, event.invitationId, {
              email: event.email,
              invitedAt: at,
              role: event.role,
            }),
          }
        : state,
    MemberProvisioned: (state, event) =>
      state._tag === "Active"
        ? { ...state, members: putMemberRole(state.members, event.userId, event.role) }
        : state,
    MemberRemoved: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            invitations: removeInvitations(state.invitations, event.withdrawnInvitationIds),
            members: removeMemberEntry(state.members, event.userId),
          }
        : state,
    MemberRoleChanged: (state, event) =>
      state._tag === "Active"
        ? { ...state, members: putMemberRole(state.members, event.userId, event.role) }
        : state,
    WorkspaceCreated: (_, event) => ({
      _tag: "Active" as const,
      invitations: {},
      members: createOwnerMembers(event.ownerId),
      name: event.name,
      slug: event.slug,
      timeZone: event.timeZone,
      workspaceId: event.workspaceId,
    }),
    WorkspaceErased: () => ({ _tag: "Erased" as const }),
    WorkspaceRenamed: (state, event) =>
      state._tag === "Active" ? { ...state, name: event.name, timeZone: event.timeZone } : state,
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
