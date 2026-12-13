import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith, type Permission } from "peal-domain-shared/Permission";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The current actor, a member of `workspaceId` whose role holds
 * `permission`, and not staff acting as them: comments are other people's
 * words, which staff never read or answer (the old server withheld the
 * inbox's permissions while impersonating). MissingPermission otherwise.
 */
export const memberActing = Effect.fn(function* (
  permission: Permission,
  workspaceId?: WorkspaceId,
) {
  const actor = yield* memberWith(permission, workspaceId);
  if (
    actor._tag === "Member" &&
    actor.via?._tag === "Session" &&
    actor.via.impersonatedBy !== undefined
  ) {
    return yield* MissingPermission.make({ permission });
  }

  return actor;
});
