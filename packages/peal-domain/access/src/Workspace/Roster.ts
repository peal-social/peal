import * as Schema from "effect/Schema";
import { Membership } from "./Membership.ts";

/** What both views keep of a workspace: its members and its security. */
export const Roster = Schema.Struct({ members: Membership, twoStepRequired: Schema.Boolean });
export type Roster = typeof Roster.Type;

export const emptyRoster: Roster = { members: {}, twoStepRequired: false };

const without = (members: Membership, userId: string): Membership =>
  Object.fromEntries(Object.entries(members).filter(([id]) => id !== userId));

/** How both views fold a workspace's events. */
export const rosterEvolve = {
  WorkspaceCreated: (_: Roster, e: { readonly owner: string }): Roster => ({
    members: { [e.owner]: "owner" },
    twoStepRequired: false,
  }),
  MemberAdded: (v: Roster, e: { readonly userId: string; readonly role: Membership[string] }): Roster => ({
    ...v,
    members: { ...v.members, [e.userId]: e.role },
  }),
  RoleChanged: (v: Roster, e: { readonly userId: string; readonly role: Membership[string] }): Roster => ({
    ...v,
    members: { ...v.members, [e.userId]: e.role },
  }),
  MemberRemoved: (v: Roster, e: { readonly userId: string }): Roster => ({ ...v, members: without(v.members, e.userId) }),
  TwoStepRequirementSet: (v: Roster, e: { readonly required: boolean }): Roster => ({ ...v, twoStepRequired: e.required }),
};
