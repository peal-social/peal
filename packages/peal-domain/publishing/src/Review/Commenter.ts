import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { isImpersonated } from "../Approval/Admission.ts";
import { approvePosts, createPosts } from "../Permissions.ts";

/**
 * The member who comments on, or resolves, a thread of the workspace's
 * posts: one who may write posts or approve them, in person or through an
 * application. Staff acting as a member read a review and never comment: a
 * comment shows under the member's name to people outside the workspace.
 */
export const commenter = Effect.fn(function* (workspaceId: WorkspaceId) {
  const actor = yield* CurrentActor;
  if (
    actor._tag !== "Member" ||
    actor.workspaceId !== workspaceId ||
    !(actor.permissions.includes(createPosts) || actor.permissions.includes(approvePosts)) ||
    isImpersonated(actor.via)
  ) {
    return yield* MissingPermission.make({ permission: createPosts });
  }

  return actor;
});
