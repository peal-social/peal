import * as Effect from "effect/Effect";
import type { MemberActor } from "peal-domain-shared/Actor";
import type { Permission } from "peal-domain-shared/Permission";
import { memberWith } from "peal-domain-shared/Permission";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImpersonationRefused } from "./ImpersonationRefused.rejection.ts";

/** Whether staff are acting as this member, through the member's session. */
export const impersonated = (actor: MemberActor): boolean =>
  actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined;

/**
 * The current member of `workspaceId` holding `permission`, who is not
 * staff acting as them: what configuring or spending at the workspace's own
 * providers needs.
 */
export const memberThemself = Effect.fn(function* (
  permission: Permission,
  workspaceId: WorkspaceId,
) {
  const actor = yield* memberWith(permission, workspaceId);
  if (impersonated(actor)) return yield* ImpersonationRefused.make();

  return actor;
});
