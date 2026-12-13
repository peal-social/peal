import * as Effect from "effect/Effect";
import type { MemberActor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { isImpersonated } from "../Approval/Admission.ts";
import { createPosts, schedulePosts } from "../Permissions.ts";
import type { Starter } from "../Post/Behalf.ts";

// From packages/peal-server/src/publishing/application/recycling.ts
// (`mayStart`, `mayChange`) and started-by.ts on main.

/**
 * Who may start a rule: a member who may ask for posts to go out
 * (`post:schedule`, or `post:create` where posts wait), in person or
 * through an application, never staff acting as them.
 */
export const mayStart = Effect.fn(function* (workspaceId: WorkspaceId) {
  const actor = yield* CurrentActor;
  if (
    actor._tag !== "Member" ||
    actor.workspaceId !== workspaceId ||
    isImpersonated(actor.via) ||
    !(actor.permissions.includes(schedulePosts) || actor.permissions.includes(createPosts))
  ) {
    return yield* MissingPermission.make({ permission: schedulePosts });
  }

  return actor satisfies MemberActor;
});

/**
 * Who may change a rule: whoever may schedule, any rule; its starter, their
 * own, while they may still ask.
 */
export const mayChange = Effect.fn(function* (workspaceId: WorkspaceId, starter: Starter) {
  const actor = yield* mayStart(workspaceId);
  if (!actor.permissions.includes(schedulePosts) && actor.userId !== starter.userId) {
    return yield* MissingPermission.make({ permission: schedulePosts });
  }

  return actor;
});

/** The starter a rule keeps: the member, and the credential they came with. */
export const starterOf = (actor: MemberActor): Starter => ({
  userId: actor.userId,
  ...(actor.via === undefined ? {} : { via: actor.via }),
});
