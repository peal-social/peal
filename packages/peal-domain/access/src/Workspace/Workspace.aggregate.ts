import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isInPerson } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberInPerson, memberWith, signedIn } from "peal-domain-shared/Permission";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import type { Role } from "peal-domain-shared/Role";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { deleteMembers, manageOwners, secureWorkspace, updateMembers } from "../Grants.ts";
import { AddMember, AlreadyMember, MemberAdded } from "./AddMember.command.ts";
import { ChangeRole, RoleChanged } from "./ChangeRole.command.ts";
import { CreateWorkspace, WorkspaceCreated, WorkspaceExists } from "./CreateWorkspace.command.ts";
import { LastOwner } from "./LastOwner.rejection.ts";
import { MemberNotFound } from "./MemberNotFound.rejection.ts";
import { Membership, ownersIn } from "./Membership.ts";
import { MemberRemoved, RemoveMember } from "./RemoveMember.command.ts";
import { RequireTwoStep, SecondFactorRequired, TwoStepRequirementSet } from "./RequireTwoStep.command.ts";
import { WorkspaceNotFound } from "./WorkspaceNotFound.rejection.ts";

const Active = Schema.TaggedStruct("Active", { members: Membership, twoStepRequired: Schema.Boolean });
type Active = typeof Active.Type;

export const WorkspaceState = Schema.Union([Schema.TaggedStruct("Absent", {}), Active]);
export type WorkspaceState = typeof WorkspaceState.Type;

const membersOf = (s: WorkspaceState): Membership => (s._tag === "Active" ? s.members : {});

const whileActive = (s: WorkspaceState, f: (active: Active) => Active): WorkspaceState =>
  s._tag === "Active" ? f(s) : s;

const without = (members: Membership, userId: string): Membership =>
  Object.fromEntries(Object.entries(members).filter(([id]) => id !== userId));

/** The role `userId` holds, or MemberNotFound. */
const roleIn = (s: WorkspaceState, userId: UserId) => {
  const role = membersOf(s)[userId];
  return role === undefined ? Effect.fail(new MemberNotFound({ userId })) : Effect.succeed(role);
};

/** Refuses a change that leaves no owner. */
const keepsAnOwner = (s: WorkspaceState, from: Role, to: Role | null) =>
  from === "owner" && to !== "owner" && ownersIn(membersOf(s)) === 1
    ? Effect.fail(new LastOwner())
    : Effect.void;

/**
 * One workspace's members, each in one role, and whether it requires
 * two-step verification of them. Every rule on who belongs is decided here:
 * one role a member, owners for owners, never without an owner.
 */
export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: WorkspaceState,
    initial: { _tag: "Absent" },
    commands: [CreateWorkspace, AddMember, ChangeRole, RemoveMember, RequireTwoStep],
    keyOf: (command) => command.workspaceId,
    decide: {
      CreateWorkspace: Effect.fn(function* (s) {
        const { userId, via } = yield* signedIn();
        if (!isInPerson(via)) return yield* new PersonRequired();
        if (s._tag === "Active") return yield* new WorkspaceExists();
        return [new WorkspaceCreated({ owner: userId })];
      }),
      AddMember: Effect.fn(function* (s, cmd) {
        if (s._tag === "Absent") return yield* new WorkspaceNotFound({ workspaceId: cmd.workspaceId });
        if (s.members[cmd.userId] !== undefined) return yield* new AlreadyMember();
        return [new MemberAdded({ userId: cmd.userId, role: cmd.role })];
      }),
      ChangeRole: Effect.fn(function* (s, cmd) {
        yield* memberWith(updateMembers, cmd.workspaceId);
        const from = yield* roleIn(s, cmd.userId);
        if (from === cmd.role) return [];
        if (from === "owner" || cmd.role === "owner") yield* memberWith(manageOwners, cmd.workspaceId);
        yield* keepsAnOwner(s, from, cmd.role);
        return [new RoleChanged({ userId: cmd.userId, role: cmd.role })];
      }),
      RemoveMember: Effect.fn(function* (s, cmd) {
        const actor = yield* CurrentActor;
        // A member leaving needs nothing; removing someone else does.
        const leaving =
          actor._tag === "Member" && actor.workspaceId === cmd.workspaceId && actor.userId === cmd.userId;
        if (!leaving) yield* memberWith(deleteMembers, cmd.workspaceId);
        const role = yield* roleIn(s, cmd.userId);
        if (!leaving) {
          if (role === "owner") yield* memberWith(manageOwners, cmd.workspaceId);
        }
        yield* keepsAnOwner(s, role, null);
        return [new MemberRemoved({ userId: cmd.userId })];
      }),
      RequireTwoStep: Effect.fn(function* (s, cmd) {
        const actor = yield* memberInPerson(secureWorkspace, cmd.workspaceId);
        const twoStepRequired = s._tag === "Active" && s.twoStepRequired;
        if (twoStepRequired === cmd.required) return [];
        if (cmd.required && !(actor.via?._tag === "Session" && actor.via.secondFactor)) {
          return yield* new SecondFactorRequired();
        }
        return [new TwoStepRequirementSet({ required: cmd.required })];
      }),
    },
    evolve: {
      WorkspaceCreated: (_, e) => ({
        _tag: "Active" as const,
        members: { [e.owner]: "owner" as const },
        twoStepRequired: false,
      }),
      MemberAdded: (s, e) => whileActive(s, (w) => ({ ...w, members: { ...w.members, [e.userId]: e.role } })),
      RoleChanged: (s, e) => whileActive(s, (w) => ({ ...w, members: { ...w.members, [e.userId]: e.role } })),
      MemberRemoved: (s, e) => whileActive(s, (w) => ({ ...w, members: without(w.members, e.userId) })),
      TwoStepRequirementSet: (s, e) => whileActive(s, (w) => ({ ...w, twoStepRequired: e.required })),
    },
    reply: {
      CreateWorkspace: (s) => ({ members: membersOf(s) }),
      AddMember: (s) => ({ members: membersOf(s) }),
      ChangeRole: (s) => ({ members: membersOf(s) }),
      RemoveMember: (s) => ({ members: membersOf(s) }),
      RequireTwoStep: (s) => ({ required: s._tag === "Active" && s.twoStepRequired }),
    },
  },
  { description: "One workspace's members, each in one role, and whether it requires two-step verification." },
) {}
