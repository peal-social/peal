import type { Grants } from "peal-domain-shared/Grants";
import type { Permission } from "peal-domain-shared/Permission";

/** Every member may see who else is in the workspace, and in which role. */
export const readMembers: Permission = "member:read";
/** Change a member's role. */
export const updateMembers: Permission = "member:update";
/** Remove another member. */
export const deleteMembers: Permission = "member:delete";
/** Make someone an owner, or change or remove an owner: owners only. */
export const manageOwners: Permission = "owner:manage";
/** Create API keys. */
export const createKeys: Permission = "apiKey:create";
/** List the workspace's API keys. */
export const readKeys: Permission = "apiKey:read";
/** Revoke an API key. */
export const deleteKeys: Permission = "apiKey:delete";
/** Rename the workspace or change its slug. */
export const updateWorkspace: Permission = "organization:update";
/** Invite someone to the workspace. */
export const inviteMembers: Permission = "invitation:create";
/** Withdraw a pending invitation. */
export const cancelInvitations: Permission = "invitation:cancel";
/** Require two-step verification of every member: an owner, in person. */
export const secureWorkspace: Permission = "organization:secure";

/** Read the workspace's partner account, its keys and the workspaces it owns. */
export const readPartner: Permission = "partner:read";
/** Open, change and close the workspace's partner account, and make and revoke its keys. */
export const managePartner: Permission = "partner:manage";

/** Delete the workspace and everything every model holds of it, for good: owners, in person. */
export const deleteWorkspace: Permission = "organization:delete";

/**
 * Permissions no key ever holds: what only a person in their own session
 * decides. The server's session strips every model's such permissions from
 * a key; this model refuses to put its own on one.
 */
export const personOnly: ReadonlyArray<string> = [secureWorkspace, manageOwners, deleteWorkspace];

const managers = [
  readMembers,
  updateMembers,
  deleteMembers,
  createKeys,
  readKeys,
  deleteKeys,
  updateWorkspace,
  inviteMembers,
  cancelInvitations,
  readPartner,
  managePartner,
];

/** What each role holds of this model's permissions. */
export const grants: Grants = {
  owner: [...managers, manageOwners, secureWorkspace, deleteWorkspace],
  admin: managers,
  editor: [readMembers],
  contributor: [readMembers],
  viewer: [readMembers],
};
