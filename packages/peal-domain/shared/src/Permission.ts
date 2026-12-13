import * as Effect from "effect/Effect";
import { isInPerson } from "./Credential.ts";
import { CurrentActor } from "./CurrentActor.context.ts";
import { MissingPermission } from "./MissingPermission.rejection.ts";
import { NotSignedIn } from "./NotSignedIn.rejection.ts";
import { PersonRequired } from "./PersonRequired.rejection.ts";
import { StaffOnly } from "./StaffOnly.rejection.ts";
import type { WorkspaceId } from "./Workspace.id.ts";

/**
 * A permission a model checks, as a member's role holds it: the thing and
 * what is done to it (`audit-logs:read`). Each model names its own, in its
 * own package, so adding one never touches this file.
 */
export type Permission = `${string}:${string}`;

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
    return yield* MissingPermission.make({ permission });
  }

  return actor;
});

/**
 * Like {@link memberWith}, and the member must be the person themself in
 * their own session (`isInPerson`): PersonRequired for an API key, an
 * application or staff acting as them.
 */
export const memberInPerson = Effect.fn(function* (
  permission: Permission,
  workspaceId?: WorkspaceId,
) {
  const actor = yield* memberWith(permission, workspaceId);
  if (actor._tag !== "Member" || !isInPerson(actor.via)) return yield* PersonRequired.make();

  return actor;
});

/**
 * The person behind the current actor, a member or someone signed in who
 * names no workspace: their user id and credential. NotSignedIn for staff
 * and the system.
 */
export const signedIn = Effect.fn(function* () {
  const actor = yield* CurrentActor;
  if (actor._tag === "Member" || actor._tag === "Person")
    return { userId: actor.userId, via: actor.via };
  return yield* NotSignedIn.make();
});

/** The current actor, when it is one of the server's staff; StaffOnly otherwise. */
export const staffOnly = Effect.fn(function* () {
  const actor = yield* CurrentActor;
  if (actor._tag !== "Staff") return yield* StaffOnly.make();

  return actor;
});
