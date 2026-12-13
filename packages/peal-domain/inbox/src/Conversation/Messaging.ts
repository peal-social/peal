import * as Effect from "effect/Effect";
import type { Permission } from "peal-domain-shared/Permission";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";

/**
 * The current actor, a member of `workspaceId` holding `permission`, not
 * staff acting as them, and, for an application, one the workspace allowed
 * (`applications`, its client ids): messages are private correspondence.
 * MissingPermission or ConsentNeeded otherwise.
 */
export const messagesActing = Effect.fn(function* (
  permission: Permission,
  workspaceId: WorkspaceId | undefined,
  applications: ReadonlyArray<string>,
) {
  const actor = yield* memberActing(permission, workspaceId);
  if (
    actor._tag === "Member" &&
    actor.via?._tag === "OAuth" &&
    !applications.includes(actor.via.clientId)
  ) {
    return yield* ConsentNeeded.make({ clientId: actor.via.clientId });
  }

  return actor;
});
