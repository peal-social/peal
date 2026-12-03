import * as Schema from "effect/Schema";
import type { Role } from "peal-domain-shared/Role";
import { Membership } from "./Membership.ts";
import { Pending } from "./Workspace.aggregate.ts";

/**
 * What both views keep of a workspace: its name and slug, its members, its
 * pending invitations (by id, each until it expires, its address sealed) and its security.
 */
export const Roster = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  members: Membership,
  invitations: Schema.Record(Schema.String, Pending),
  twoStepRequired: Schema.Boolean,
});
export type Roster = typeof Roster.Type;

export const emptyRoster: Roster = {
  name: "",
  slug: "",
  members: {},
  invitations: {},
  twoStepRequired: false,
};

const without = <A>(record: Readonly<Record<string, A>>, key: string): Record<string, A> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));

/** How both views fold a workspace's events. */
export const rosterEvolve = {
  WorkspaceCreated: (
    _: Roster,
    e: { readonly owner: string; readonly name: string; readonly slug: string },
  ): Roster => ({
    ...emptyRoster,
    name: e.name,
    slug: e.slug,
    members: { [e.owner]: "owner" },
  }),
  // A partner's customer's workspace has no member.
  CustomerWorkspaceCreated: (
    _: Roster,
    e: { readonly name: string; readonly slug: string },
  ): Roster => ({
    ...emptyRoster,
    name: e.name,
    slug: e.slug,
  }),
  MemberAdded: (v: Roster, e: { readonly userId: string; readonly role: Role }): Roster => ({
    ...v,
    members: { ...v.members, [e.userId]: e.role },
  }),
  RoleChanged: (v: Roster, e: { readonly userId: string; readonly role: Role }): Roster => ({
    ...v,
    members: { ...v.members, [e.userId]: e.role },
  }),
  MemberRemoved: (v: Roster, e: { readonly userId: string }): Roster => ({
    ...v,
    members: without(v.members, e.userId),
  }),
  TwoStepRequirementSet: (v: Roster, e: { readonly required: boolean }): Roster => ({
    ...v,
    twoStepRequired: e.required,
  }),
  WorkspaceRenamed: (v: Roster, e: { readonly name: string }): Roster => ({ ...v, name: e.name }),
  SlugChanged: (v: Roster, e: { readonly slug: string }): Roster => ({ ...v, slug: e.slug }),
  InvitationSent: (v: Roster, e: Pending & { readonly invitationId: string }): Roster => ({
    ...v,
    invitations: {
      ...v.invitations,
      [e.invitationId]: {
        invitee: e.invitee,
        addressDigest: e.addressDigest,
        role: e.role,
        invitedBy: e.invitedBy,
        expiresAt: e.expiresAt,
      },
    },
  }),
  InvitationCancelled: (v: Roster, e: { readonly invitationId: string }): Roster => ({
    ...v,
    invitations: without(v.invitations, e.invitationId),
  }),
  InvitationExpired: (v: Roster, e: { readonly invitationId: string }): Roster => ({
    ...v,
    invitations: without(v.invitations, e.invitationId),
  }),
  // A deleted workspace has nobody in it: the session refuses everyone from the next request.
  WorkspaceDeleted: (_: Roster): Roster => emptyRoster,
  InvitationAccepted: (
    v: Roster,
    e: { readonly invitationId: string; readonly userId: string; readonly role: Role },
  ): Roster => ({
    ...v,
    members: { ...v.members, [e.userId]: e.role },
    invitations: without(v.invitations, e.invitationId),
  }),
};
