import * as Schema from "effect/Schema";

/**
 * A member's role in a workspace, from most to least trusted. A member holds
 * exactly one. What each role may do is not here: every model grants its
 * own permissions to the roles (`Grants`), and the server joins them.
 *
 * - `owner`: everything, including what only owners decide (deleting the
 *   workspace, its security, its audit log). Whoever creates a workspace
 *   owns it.
 * - `admin`: everything but what only owners decide; manages members, keys
 *   and billing.
 * - `editor`: writes, schedules and publishes.
 * - `contributor`: drafts, publishes nothing.
 * - `viewer`: reads.
 */
export const Role = Schema.Literals(["owner", "admin", "editor", "contributor", "viewer"]);
export type Role = typeof Role.Type;

/** The roles, most trusted first. */
export const roles: ReadonlyArray<Role> = Role.literals;
