import * as Effect from "effect/Effect";
import { CurrentActor } from "./CurrentActor.context.ts";
import type { WorkspaceId } from "./ids.ts";
import { MissingPermission } from "./MissingPermission.rejection.ts";

/** The permissions the context checks. */
export type Permission = "post:read" | "organization:update" | "analytics:read";

/**
 * The current actor, when it is a member of `workspaceId` whose role holds
 * `permission`; MissingPermission otherwise, for staff and the system too.
 */
export const memberWith = Effect.fn(function* (
  permission: Permission,
  workspaceId?: WorkspaceId,
) {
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
