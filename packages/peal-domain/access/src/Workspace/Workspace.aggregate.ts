import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberInPerson, memberWith } from "peal-domain-shared/Permission";
import { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import {
  cancelInvitations,
  deleteMembers,
  deleteWorkspace,
  inviteMembers,
  manageOwners,
  secureWorkspace,
  updateMembers,
  updateWorkspace,
} from "../Grants.ts";
import { AcceptInvitation, InvitationAccepted } from "../Invitation/AcceptInvitation.command.ts";
import { AddressDigest } from "../Invitation/AddressDigest.id.ts";
import { Addressee } from "../Invitation/Addressee.context.ts";
import { Allowance } from "../Invitation/Allowance.context.ts";
import { CancelInvitation } from "../Invitation/CancelInvitation.command.ts";
import { ExpireInvitation, InvitationExpired } from "../Invitation/ExpireInvitation.command.ts";
import { InvitationId } from "../Invitation/Invitation.id.ts";
import { InvitationNotFound } from "../Invitation/InvitationNotFound.rejection.ts";
import {
  InvitationCancelled,
  InvitationSent,
  InvitationTaken,
  Invite,
  invitationDays,
  NoRoom,
  pendingLimit,
  TooManyInvitations,
} from "../Invitation/Invite.command.ts";
import { Invitee, inviteeSubject } from "../Invitation/Invitee.ts";
import { WrongInvitee } from "../Invitation/WrongInvitee.rejection.ts";
import { CustomerWorkspaceCreated } from "../Partner/AddCustomer.command.ts";
import { AddMember, AlreadyMember, MemberAdded } from "./AddMember.command.ts";
import { ChangeRole, RoleChanged } from "./ChangeRole.command.ts";
import { SlugChanged } from "./ChangeSlug.command.ts";
import { WorkspaceCreated } from "./CreateWorkspace.command.ts";
import { DeleteWorkspace, NameMismatch, WorkspaceDeleted } from "./DeleteWorkspace.command.ts";
import { LastOwner } from "./LastOwner.rejection.ts";
import { MemberNotFound } from "./MemberNotFound.rejection.ts";
import { Membership, ownersIn } from "./Membership.ts";
import { MemberRemoved, RemoveMember } from "./RemoveMember.command.ts";
import { RenameWorkspace, WorkspaceRenamed } from "./RenameWorkspace.command.ts";
import {
  RequireTwoStep,
  SecondFactorRequired,
  TwoStepRequirementSet,
} from "./RequireTwoStep.command.ts";
import { Slug } from "./Slug.id.ts";
import { StillShared } from "./StillShared.rejection.ts";

/** One pending invitation, as the workspace keeps it: its address sealed, and the digest rules compare. */
export const Pending = Schema.Struct({
  invitee: Invitee,
  addressDigest: AddressDigest,
  role: Role,
  invitedBy: UserId,
  expiresAt: Schema.DateTimeUtc,
});
export type Pending = typeof Pending.Type;

/**
 * The slugs the workspace left, which stay its own until it is erased (a
 * workspace made before they were kept has none listed).
 */
const FormerSlugs = Slug.pipe(Schema.Array, Schema.optionalKey);

const Active = Schema.TaggedStruct("Active", {
  name: Schema.String,
  /** The partner it was made for (`AddCustomer`); absent for any other workspace. */
  partnerId: Schema.optionalKey(WorkspaceId),
  slug: Slug,
  formerSlugs: FormerSlugs,
  members: Membership,
  twoStepRequired: Schema.Boolean,
  invitations: Schema.Record(Schema.String, Pending),
});
type Active = typeof Active.Type;

/** Deleted: nobody acts in it any more, and its erasure runs; then its history is removed. */
const Deleted = Schema.TaggedStruct("Deleted", {
  slug: Schema.NullOr(Slug),
  formerSlugs: FormerSlugs,
});

export const WorkspaceState = Schema.Union([Schema.TaggedStruct("Absent", {}), Active, Deleted]);
export type WorkspaceState = typeof WorkspaceState.Type;

const membersOf = (s: WorkspaceState): Membership => (s._tag === "Active" ? s.members : {});

const whileActive = (s: WorkspaceState, f: (active: Active) => Active): WorkspaceState =>
  s._tag === "Active" ? f(s) : s;

const without = <A>(record: Readonly<Record<string, A>>, key: string): Record<string, A> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));

/** The role `userId` holds, or MemberNotFound. */
const roleIn = (s: WorkspaceState, userId: UserId) => {
  const role = membersOf(s)[userId];
  return role === undefined ? Effect.fail(MemberNotFound.make({ userId })) : Effect.succeed(role);
};

/** Refuses a change that leaves no owner. */
const keepsAnOwner = (s: WorkspaceState, from: Role, to: Role | null) =>
  from === "owner" && to !== "owner" && ownersIn(membersOf(s)) === 1
    ? Effect.fail(LastOwner.make())
    : Effect.void;

/** The workspace, or WorkspaceNotFound. */
const active = (s: WorkspaceState) =>
  s._tag === "Active" ? Effect.succeed(s) : Effect.fail(WorkspaceNotFound.make());

/** The invitations still pending at `now`. */
const pendingAt = (w: Active, now: DateTime.Utc) =>
  Object.entries(w.invitations).filter(([, invitation]) =>
    DateTime.isGreaterThan(invitation.expiresAt, now),
  );

/**
 * One workspace: its name and slug, its members each in one role, its
 * pending invitations, and whether it requires two-step verification of
 * its members. Every rule on who belongs is decided here: one role a
 * member, owners for owners, never without an owner, never more members
 * than the plan allows, pending invitations counted.
 */
export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: WorkspaceState,
    initial: { _tag: "Absent" },
    commands: [
      AddMember,
      ChangeRole,
      RemoveMember,
      RequireTwoStep,
      RenameWorkspace,
      Invite,
      CancelInvitation,
      AcceptInvitation,
      ExpireInvitation,
      DeleteWorkspace,
    ],
    events: [WorkspaceCreated, SlugChanged, CustomerWorkspaceCreated],
    keyOf: (command) => command.workspaceId,
    decide: {
      AddMember: Effect.fn(function* (s, cmd) {
        yield* active(s);
        if (membersOf(s)[cmd.userId] !== undefined) return yield* AlreadyMember.make();
        return [MemberAdded.make({ userId: cmd.userId, role: cmd.role })];
      }),
      ChangeRole: Effect.fn(function* (s, cmd) {
        yield* memberWith(updateMembers, cmd.workspaceId);
        const from = yield* roleIn(s, cmd.userId);
        if (from === cmd.role) return [];
        if (from === "owner" || cmd.role === "owner")
          yield* memberWith(manageOwners, cmd.workspaceId);
        yield* keepsAnOwner(s, from, cmd.role);
        return [RoleChanged.make({ userId: cmd.userId, role: cmd.role })];
      }),
      RemoveMember: Effect.fn(function* (s, cmd) {
        const actor = yield* CurrentActor;
        // A member leaving needs nothing; removing someone else does.
        // The system removes a person whose account closes, as they would leave.
        const leaving =
          (actor._tag === "Member" &&
            actor.workspaceId === cmd.workspaceId &&
            actor.userId === cmd.userId) ||
          actor._tag === "System";
        if (!leaving) yield* memberWith(deleteMembers, cmd.workspaceId);
        const role = yield* roleIn(s, cmd.userId);
        if (!leaving) {
          if (role === "owner") yield* memberWith(manageOwners, cmd.workspaceId);
        }
        yield* keepsAnOwner(s, role, null);
        return [MemberRemoved.make({ userId: cmd.userId })];
      }),
      RequireTwoStep: Effect.fn(function* (s, cmd) {
        const actor = yield* memberInPerson(secureWorkspace, cmd.workspaceId);
        const twoStepRequired = s._tag === "Active" && s.twoStepRequired;
        if (twoStepRequired === cmd.required) return [];
        if (cmd.required && !(actor.via?._tag === "Session" && actor.via.secondFactor)) {
          return yield* SecondFactorRequired.make();
        }
        return [TwoStepRequirementSet.make({ required: cmd.required })];
      }),
      RenameWorkspace: Effect.fn(function* (s, cmd) {
        yield* memberWith(updateWorkspace, cmd.workspaceId);
        const w = yield* active(s);
        return w.name === cmd.name ? [] : [WorkspaceRenamed.make({ name: cmd.name })];
      }),
      Invite: Effect.fn(function* (s, cmd, { now }) {
        const inviter = yield* memberWith(inviteMembers, cmd.workspaceId);
        if (cmd.role === "owner") yield* memberWith(manageOwners, cmd.workspaceId);
        const w = yield* active(s);
        if (w.invitations[cmd.invitationId] !== undefined) return yield* InvitationTaken.make();
        // The address is sealed under this invitation's own key, so its end
        // forgets it; the server gave its digest from the plain address.
        const { digest } = yield* Addressee;
        if (digest === null || cmd.invitee.subject !== inviteeSubject(cmd.invitationId))
          return yield* WrongInvitee.make();
        const pending = pendingAt(w, now);
        // A newer invitation to the same address replaces the pending one.
        const replaced = pending
          .filter(([, invitation]) => invitation.addressDigest === digest)
          .map(([id]) => id);
        const others = pending.length - replaced.length;
        if (others >= pendingLimit) return yield* TooManyInvitations.make({ limit: pendingLimit });
        const { members: allowed } = yield* Allowance;
        if (allowed !== null && Object.keys(w.members).length + others + 1 > allowed) {
          return yield* NoRoom.make({ allowed });
        }
        return [
          ...replaced.map((id) =>
            InvitationCancelled.make({ invitationId: id as typeof cmd.invitationId }),
          ),
          InvitationSent.make({
            invitationId: cmd.invitationId,
            invitee: cmd.invitee,
            addressDigest: digest,
            role: cmd.role,
            invitedBy: inviter.userId,
            expiresAt: DateTime.add(now, { days: invitationDays }),
            workspaceName: w.name,
          }),
        ];
      }),
      CancelInvitation: Effect.fn(function* (s, cmd) {
        yield* memberWith(cancelInvitations, cmd.workspaceId);
        if (s._tag !== "Active" || s.invitations[cmd.invitationId] === undefined)
          return yield* InvitationNotFound.make();
        return [InvitationCancelled.make({ invitationId: cmd.invitationId })];
      }),
      DeleteWorkspace: Effect.fn(function* (s, cmd) {
        if (s._tag === "Deleted") return [];
        const w = yield* active(s);
        const actor = yield* CurrentActor;
        // A closing account deletes the workspaces it alone belongs to, as
        // the system: read again here, so one somebody joined since is kept.
        // Its invitations end with it, so their addresses' keys are shredded.
        const ended = Object.keys(w.invitations).map((invitationId) =>
          InvitationCancelled.make({ invitationId: InvitationId.make(invitationId) }),
        );
        if (actor._tag === "System") {
          if (Object.keys(w.members).length > 1) return yield* StillShared.make();
          return [...ended, WorkspaceDeleted.make({ deletedBy: null })];
        }
        const owner = yield* memberInPerson(deleteWorkspace, cmd.workspaceId);
        if (w.name !== cmd.name) return yield* NameMismatch.make();
        return [...ended, WorkspaceDeleted.make({ deletedBy: owner.userId })];
      }),
      ExpireInvitation: (s, cmd, { now }) => {
        const invitation = s._tag === "Active" ? s.invitations[cmd.invitationId] : undefined;
        return invitation === undefined || DateTime.isGreaterThan(invitation.expiresAt, now)
          ? []
          : [InvitationExpired.make({ invitationId: cmd.invitationId })];
      },
      AcceptInvitation: Effect.fn(function* (s, cmd, { now }) {
        const invitation = s._tag === "Active" ? s.invitations[cmd.invitationId] : undefined;
        if (
          s._tag !== "Active" ||
          invitation === undefined ||
          invitation.addressDigest !== cmd.addressDigest ||
          !DateTime.isGreaterThan(invitation.expiresAt, now)
        ) {
          return yield* InvitationNotFound.make();
        }
        if (s.members[cmd.userId] !== undefined) return yield* AlreadyMember.make();
        const { members: allowed } = yield* Allowance;
        if (allowed !== null && Object.keys(s.members).length + 1 > allowed)
          return yield* NoRoom.make({ allowed });
        return [
          InvitationAccepted.make({
            invitationId: cmd.invitationId,
            userId: cmd.userId,
            role: invitation.role,
          }),
        ];
      }),
    },
    evolve: {
      WorkspaceCreated: (_, e) => ({
        _tag: "Active" as const,
        name: e.name,
        slug: e.slug,
        members: { [e.owner]: "owner" as const },
        twoStepRequired: false,
        invitations: {},
      }),
      // A partner's customer's workspace: no member; the partner's keys act in it.
      CustomerWorkspaceCreated: (_, e) => ({
        _tag: "Active" as const,
        partnerId: e.partnerId,
        name: e.name,
        slug: e.slug,
        members: {},
        twoStepRequired: false,
        invitations: {},
      }),
      MemberAdded: (s, e) =>
        whileActive(s, (w) => ({ ...w, members: { ...w.members, [e.userId]: e.role } })),
      RoleChanged: (s, e) =>
        whileActive(s, (w) => ({ ...w, members: { ...w.members, [e.userId]: e.role } })),
      MemberRemoved: (s, e) =>
        whileActive(s, (w) => ({ ...w, members: without(w.members, e.userId) })),
      TwoStepRequirementSet: (s, e) =>
        whileActive(s, (w) => ({ ...w, twoStepRequired: e.required })),
      WorkspaceRenamed: (s, e) => whileActive(s, (w) => ({ ...w, name: e.name })),
      // The slug it leaves stays its own: listed, so its erasure frees it too. One taken back is its slug again.
      SlugChanged: (s, e) =>
        whileActive(s, (w) => ({
          ...w,
          slug: e.slug,
          formerSlugs: [
            ...(w.formerSlugs ?? []).filter((former) => former !== e.slug && former !== w.slug),
            ...(w.slug === e.slug ? [] : [w.slug]),
          ],
        })),
      InvitationSent: (s, e) =>
        whileActive(s, (w) => ({
          ...w,
          invitations: {
            ...w.invitations,
            [e.invitationId]: {
              invitee: e.invitee,
              addressDigest: e.addressDigest,
              role: e.role,
              invitedBy: e.invitedBy,
              expiresAt: e.expiresAt,
            },
          },
        })),
      InvitationCancelled: (s, e) =>
        whileActive(s, (w) => ({ ...w, invitations: without(w.invitations, e.invitationId) })),
      InvitationExpired: (s, e) =>
        whileActive(s, (w) => ({ ...w, invitations: without(w.invitations, e.invitationId) })),
      WorkspaceDeleted: (s) =>
        s._tag === "Active"
          ? {
              _tag: "Deleted" as const,
              slug: s.slug,
              ...(s.formerSlugs === undefined ? {} : { formerSlugs: s.formerSlugs }),
            }
          : { _tag: "Deleted" as const, slug: null },
      InvitationAccepted: (s, e) =>
        whileActive(s, (w) => ({
          ...w,
          members: { ...w.members, [e.userId]: e.role },
          invitations: without(w.invitations, e.invitationId),
        })),
    },
    reply: {
      AddMember: (s) => ({ members: membersOf(s) }),
      ChangeRole: (s) => ({ members: membersOf(s) }),
      RemoveMember: (s) => ({ members: membersOf(s) }),
      RequireTwoStep: (s) => ({ required: s._tag === "Active" && s.twoStepRequired }),
      RenameWorkspace: (s) => ({ name: s._tag === "Active" ? s.name : "" }),
      Invite: (_, events) => {
        const sent = events.find((e): e is InvitationSent => e._tag === "InvitationSent");
        return { invitationId: sent!.invitationId, expiresAt: sent!.expiresAt };
      },
      AcceptInvitation: (s) => ({ members: membersOf(s) }),
      DeleteWorkspace: (s) => ({ deleted: s._tag === "Deleted" }),
    },
  },
  {
    description:
      "One workspace: its name and slug, its members each in one role, its pending invitations, and whether it requires two-step verification.",
  },
) {}
