import * as Effect from "effect/Effect";
import { CurrentActor } from "./CurrentActor.context.ts";
import { MissingPermission } from "./MissingPermission.rejection.ts";
import { StaffOnly } from "./StaffOnly.rejection.ts";
import type { WorkspaceId } from "./Workspace.id.ts";

/** The permissions the models check, as a member's role holds them. */
export type Permission = "post:read" | "organization:update" | "analytics:read" | "audit-logs:read";

/**
 * The current actor, when it is a member of `workspaceId` whose role holds
 * `permission`; MissingPermission otherwise, for staff and the system too.
 */
export const memberWith = Effect.fn(function* (permission: Permission, workspaceId?: WorkspaceId) {
  const actor = yield* CurrentActor;
  if (
    actor._tag !== "Member" ||
    (workspaceId !== undefined && actor.workspaceId !== workspaceId) ||
    !actor.permissions.includes(permission)
  ) {
    return yield* new MissingPermission({ permission });
  }
  return actor;
});

/** The current actor, when it is one of the server's staff; StaffOnly otherwise. */
export const staffOnly = Effect.fn(function* () {
  const actor = yield* CurrentActor;
  if (actor._tag !== "Staff") return yield* new StaffOnly();
  return actor;
});
